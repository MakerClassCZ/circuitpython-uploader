'use strict';

/**
 * Classify a serial-port open failure.
 * @param {Error} err
 * @param {string} platform process.platform value
 * @returns {'busy'|'permission'|'missing'|'other'}
 */
function classifyOpenError(err, platform) {
  const msg = String((err && err.message) || '');
  const code = err && err.code;

  if (platform === 'win32') {
    if (/access denied/i.test(msg)) return 'busy';
    if (/file not found/i.test(msg)) return 'missing';
    return 'other';
  }

  if (code === 'EACCES' || /permission denied/i.test(msg)) return 'permission';
  if (/resource temporarily unavailable|cannot lock port|resource busy/i.test(msg)) return 'busy';
  if (code === 'ENOENT' || /no such file/i.test(msg)) return 'missing';
  return 'other';
}

module.exports = { classifyOpenError };
