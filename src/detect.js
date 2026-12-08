// Drive and serial-port detection. Pure Node: must not require('vscode').
const fs = require('fs');
const path = require('path');
const os = require('os');

const CIRCUITPYTHON_VIDS = ['239A', '303A'];
const RASPBERRY_PI_VID = '2E8A';
const BRIDGE_VIDS = ['1A86', '10C4', '0403'];

/**
 * Parse the text of boot_out.txt.
 * @returns {{version: string, board: string, boardId: string|null}|null}
 */
function parseBootOut(text) {
    const firstLine = String(text || '').split(/\r?\n/)[0];
    if (!firstLine) return null;

    // Extract version - look for CircuitPython followed by version number
    const versionMatch = firstLine.match(/CircuitPython\s+([\d.]+)/i);
    // Extract board - text after semicolon
    const boardMatch = firstLine.match(/;\s*([^;]+?)(?:\s+with\s+|$)/);
    const idMatch = String(text).match(/^Board ID:\s*(\S+)/im);
    const uidMatch = String(text).match(/^UID:\s*([0-9A-F]+)/im);

    return {
        version: versionMatch ? versionMatch[1] : 'Unknown',
        board: boardMatch ? boardMatch[1].trim() : 'Unknown board',
        boardId: idMatch ? idMatch[1] : null,
        uid: uidMatch ? uidMatch[1].toUpperCase() : null
    };
}

function readBootOut(devicePath) {
    try {
        const bootOutPath = path.join(devicePath, 'boot_out.txt');
        if (!fs.existsSync(bootOutPath)) return null;
        return parseBootOut(fs.readFileSync(bootOutPath, 'utf8'));
    } catch (error) {
        return null;
    }
}

/**
 * Find mounted CircuitPython drives.
 * @returns {Promise<Array<{path: string, info: object|null}>>}
 */
async function findDrives() {
    const platform = os.platform();
    const searchPaths = [];

    if (platform === 'win32') {
        'DEFGHIJKLMNOPQRSTUVWXYZ'.split('').forEach(drive => {
            const drivePath = `${drive}:`;
            if (fs.existsSync(drivePath)) {
                searchPaths.push(drivePath);
            }
        });
    } else if (platform === 'darwin') {
        const volumesPath = '/Volumes';
        if (fs.existsSync(volumesPath)) {
            fs.readdirSync(volumesPath).forEach(volume => {
                searchPaths.push(path.join(volumesPath, volume));
            });
        }
    } else {
        const user = os.userInfo().username;
        for (const base of [path.join('/media', user), path.join('/run/media', user)]) {
            if (fs.existsSync(base)) {
                fs.readdirSync(base).forEach(mount => {
                    searchPaths.push(path.join(base, mount));
                });
            }
        }
    }

    const devices = [];
    for (const devicePath of searchPaths) {
        try {
            const files = fs.readdirSync(devicePath);
            const hasCodePy = files.includes('code.py') || files.includes('main.py');
            const hasBootOut = files.includes('boot_out.txt');
            if (hasCodePy || hasBootOut) {
                devices.push({ path: devicePath, info: readBootOut(devicePath) });
            }
        } catch (error) {
            continue;
        }
    }
    return devices;
}

/**
 * Ports to open with DTR and RTS released: USB-serial bridges (CH340, CP210x, FTDI)
 * and the ESP32 USB-Serial/JTAG (303A:1001). On those the two lines drive reset and
 * the boot strap; asserting them on open and dropping them on close leaves an
 * ESP32-C3 in the ROM bootloader (measured on QT Py ESP32-C3, Windows).
 */
function releasesLines(port) {
    const vid = String((port && port.vendorId) || '').toUpperCase();
    const pid = String((port && port.productId) || '').toUpperCase();
    return BRIDGE_VIDS.includes(vid) || (vid === '303A' && pid === '1001');
}

function vidRank(vid) {
    if (CIRCUITPYTHON_VIDS.includes(vid)) return 0;
    if (vid === RASPBERRY_PI_VID) return 1;
    if (BRIDGE_VIDS.includes(vid)) return 2;
    return -1;
}

function naturalCompare(a, b) {
    return String(a).localeCompare(String(b), 'en', { numeric: true });
}

// USB interface number from a Windows pnpId ("...&MI_02\..."), else Infinity.
function interfaceOf(port) {
    const m = /&MI_([0-9A-F]{2})/i.exec(port.pnpId || '');
    return m ? parseInt(m[1], 16) : Infinity;
}

// Keys that identify the physical device a port belongs to. Windows gives each
// composite interface its own instance id (8&1A39&0&0000 vs ...&0002), so the
// trailing part is stripped when MI_xx is present.
function deviceKeys(port) {
    const keys = [];
    if (port.serialNumber) keys.push('sn:' + port.vendorId + ':' + port.serialNumber);
    const m = /^(.*&MI_[0-9A-F]{2})\\(.+)$/i.exec(port.pnpId || '');
    if (m) {
        const instance = m[2].replace(/&[^&]+$/, '');
        keys.push('pnp:' + port.vendorId + ':' + instance);
    }
    return keys;
}

