const test = require('node:test');
const assert = require('node:assert');
const { choosePort } = require('../src/portChoice');

const cp = (path, serial, extra = {}) => ({
  path, vendorId: '239A', productId: '80F4', serialNumber: serial, manufacturer: 'Raspberry Pi', ...extra,
});
const drive = (path, board) => ({ path, info: board ? { version: '10.0.3', board, boardId: null } : null });

test('setting wins over several ports when that port is present', () => {
  const r = choosePort({ setting: 'COM5', ports: [cp('COM4', 'A'), cp('COM5', 'B')], drives: [] });
  assert.strictEqual(r.port.path, 'COM5');
  assert.deepStrictEqual(r.candidates, []);
});

test('setting naming a port the reconnect logic cannot see is ignored', () => {
  // unknown VID: BoardConnection only polls ranked ports, so it could never reconnect
  const odd = { path: 'COM9', vendorId: 'FFFF' };
  const r = choosePort({ setting: 'COM9', ports: [cp('COM4', 'A'), odd], drives: [] });
  assert.strictEqual(r.port.path, 'COM4');
});

test('setting for a missing port falls back to automatic pairing', () => {
  const p = cp('COM4', 'A');
  const r = choosePort({ setting: 'COM7', ports: [p], drives: [drive('E:', 'Pico')] });
  assert.strictEqual(r.port.path, 'COM4');
  assert.strictEqual(r.drive, 'E:');
});

test('one board: pairs drive and port', () => {
  const r = choosePort({ setting: '', ports: [cp('COM4', 'A')], drives: [drive('E:', 'Pico')] });
  assert.strictEqual(r.port.path, 'COM4');
  assert.strictEqual(r.drive, 'E:');
  assert.deepStrictEqual(r.candidates, []);
});

test('several drives but one known port: the port is still clear', () => {
  const r = choosePort({ setting: '', ports: [cp('COM4', 'A')], drives: [drive('E:'), drive('F:')] });
  assert.strictEqual(r.port.path, 'COM4');
  assert.strictEqual(r.drive, null);
});

test('several ports: no port, candidates described by manufacturer', () => {
  const r = choosePort({
    setting: undefined,
    ports: [cp('COM4', 'A'), cp('COM5', 'B', { vendorId: '303A', manufacturer: 'Espressif' })],
    drives: [drive('E:', 'Pico')],
  });
  assert.strictEqual(r.port, null);
  assert.deepStrictEqual(r.candidates.map(c => [c.port.path, c.description]), [
    ['COM4', 'Raspberry Pi'],
    ['COM5', 'Espressif'],
  ]);
});

test('candidate without manufacturer is described by VID:PID', () => {
  const r = choosePort({ setting: '', ports: [cp('COM4', 'A', { manufacturer: undefined }), cp('COM5', 'B')], drives: [] });
  assert.strictEqual(r.candidates[0].description, '239A:80F4');
});

test('no known port: nothing to connect to', () => {
  const r = choosePort({ setting: '', ports: [{ path: 'COM1' }], drives: [drive('E:', 'Pico')] });
  assert.strictEqual(r.port, null);
  assert.deepStrictEqual(r.candidates, []);
});
