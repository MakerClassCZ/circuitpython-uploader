'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { findTracebackLinks } = require('../src/traceback');

test('parses CircuitPython traceback frame line', () => {
  assert.deepStrictEqual(
    findTracebackLinks('  File "code.py", line 12, in <module>'),
    [{ file: 'code.py', line: 12, start: 2, length: 23 }]
  );
});

test('keeps absolute-looking paths', () => {
  const res = findTracebackLinks('  File "/lib/foo.py", line 3, in bar');
  assert.strictEqual(res.length, 1);
  assert.strictEqual(res[0].file, '/lib/foo.py');
  assert.strictEqual(res[0].line, 3);
});

test('returns empty array for non-frame lines', () => {
  assert.deepStrictEqual(findTracebackLinks('Traceback (most recent call last):'), []);
});

test('offsets are taken from the raw line including ANSI codes and trailing CR', () => {
  const raw = '\x1b[31m  File "code.py", line 7, in f\x1b[0m\r';
  const res = findTracebackLinks(raw);
  assert.strictEqual(res.length, 1);
  assert.strictEqual(res[0].start, 5 + 2);
  assert.strictEqual(raw.substr(res[0].start, res[0].length), 'File "code.py", line 7');
});

test('returns all matches on one line', () => {
  const res = findTracebackLinks('File "a.py", line 1 and File "b.py", line 22');
  assert.deepStrictEqual(res.map((r) => [r.file, r.line]), [['a.py', 1], ['b.py', 22]]);
});
