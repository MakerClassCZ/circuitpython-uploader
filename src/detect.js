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

    return {
        version: versionMatch ? versionMatch[1] : 'Unknown',
        board: boardMatch ? boardMatch[1].trim() : 'Unknown board',
        boardId: idMatch ? idMatch[1] : null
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

module.exports = { parseBootOut, readBootOut, findDrives, rankPorts, pairBoard, vidRank };
