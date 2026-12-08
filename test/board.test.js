'use strict';

const test = require('node:test');
const assert = require('node:assert');

const flush = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
};

function fakeTransport(path) {
  const t = {
    path,
    written: [],
    closed: false,
    _data: null,
    _close: null,
    async write(d) { t.written.push(d); },
    onData(cb) { t._data = cb; },
    onClose(cb) { t._close = cb; },
    async close() { t.closed = true; },
    emitData(b) { t._data(b); },
    drop() { t._close(); },
  };
  return t;
}

function setup(openImpl) {
  const transports = [];
  const opened = [];
  let ports = [];
  const open = openImpl || (async (path) => {
    opened.push(path);
    const t = fakeTransport(path);
    transports.push(t);
    return t;
  });
  const wrapped = async (path, opts) => {
    if (openImpl) opened.push(path);
    return open(path, opts);
  };
  const { BoardConnection: B } = require('../src/board');
  const board = new B({
    open: wrapped,
    list: async () => ports,
    rank: (p) => p,
    pollMs: 1000,
  });
  return { board, transports, opened, setPorts: (p) => { ports = p; } };
}

test('emits data from the transport', async () => {
  const { board, transports } = setup();
  const got = [];
  board.on('data', (b) => got.push(b));
  await board.connect({ path: 'COM3', serialNumber: 'X' });
  assert.strictEqual(board.state, 'connected');
  assert.strictEqual(board.port.path, 'COM3');
  transports[0].emitData(Buffer.from('hi'));
  assert.deepStrictEqual(got, [Buffer.from('hi')]);
  await board.write('abc');
  assert.deepStrictEqual(transports[0].written, ['abc']);
  await board.disconnect();
});

test('opens bridges and ESP32 USB-Serial/JTAG with lines released, native USB asserted', async () => {
  const seen = [];
  const { board } = setup(async (path, opts) => { seen.push([path, opts.lines]); return fakeTransport(path); });
  await board.connect({ path: 'COM53', vendorId: '303a', productId: '1001' });
  await board.disconnect();
  await board.connect({ path: 'COM8', vendorId: '1A86', productId: '7523' });
  await board.disconnect();
  await board.connect({ path: 'COM4', vendorId: '239A', productId: '811E' });
  await board.disconnect();
  assert.deepStrictEqual(seen, [['COM53', 'released'], ['COM8', 'released'], ['COM4', 'asserted']]);
});

test('reconnects to same serialNumber on a new path', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const { board, transports, opened, setPorts } = setup();
  const states = [];
  board.on('state', (s) => states.push(s));
  await board.connect({ path: 'COM3', serialNumber: 'X' });
  transports[0].drop();
  assert.strictEqual(board.state, 'waiting');
  setPorts([{ path: 'COM7', serialNumber: 'X' }]);
  t.mock.timers.tick(1000);
  await flush();
  assert.deepStrictEqual(opened, ['COM3', 'COM7']);
  assert.strictEqual(board.state, 'connected');
  assert.strictEqual(board.port.path, 'COM7');
  assert.ok(states.includes('waiting'));
  await board.disconnect();
});

test('reconnects to same path when no serialNumber', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const { board, transports, opened, setPorts } = setup();
  await board.connect({ path: 'COM3' });
  transports[0].drop();
  setPorts([{ path: 'COM9' }]);
  t.mock.timers.tick(1000);
  await flush();
  assert.deepStrictEqual(opened, ['COM3']);
  setPorts([{ path: 'COM3' }]);
  t.mock.timers.tick(1000);
  await flush();
  assert.deepStrictEqual(opened, ['COM3', 'COM3']);
  assert.strictEqual(board.state, 'connected');
  await board.disconnect();
});