function rankPorts(ports) {
    const known = [];
    for (const p of ports || []) {
        if (!p || !p.vendorId) continue;
        const vendorId = String(p.vendorId).toUpperCase();
        if (vidRank(vendorId) < 0) continue;
        known.push({ ...p, vendorId });
    }

    // Union ports sharing any device key.
    const parent = known.map((_, i) => i);
    const find = i => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    const owner = new Map();
    known.forEach((p, i) => {
        for (const k of deviceKeys(p)) {
            if (owner.has(k)) parent[find(i)] = find(owner.get(k));
            else owner.set(k, i);
        }
    });

    const best = new Map();
    known.forEach((p, i) => {
        const root = find(i);
        const cur = best.get(root);
        if (!cur || compareInterface(p, cur) < 0) best.set(root, p);
    });

    return known
        .filter(p => [...best.values()].includes(p))
        .sort((a, b) => vidRank(a.vendorId) - vidRank(b.vendorId));
}

function compareInterface(a, b) {
    const ia = interfaceOf(a), ib = interfaceOf(b);
    if (ia !== ib) return ia < ib ? -1 : 1;
    return naturalCompare(a.path, b.path);
}

/**
 * Pair a drive with a serial port.
 * @returns {{drive: string|null, port: object|null, ambiguous: boolean}}
 */
function pairBoard(drives, rankedPorts) {
    const ambiguous = drives.length > 1 || rankedPorts.length > 1;
    if (ambiguous) return { drive: null, port: null, ambiguous: true };
    return {
        drive: drives.length ? drives[0].path : null,
        port: rankedPorts.length ? rankedPorts[0] : null,
        ambiguous: false
    };
}

// --- Drive <-> port pairing by USB serial number ----------------------------
// CircuitPython uses the chip UID (boot_out.txt "UID:") as the USB serial number.
// macOS and Linux report it as the port's serialNumber. Windows reports the
// interface instance id instead ("8&1A392482&0&0000"); its prefix is the
// ParentIdPrefix of the parent device key Enum\USB\VID_x&PID_y\<serial>.

/**
 * Parse `reg query ...\Enum\USB\VID_x&PID_y /s /v ParentIdPrefix` output.
 * @returns {Map<string, string>} lower-case ParentIdPrefix -> upper-case device serial
 */
function parseParentPrefixes(text) {
    const map = new Map();
    let serial = null;
    for (const line of String(text || '').split(/\r?\n/)) {
        if (/^HKEY_/i.test(line)) {
            const m = /\\VID_[0-9A-F]{4}&PID_[0-9A-F]{4}\\([^\\]+)$/i.exec(line.trim());
            serial = m ? m[1].toUpperCase() : null;
            continue;
        }
        const v = /^\s+ParentIdPrefix\s+REG_SZ\s+(\S+)/i.exec(line);
        if (v && serial) map.set(v[1].toLowerCase(), serial);
    }
    return map;
}

/** USB serial number of the device a port belongs to, or null. */
function portSerial(port, prefixes) {
    const m = /^USB\\VID_[0-9A-F]{4}&PID_[0-9A-F]{4}(&MI_[0-9A-F]{2})?\\(.+)$/i.exec(port.pnpId || '');
    if (m) {
        if (!m[1]) return m[2].toUpperCase(); // not composite: the instance id is the serial
        const prefix = m[2].replace(/&[^&]+$/, '').toLowerCase();
        return (prefixes && prefixes.get(prefix)) || null;
    }
    return port.serialNumber ? String(port.serialNumber).toUpperCase() : null;
}

/**
 * Pair drives with ports by UID.
 * @returns {Map<string, object>} drive path -> port
 */
function matchDrives(drives, ports, prefixes) {
    const result = new Map();
    for (const d of drives || []) {
        const uid = d.info && d.info.uid;
        if (!uid) continue;
        const port = (ports || []).find(p => portSerial(p, prefixes) === uid);
        if (port) result.set(d.path, port);
    }
    return result;
}

/**
 * Windows only: ParentIdPrefix map for the VID/PID pairs of the given ports.
 * @returns {Promise<Map<string, string>>}
 */
async function readParentPrefixes(ports, platform = os.platform()) {
    const map = new Map();
    if (platform !== 'win32') return map;
    const { execFile } = require('child_process');
    const ids = new Set();
    for (const p of ports || []) {
        const m = /^USB\\(VID_[0-9A-F]{4}&PID_[0-9A-F]{4})&MI_/i.exec(p.pnpId || '');
        if (m) ids.add(m[1].toUpperCase());
    }
    await Promise.all([...ids].map(id => new Promise(resolve => {
        const key = 'HKLM\\SYSTEM\\CurrentControlSet\\Enum\\USB\\' + id;
        execFile('reg', ['query', key, '/s', '/v', 'ParentIdPrefix'], { timeout: 3000, windowsHide: true },
            (err, stdout) => {
                if (!err) for (const [k, v] of parseParentPrefixes(stdout)) map.set(k, v);
                resolve();
            });
    })));
    return map;
}

module.exports = {
    parseBootOut, readBootOut, findDrives, rankPorts, pairBoard, vidRank, releasesLines,
    parseParentPrefixes, portSerial, matchDrives, readParentPrefixes,
};
