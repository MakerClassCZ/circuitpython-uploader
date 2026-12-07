const test = require('node:test');
const assert = require('node:assert');
const { parseBootOut, rankPorts, pairBoard } = require('../src/detect');

const win = (path, mi, serial, vid = '239A', pid = '811E') => ({
  path,
  manufacturer: 'Microsoft',
  serialNumber: serial,
  pnpId: `USB\\VID_${vid}&PID_${pid}&MI_${mi}\\${serial}`,
  vendorId: vid,
  productId: pid,
});

test('parseBootOut reads version, board and board id', () => {
  const text = 'Adafruit CircuitPython 10.0.3 on 2025-10-17; Raspberry Pi Pico W with rp2040\r\nBoard ID:raspberry_pi_pico_w\r\n';
  assert.deepStrictEqual(parseBootOut(text), {
    version: '10.0.3',
    board: 'Raspberry Pi Pico W',
    boardId: 'raspberry_pi_pico_w',
  });
});

test('parseBootOut without board id, and empty input', () => {
  const r = parseBootOut('Adafruit CircuitPython 9.2.1 on 2025-01-01; Foo Board with samd51\n');
  assert.strictEqual(r.boardId, null);
  assert.strictEqual(r.version, '9.2.1');
  assert.strictEqual(parseBootOut(''), null);
});

test('rankPorts drops ports without vendorId and keeps 239A', () => {
  const bt = { path: 'COM1', manufacturer: 'Microsoft', pnpId: 'BTHENUM\\X' };
  const cp = { path: 'COM4', vendorId: '239A', productId: '811E', serialNumber: 'A' };
  assert.deepStrictEqual(rankPorts([bt, cp]), [cp]);
});

test('rankPorts normalises lower-case vendorId', () => {
  const p = { path: '/dev/ttyACM0', vendorId: '239a', productId: '811e', serialNumber: 'A' };
  const r = rankPorts([p]);
  assert.strictEqual(r.length, 1);
  assert.strictEqual(r[0].vendorId, '239A');
});

test('prefers the REPL interface of a composite device', () => {
  const a = win('COM4', '00', 'S1');
  const b = win('COM9', '02', 'S1');
  assert.deepStrictEqual(rankPorts([b, a]).map((p) => p.path), ['COM4']);
});

test('groups Windows interfaces with different instance serials by pnpId prefix', () => {
  const a = win('COM4', '00', '8&1A392482&0&0000');
  const b = win('COM9', '02', '8&1A392482&0&0002');
  const other = win('COM12', '00', '8&2BBBBBBB&0&0000');
  const r = rankPorts([b, a, other]).map((p) => p.path);
  assert.deepStrictEqual(r.sort(), ['COM12', 'COM4']);
});

test('prefers lowest path on macOS-style ports', () => {
  const mk = (p) => ({ path: p, vendorId: '239A', productId: '811E', serialNumber: 'SER' });
  const r = rankPorts([mk('/dev/cu.usbmodem1103'), mk('/dev/cu.usbmodem1101')]);
  assert.deepStrictEqual(r.map((p) => p.path), ['/dev/cu.usbmodem1101']);
});

test('natural sort of paths (COM9 before COM10)', () => {
  const mk = (p) => ({ path: p, vendorId: '239A', serialNumber: 'SER' });
  assert.deepStrictEqual(rankPorts([mk('COM10'), mk('COM9')]).map((p) => p.path), ['COM9']);
});

test('orders CircuitPython, then Raspberry Pi, then bridges', () => {
  const br = { path: 'COM3', vendorId: '1A86', serialNumber: 'x' };
  const cp = { path: 'COM4', vendorId: '239A', serialNumber: 'y' };
  const rp = { path: 'COM5', vendorId: '2E8A', serialNumber: 'z' };
  assert.deepStrictEqual(rankPorts([br, cp, rp]).map((p) => p.vendorId), ['239A', '2E8A', '1A86']);
});

test('Espressif 303A ranks with CircuitPython, unknown VIDs dropped', () => {
  const es = { path: 'COM6', vendorId: '303A', serialNumber: 'e' };
  const rp = { path: 'COM5', vendorId: '2E8A', serialNumber: 'z' };
  const un = { path: 'COM7', vendorId: 'FFFF', serialNumber: 'u' };
  assert.deepStrictEqual(rankPorts([rp, es, un]).map((p) => p.path), ['COM6', 'COM5']);
});

test('pairBoard pairs one drive with one port', () => {
  const p = { path: 'COM4' };
  assert.deepStrictEqual(pairBoard([{ path: 'E:' }], [p]), { drive: 'E:', port: p, ambiguous: false });
});

test('pairBoard with no drive and one port returns the port only', () => {
  const p = { path: 'COM4' };
  assert.deepStrictEqual(pairBoard([], [p]), { drive: null, port: p, ambiguous: false });
});

test('pairBoard is ambiguous with several ports or several drives', () => {
  const p = { path: 'COM4' }, q = { path: 'COM5' };
  assert.strictEqual(pairBoard([{ path: 'E:' }], [p, q]).ambiguous, true);
  assert.strictEqual(pairBoard([{ path: 'E:' }, { path: 'F:' }], [p]).ambiguous, true);
  assert.strictEqual(pairBoard([], [p, q]).ambiguous, true);
});

test('pairBoard with nothing is not ambiguous', () => {
  assert.deepStrictEqual(pairBoard([], []), { drive: null, port: null, ambiguous: false });
});
