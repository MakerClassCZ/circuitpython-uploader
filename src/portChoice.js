'use strict';

// Choose the console port from the setting, drive pairing and the port list.
// Pure Node: must not require('vscode').
const { rankPorts, pairBoard, vidRank } = require('./detect');

const upper = (v) => String(v || '').toUpperCase();

/**
 * Picker description: the board on a matched drive ("Feather ESP32-S3 TFT (E:)"), else the
 * manufacturer, or VID:PID when it is missing or the generic "Microsoft".
 * @param {Map<string, object>} [matches] drive path -> port, from matchDrives
 * @param {Array<{path: string, info: object|null}>} [drives]
 */
function describePort(p, matches, drives) {
  for (const [drivePath, port] of matches || []) {
    if (port.path !== p.path) continue;
    const d = (drives || []).find(x => x.path === drivePath);
    const board = d && d.info && d.info.board;
    return board ? `${board} (${drivePath})` : drivePath;
  }
  const m = p.manufacturer;
  if (m && m !== 'Microsoft') return m;
  return `${upper(p.vendorId)}:${upper(p.productId)}`;
}

/**
 * Ports for the manual pick.
 * @returns {{known: object[], other: object[]}} known: ranked CircuitPython/bridge ports;
 *   other: USB ports with an unknown VID (no Bluetooth or other ports without a VID)
 */
function portLists(ports) {
  const other = (ports || [])
    .filter(p => p && p.vendorId && vidRank(upper(p.vendorId)) < 0)
    .sort((a, b) => String(a.path).localeCompare(String(b.path), 'en', { numeric: true }));
  return { known: rankPorts(ports), other };
}

/**
 * @param {{setting?: string, ports: object[], drives: Array<{path: string, info: object|null}>,
 *   matches?: Map<string, object>, drive?: string}} input
 *   matches: drive path -> port (matchDrives); drive: the drive the code goes to (devicePath)
 * @returns {{port: object|null, drive: string|null, candidates: Array<{port: object, description: string}>}}
 *   port set: connect to it; candidates non-empty: let the user pick; both empty: no port found.
 */
function choosePort({ setting, ports, drives, matches, drive }) {
  const ranked = rankPorts(ports);
  if (setting) {
    // a port the user picked by hand may have an unknown VID
    const hit = ranked.find(p => p.path === setting) || (ports || []).find(p => p && p.path === setting);
    if (hit) return { port: hit, drive: null, candidates: [] };
  }
  // The board whose drive gets the code, matched by UID.
  const m = matches || new Map();
  if (drive && m.has(drive)) return { port: m.get(drive), drive, candidates: [] };
  if (drives.length === 1 && m.has(drives[0].path)) {
    return { port: m.get(drives[0].path), drive: drives[0].path, candidates: [] };
  }
  // Automatic choice: known ports only.
  const pair = pairBoard(drives, ranked);
  if (!pair.ambiguous) return { port: pair.port, drive: pair.drive, candidates: [] };
  // ambiguous only because of several drives: the port itself is clear
  if (ranked.length <= 1) return { port: ranked[0] || null, drive: null, candidates: [] };
  return {
    port: null,
    drive: null,
    candidates: ranked.map(p => ({ port: p, description: describePort(p, m, drives) })),
  };
}

module.exports = { choosePort, describePort, portLists };
