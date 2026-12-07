const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

test('bundle exists and exports activate', () => {
  const bundle = path.join(__dirname, '..', 'dist', 'extension.js');
  assert.ok(fs.existsSync(bundle), 'dist/extension.js is missing');
  assert.match(fs.readFileSync(bundle, 'utf8'), /activate/);
});
