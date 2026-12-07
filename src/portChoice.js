'use strict';

// Choose the console port from the setting, drive pairing and the port list.
// Pure Node: must not require('vscode').
const { rankPorts, pairBoard } = require('./detect');

/**
 * @param {{setting?: string, ports: object[], drives: Array<{path: string, info: object|null}>}} input
 * @returns {{port: object|null, drive: string|null, candidates: Array<{port: object, description: string}>}}
 *   port set: connect to it; candidates non-empty: let the user pick; both empty: no port found.
 */
function choosePort({ setting, ports, drives }) {
  // Only ranked ports: BoardConnection polls rankPorts() to reconnect.
  const ranked = rankPorts(ports);
  if (setting) {
    const hit = ranked.find(p => p.path === setting);
    if (hit) return { port: hit, drive: null, candidates: [] };
  }
  const pair = pairBoard(drives, ranked);
  if (!pair.ambiguous) return { port: pair.port, drive: pair.drive, candidates: [] };
  // ambiguous only because of several drives: the port itself is clear
  if (ranked.length <= 1) return { port: ranked[0] || null, drive: null, candidates: [] };
  return {
    port: null,
    drive: null,
    candidates: ranked.map(p => ({
      port: p,
      description: p.manufacturer || `${p.vendorId}:${String(p.productId || '').toUpperCase()}`,
    })),
  };
}

module.exports = { choosePort };
