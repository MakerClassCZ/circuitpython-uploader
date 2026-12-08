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

test('openSerial with lines released: hupcl off, DTR+RTS cleared once', async () => {
  MockBinding.reset();
  MockBinding.createPort('/dev/C3', { echo: true, record: true });
  const setCalls = [];
  const openOpts = [];
  const origOpen = MockBinding.open.bind(MockBinding);
  const binding = Object.assign(Object.create(MockBinding), {
    async open(opts) {
      openOpts.push(opts);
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
    const t = await serial.openSerial('/dev/C3', { lines: 'released' });
    assert.strictEqual(openOpts[0].hupcl, false);
    assert.strictEqual(setCalls.length, 1);
    assert.strictEqual(setCalls[0].dtr, false);
    assert.strictEqual(setCalls[0].rts, false);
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

// Fake binding port whose write/close can fail and which can be "unplugged" (pending read rejects).
function fakeBinding({ failWrite = false, failClose = false } = {}) {
  const ports = [];
  return {
    ports,
    list: async () => [],
    open: async (opts) => {
      let isOpen = true;
      let readReject = null;
      const p = {
        get isOpen() { return isOpen; },
        openOptions: opts,
        set: async () => {},
        read: () => new Promise((resolve, reject) => { readReject = reject; }),
        write: async () => { if (failWrite) throw new Error('write failed'); },
        close: async () => {
          if (failClose) throw new Error('close failed');
          isOpen = false;
          if (readReject) { const e = new Error('canceled'); e.canceled = true; readReject(e); }
        },
        drain: async () => {},
        flush: async () => {},
        update: async () => {},
        get: async () => ({}),
        getBaudRate: async () => ({ baudRate: 115200 }),
        unplug() { readReject(new Error('device gone')); },
      };
      ports.push(p);
      return p;
    },
  };
}

// Collects uncaught exceptions and unhandled rejections during fn().
async function strayErrors(fn) {
  const stray = [];
  const onErr = (e) => stray.push(e);
  process.on('uncaughtException', onErr);
  process.on('unhandledRejection', onErr);
  try {
    await fn();
    await new Promise((r) => setTimeout(r, 50));
  } finally {
    process.off('uncaughtException', onErr);
    process.off('unhandledRejection', onErr);
  }
  return stray;
}

test('a failed write rejects, fires onClose once with an error, and throws nothing stray', async () => {
  const binding = fakeBinding({ failWrite: true });
  serial._setBindingForTests(binding);
  try {
    const closes = [];
    let writeErr = null;
    const stray = await strayErrors(async () => {
      const t = await serial.openSerial('COM5');
      t.onData(() => {});
      t.onClose((err) => closes.push(err));
      await t.write('x').catch((e) => { writeErr = e; });
    });
    assert.deepStrictEqual(stray, []);
    assert.ok(writeErr, 'write rejected');
    assert.strictEqual(closes.length, 1);
    assert.ok(closes[0] instanceof Error);
  } finally {
    serial._resetForTests();
  }
});

test('unplug with a failing close still fires onClose once, with no unhandled rejection', async () => {
  const binding = fakeBinding({ failClose: true });
  serial._setBindingForTests(binding);
  try {
    const closes = [];
    const stray = await strayErrors(async () => {
      const t = await serial.openSerial('COM5');
      t.onData(() => {});
      t.onClose((err) => closes.push(err));
      await new Promise((r) => setTimeout(r, 10));
      binding.ports[0].unplug();
    });
    assert.deepStrictEqual(stray, []);
    assert.strictEqual(closes.length, 1);
    assert.strictEqual(closes[0].message, 'close failed');
  } finally {
    serial._resetForTests();
  }
});

test('plain unplug fires onClose once with the disconnect error', async () => {
  const binding = fakeBinding();
  serial._setBindingForTests(binding);
  try {
    const closes = [];
    const stray = await strayErrors(async () => {
      const t = await serial.openSerial('COM5');
      t.onData(() => {});
      t.onClose((err) => closes.push(err));
      await new Promise((r) => setTimeout(r, 10));
      binding.ports[0].unplug();
    });
    assert.deepStrictEqual(stray, []);
    assert.strictEqual(closes.length, 1);
    assert.ok(closes[0] && closes[0].disconnected);
  } finally {
    serial._resetForTests();
  }
});
