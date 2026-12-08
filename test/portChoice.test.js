const test = require('node:test');
const assert = require('node:assert');
const { choosePort, describePort, portLists } = require('../src/portChoice');

const cp = (path, serial, extra = {}) => ({
  path, vendorId: '239A', productId: '80F4', serialNumber: serial, manufacturer: 'Raspberry Pi', ...extra,
});
const drive = (path, board) => ({ path, info: board ? { version: '10.0.3', board, boardId: null } : null });

test('setting wins over several ports when that port is present', () => {
  const r = choosePort({ setting: 'COM5', ports: [cp('COM4', 'A'), cp('COM5', 'B')], drives: [] });
  assert.strictEqual(r.port.path, 'COM5');
  assert.deepStrictEqual(r.candidates, []);
});

test('setting naming a present port with an unknown VID is honoured', () => {
  const odd = { path: 'COM9', vendorId: 'ffff', productId: '0001' };
  const r = choosePort({ setting: 'COM9', ports: [cp('COM4', 'A'), odd], drives: [] });
  assert.strictEqual(r.port.path, 'COM9');
  assert.deepStrictEqual(r.candidates, []);
});

test('describePort: manufacturer, else VID:PID in upper case', () => {
  assert.strictEqual(describePort({ vendorId: '239A', productId: '80F4', manufacturer: 'Raspberry Pi' }), 'Raspberry Pi');
  assert.strictEqual(describePort({ vendorId: '239a', productId: '80f4', manufacturer: 'Microsoft' }), '239A:80F4');
  assert.strictEqual(describePort({ vendorId: 'ffff', productId: 'abcd', manufacturer: '' }), 'FFFF:ABCD');
  assert.strictEqual(describePort({ vendorId: 'ffff', productId: 'abcd' }), 'FFFF:ABCD');
});

test('portLists: known ports ranked, other = unknown VIDs, no Bluetooth or sibling interfaces', () => {
  const ports = [
    { path: 'COM20', vendorId: 'ffff', productId: '0001' },
    cp('COM4', 'A', { pnpId: 'USB\VID_239A&PID_80F4&MI_00\8&1A39&0&0000' }),
    cp('COM5', 'A', { pnpId: 'USB\VID_239A&PID_80F4&MI_02\8&1A39&0&0002' }),
    { path: 'COM3' }, // Bluetooth: no VID
    { path: 'COM12', vendorId: '1234', productId: '5678', manufacturer: 'Microsoft' },
  ];
  const { known, other } = portLists(ports);
  assert.deepStrictEqual(known.map(p => p.path), ['COM4']);
  assert.deepStrictEqual(other.map(p => p.path), ['COM12', 'COM20']);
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

test('the drive the code goes to selects its UID-matched port among several', () => {
  const a = cp('COM4', 'A'), b = cp('COM5', 'B');
  const drives = [drive('E:', 'Feather'), drive('M:', 'Fruit Jam')];
  const matches = new Map([['E:', a], ['M:', b]]);
  const r = choosePort({ setting: '', ports: [a, b], drives, matches, drive: 'M:' });
  assert.strictEqual(r.port.path, 'COM5');
  assert.strictEqual(r.drive, 'M:');
});

test('a single drive with a matched port wins even with other ports present', () => {
  const a = cp('COM4', 'A'), b = cp('COM5', 'B');
  const r = choosePort({ setting: '', ports: [a, b], drives: [drive('E:', 'Feather')], matches: new Map([['E:', b]]) });
  assert.strictEqual(r.port.path, 'COM5');
});

test('setting still wins over a UID match', () => {
  const a = cp('COM4', 'A'), b = cp('COM5', 'B');
  const r = choosePort({ setting: 'COM4', ports: [a, b], drives: [drive('E:', 'Feather')], matches: new Map([['E:', b]]), drive: 'E:' });
  assert.strictEqual(r.port.path, 'COM4');
});

test('candidates name the board of a matched drive', () => {
  const a = cp('COM4', 'A', { manufacturer: 'Microsoft' }), b = cp('COM5', 'B', { manufacturer: 'Microsoft' });
  const drives = [drive('E:', 'Adafruit Feather ESP32-S3 TFT'), drive('F:')];
  const r = choosePort({ setting: '', ports: [a, b], drives, matches: new Map([['E:', a]]), drive: 'F:' });
  assert.deepStrictEqual(r.candidates.map(c => c.description), ['Adafruit Feather ESP32-S3 TFT (E:)', '239A:80F4']);
});