test('does not reconnect after disconnect()', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const { board, transports, opened, setPorts } = setup();
  await board.connect({ path: 'COM3', serialNumber: 'X' });
  await board.disconnect();
  assert.strictEqual(board.state, 'disconnected');
  assert.strictEqual(board.port, null);
  assert.ok(transports[0].closed);
  transports[0].drop(); // late close event must be ignored
  setPorts([{ path: 'COM7', serialNumber: 'X' }]);
  t.mock.timers.tick(5000);
  await flush();
  assert.deepStrictEqual(opened, ['COM3']);
  assert.strictEqual(board.state, 'disconnected');
  await board.disconnect(); // safe twice
});

test('reconnects to a port with an unknown VID that the ranking leaves out', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const transports = [];
  const opened = [];
  let ports = [];
  const { BoardConnection: B } = require('../src/board');
  const board = new B({
    open: async (path) => {
      opened.push(path);
      const tr = fakeTransport(path);
      transports.push(tr);
      return tr;
    },
    list: async () => ports,
    rank: (list) => list.filter((p) => p.vendorId === '239A'),
    pollMs: 1000,
  });
  await board.connect({ path: 'COM9', vendorId: 'FFFF', serialNumber: 'Z' });
  transports[0].drop();
  ports = [{ path: 'COM4', vendorId: '239A', serialNumber: 'A' }, { path: 'COM10', vendorId: 'FFFF', serialNumber: 'Z' }];
  t.mock.timers.tick(1000);
  await flush();
  assert.deepStrictEqual(opened, ['COM9', 'COM10']);
  assert.strictEqual(board.state, 'connected');
  await board.disconnect();
});

test('disconnect while waiting stops polling', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const { board, transports, opened, setPorts } = setup();
  await board.connect({ path: 'COM3', serialNumber: 'X' });
  transports[0].drop();
  await board.disconnect();
  setPorts([{ path: 'COM7', serialNumber: 'X' }]);
  t.mock.timers.tick(5000);
  await flush();
  assert.deepStrictEqual(opened, ['COM3']);
});

const failWith = (kind) => {
  const e = new Error(kind);
  e.kind = kind;
  return e;
};

async function poll(t, times) {
  for (let i = 0; i < times; i++) {
    t.mock.timers.tick(1000);
    await flush();
  }
}

test('short busy spell during reconnect: retried each poll, connects, no error', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let n = 0;
  const { board, setPorts, opened } = setup(async (path) => {
    n++;
    if (n === 1 || n >= 5) return fakeTransport(path);
    throw failWith('busy');
  });
  const errors = [];
  board.on('error', (e) => errors.push(e));
  await board.connect({ path: 'COM3', serialNumber: 'X' });
  board._transport.drop();
  setPorts([{ path: 'COM3', serialNumber: 'X' }]);
  await poll(t, 3);
  assert.strictEqual(opened.length, 4, 'retried each poll');
  assert.strictEqual(board.state, 'waiting');
  await poll(t, 1);
  assert.strictEqual(board.state, 'connected');
  assert.strictEqual(errors.length, 0);
  await board.disconnect();
});

test('transient missing twice then success: connected, no error', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let n = 0;
  const { board, setPorts, opened } = setup(async (path) => {
    n++;
    if (n === 2 || n === 3) throw failWith('missing');
    return fakeTransport(path);
  });
  const errors = [];
  board.on('error', (e) => errors.push(e));
  await board.connect({ path: 'COM3', serialNumber: 'X' });
  board._transport.drop();
  setPorts([{ path: 'COM3', serialNumber: 'X' }]);
  await poll(t, 3);
  assert.strictEqual(opened.length, 4);
  assert.strictEqual(board.state, 'connected');
  assert.strictEqual(errors.length, 0);
  await board.disconnect();
});

