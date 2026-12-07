'use strict';

const FRAME_RE = /File "([^"]+)", line (\d+)/g;

/**
 * Find CircuitPython traceback frame references in one serial line.
 * start/length are offsets in the line exactly as given (ANSI codes and CR kept).
 * @param {string} line
 * @returns {Array<{ file: string, line: number, start: number, length: number }>}
 */
function findTracebackLinks(line) {
  const out = [];
  const re = new RegExp(FRAME_RE.source, 'g');
  let m;
  while ((m = re.exec(line)) !== null) {
    out.push({ file: m[1], line: Number(m[2]), start: m.index, length: m[0].length });
  }
  return out;
}

module.exports = { findTracebackLinks };
