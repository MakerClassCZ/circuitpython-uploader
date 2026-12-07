'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { classifyOpenError } = require('../src/serialErrors');

const cases = [
  ['win32', new Error('Opening COM4: Access denied'), 'busy'],
  ['win32', new Error('Opening COM9: File not found'), 'missing'],
  ['linux', Object.assign(new Error('Error: Permission denied, cannot open /dev/ttyACM0'), { code: 'EACCES' }), 'permission'],
  ['linux', new Error('Error Resource temporarily unavailable Cannot lock port'), 'busy'],
  ['darwin', new Error('Error: Resource busy, cannot open /dev/cu.usbmodem1101'), 'busy'],
  ['linux', new Error('something odd'), 'other'],
  ['win32', new Error('something odd'), 'other'],
];

for (const [platform, err, expected] of cases) {
  test(`classifyOpenError ${platform}: ${err.message}`, () => {
    assert.strictEqual(classifyOpenError(err, platform), expected);
  });
}
