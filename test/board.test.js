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

test('open failure with busy is reported once and retried while still listed', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let n = 0;
  const { board, setPorts, opened } = setup(async (path) => {
    n++;
    if (n === 1 || n >= 5) return fakeTransport(path);
    const e = new Error('busy');
    e.kind = 'busy';
    throw e;
  });
  const errors = [];
  board.on('error', (e) => errors.push(e));
  await board.connect({ path: 'COM3', serialNumber: 'X' });
  board._transport.drop();
  setPorts([{ path: 'COM3', serialNumber: 'X' }]);
  for (let i = 0; i < 3; i++) {
    t.mock.timers.tick(1000);
    await flush();
  }
  assert.strictEqual(errors.length, 1);
  assert.strictEqual(errors[0].kind, 'busy');
  assert.strictEqual(opened.length, 4, 'busy port retried each poll');
  assert.strictEqual(board.state, 'waiting');
  t.mock.timers.tick(1000);
  await flush();
  assert.strictEqual(board.state, 'connected');
  assert.strictEqual(errors.length, 1);
  await board.disconnect();
});

test('non-busy open failure is reported once and not retried until the port reappears', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let n = 0;
  const { board, setPorts, opened } = setup(async (path) => {
    n++;
    if (n === 1) return fakeTransport(path);
    const e = new Error('x');
    e.kind = 'permission';
    throw e;
  });
  const errors = [];
  board.on('error', (e) => errors.push(e));
  await board.connect({ path: 'COM3', serialNumber: 'X' });
  board._transport.drop();
  setPorts([{ path: 'COM3', serialNumber: 'X' }]);
  for (let i = 0; i < 3; i++) {
    t.mock.timers.tick(1000);
    await flush();
  }
  assert.strictEqual(errors.length, 1);
  assert.strictEqual(opened.length, 2);
  setPorts([]);
  t.mock.timers.tick(1000);
  await flush();
  setPorts([{ path: 'COM3', serialNumber: 'X' }]);
  t.mock.timers.tick(1000);
  await flush();
  assert.strictEqual(opened.length, 3);
  assert.strictEqual(errors.length, 2);
  await board.disconnect();
});

test('first connect on a busy port waits, reports once, and connects when freed', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let busy = true;
  const { board, setPorts, opened } = setup(async (path) => {
    if (busy) {
      const e = new Error('busy');
      e.kind = 'busy';
      throw e;
    }
    return fakeTransport(path);
  });
  const errors = [];
  board.on('error', (e) => errors.push(e));
  const port = { path: 'COM3', serialNumber: 'X' };
  await board.connect(port); // resolves
  assert.strictEqual(board.state, 'waiting');
  assert.strictEqual(errors.length, 1);
  assert.strictEqual(errors[0].kind, 'busy');
  assert.strictEqual(errors[0].port, port);
  setPorts([port]);
  for (let i = 0; i < 2; i++) {
    t.mock.timers.tick(1000);
    await flush();
  }
  assert.strictEqual(errors.length, 1);
  assert.strictEqual(opened.length, 3);
  busy = false;
  t.mock.timers.tick(1000);
  await flush();
  assert.strictEqual(board.state, 'connected');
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
