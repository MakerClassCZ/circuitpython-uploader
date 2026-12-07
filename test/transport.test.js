'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { MockBinding } = require('@serialport/binding-mock');
const serial = require('../src/transport/serial');

test('loadSerialport returns null and the error when require throws', () => {
  const r = serial.loadSerialport(() => {
    throw new Error('bad ELF');
  });
  assert.strictEqual(r.mod, null);
  assert.strictEqual(r.error.message, 'bad ELF');
});

test('loadSerialport loads the real modules afterwards', () => {
  serial._resetForTests();
  const r = serial.loadSerialport();
  assert.strictEqual(r.error, null);
  assert.strictEqual(typeof r.mod.SerialPortStream, 'function');
});

test('openSerial sets DTR+RTS once and passes data through', async () => {
  MockBinding.reset();
  MockBinding.createPort('/dev/ROBOT', { echo: true, record: true });
  const setCalls = [];
  const origOpen = MockBinding.open.bind(MockBinding);
  const binding = Object.assign(Object.create(MockBinding), {
    async open(opts) {
      const p = await origOpen(opts);
      const origSet = p.set.bind(p);
      p.set = (o) => {
        setCalls.push(o);
        return origSet(o);
      };
      return p;
    },
  });
  serial._setBindingForTests(binding);
  try {
    assert.deepStrictEqual((await serial.listPorts()).map((p) => p.path), ['/dev/ROBOT']);
    const t = await serial.openSerial('/dev/ROBOT');
    assert.strictEqual(setCalls.length, 1);
    assert.strictEqual(setCalls[0].dtr, true);
    assert.strictEqual(setCalls[0].rts, true);
    const got = new Promise((resolve) => t.onData(resolve));
    await t.write('hello');
    assert.strictEqual((await got).toString(), 'hello');
    await t.close();
  } finally {
    serial._resetForTests();
  }
});

test('openSerial rejects with classified kind', async () => {
  MockBinding.reset();
  serial._setBindingForTests(MockBinding);
  try {
    await assert.rejects(serial.openSerial('/dev/NOPE'), (e) => typeof e.kind === 'string');
  } finally {
    serial._resetForTests();
  }
});