test('persistent failure: one error after 5 polls, retries continue', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let n = 0;
  const { board, setPorts, opened } = setup(async (path) => {
    n++;
    if (n === 1) return fakeTransport(path);
    throw failWith('other');
  });
  const errors = [];
  board.on('error', (e) => errors.push(e));
  await board.connect({ path: 'COM3', serialNumber: 'X' });
  board._transport.drop();
  setPorts([{ path: 'COM3', serialNumber: 'X' }]);
  await poll(t, 4);
  assert.strictEqual(errors.length, 0);
  await poll(t, 1);
  assert.strictEqual(errors.length, 1);
  assert.strictEqual(errors[0].kind, 'other');
  assert.strictEqual(errors[0].port.path, 'COM3');
  await poll(t, 3);
  assert.strictEqual(errors.length, 1, 'reported once');
  assert.strictEqual(opened.length, 9, 'still retried every poll');
  assert.strictEqual(board.state, 'waiting');
  await board.disconnect();
});

test('a poll without the port breaks the failure streak', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let n = 0;
  const { board, setPorts } = setup(async (path) => {
    n++;
    if (n === 1) return fakeTransport(path);
    throw failWith('other');
  });
  const errors = [];
  board.on('error', (e) => errors.push(e));
  await board.connect({ path: 'COM3', serialNumber: 'X' });
  board._transport.drop();
  setPorts([{ path: 'COM3', serialNumber: 'X' }]);
  await poll(t, 4);
  setPorts([]);
  await poll(t, 1);
  setPorts([{ path: 'COM3', serialNumber: 'X' }]);
  await poll(t, 4);
  assert.strictEqual(errors.length, 0);
  await poll(t, 1);
  assert.strictEqual(errors.length, 1);
  await board.disconnect();
});

test('first connect on a busy port waits, reports once, and connects when freed', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let busy = true;
  const { board, setPorts, opened } = setup(async (path) => {
    if (busy) throw failWith('busy');
    return fakeTransport(path);
  });
  const errors = [];
  const states = [];
  board.on('error', (e) => errors.push(e));
  board.on('state', (s, d) => states.push([s, d]));
  const port = { path: 'COM3', serialNumber: 'X' };
  await board.connect(port); // resolves
  assert.strictEqual(board.state, 'waiting');
  assert.deepStrictEqual(states[states.length - 1], ['waiting', 'busy']);
  assert.strictEqual(errors.length, 1);
  assert.strictEqual(errors[0].kind, 'busy');
  assert.strictEqual(errors[0].port, port);
  setPorts([port]);
  await poll(t, 7);
  assert.strictEqual(errors.length, 1, 'not reported again after 5 polls');
  assert.strictEqual(opened.length, 8);
  busy = false;
  await poll(t, 1);
  assert.strictEqual(board.state, 'connected');
  await board.disconnect();
});

test('waiting after a lost connection carries no busy detail', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const { board, transports } = setup();
  const states = [];
  board.on('state', (s, d) => states.push([s, d]));
  await board.connect({ path: 'COM3', serialNumber: 'X' });
  transports[0].drop();
  assert.deepStrictEqual(states[states.length - 1], ['waiting', undefined]);
  await board.disconnect();
});

test('busy without an error listener does not throw or stop polling', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let busy = true;
  const { board, setPorts } = setup(async (path) => {
    if (busy) {
      const e = new Error('busy');
      e.kind = 'busy';
      throw e;
    }
    return fakeTransport(path);
  });
  const port = { path: 'COM3', serialNumber: 'X' };
  await board.connect(port);
  setPorts([port]);
  busy = false;
  t.mock.timers.tick(1000);
  await flush();
  assert.strictEqual(board.state, 'connected');
  await board.disconnect();
});

test('initial connect failure rejects and leaves state disconnected', async () => {
  const { board } = setup(async () => {
    const e = new Error('nope');
    e.kind = 'permission';
    throw e;
  });
  await assert.rejects(board.connect({ path: 'COM3' }), { kind: 'permission' });
  assert.strictEqual(board.state, 'disconnected');
  assert.strictEqual(board.port, null);
});

test('write is a no-op when disconnected', async () => {
  const { board } = setup();
  await board.write('x');
});
