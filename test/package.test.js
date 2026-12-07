'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { prebuildFor, TARGETS } = require('../scripts/package.js');

test('prebuildFor maps VS Code targets to bindings-cpp prebuild folders', () => {
  assert.strictEqual(prebuildFor('darwin-arm64'), 'darwin-x64+arm64');
  assert.strictEqual(prebuildFor('darwin-x64'), 'darwin-x64+arm64');
  assert.strictEqual(prebuildFor('linux-armhf'), 'linux-arm');
  assert.strictEqual(prebuildFor('win32-x64'), 'win32-x64');
  assert.strictEqual(prebuildFor('linux-arm64'), 'linux-arm64');
});

test('TARGETS lists the seven platforms', () => {
  assert.deepStrictEqual([...TARGETS].sort(), [
    'darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-armhf', 'linux-x64', 'win32-arm64', 'win32-x64',
  ]);
});
