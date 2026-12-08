'use strict';

const { classifyOpenError } = require('../serialErrors');

let cached = null;
let bindingOverride = null;

/**
 * Lazily load the serialport family. Never throws.
 * The result is cached unless a custom requireFn is injected (tests).
 * @returns {{ mod: object|null, error: Error|null }}
 */
function loadSerialport(requireFn) {
  const injected = typeof requireFn === 'function';
  if (!injected && cached) return cached;
  const req = injected ? requireFn : require;
  let result;
  try {
    req('serialport');
    result = {
      mod: {
        SerialPortStream: req('@serialport/stream').SerialPortStream,
        autoDetect: req('@serialport/bindings-cpp').autoDetect,
      },
      error: null,
    };
  } catch (err) {
    result = { mod: null, error: err instanceof Error ? err : new Error(String(err)) };
  }
  if (!injected) cached = result;
  return result;
}

function getBinding() {
  if (bindingOverride) return bindingOverride;
  const { mod } = loadSerialport();
  return mod ? mod.autoDetect() : null;
}

function _setBindingForTests(binding) {
  bindingOverride = binding;
}

function _resetForTests() {
  cached = null;
  bindingOverride = null;
}

/** @returns {Promise<object[]>} empty when serialport is unavailable */
async function listPorts() {
  try {
    const binding = getBinding();
    return binding ? await binding.list() : [];
  } catch {
    return [];
  }
}

function call(port, method, ...args) {
  return new Promise((resolve, reject) => {
    port[method](...args, (err) => (err ? reject(err) : resolve()));
  });
}

/**
 * Open a serial port and set DTR+RTS in one call.
 * lines 'asserted' (native USB CDC: CircuitPython needs DTR to see a terminal) or
 * 'released' (bridges and ESP32 USB-Serial/JTAG: the lines reset the chip; hupcl off
 * so closing does not toggle them).
 * @returns {Promise<{write: Function, onData: Function, onClose: Function, close: Function, path: string}>}
 */
async function openSerial(path, { baudRate = 115200, lines = 'asserted' } = {}) {
  const on = lines !== 'released';
  const { mod, error } = loadSerialport();
  const binding = getBinding();
  if (!binding) throw error || new Error('serialport is unavailable');
  const SerialPortStream = mod ? mod.SerialPortStream : require('@serialport/stream').SerialPortStream;

  const port = new SerialPortStream({ binding, path, baudRate, autoOpen: false, hupcl: on });
  try {
    await call(port, 'open');
    await new Promise((resolve, reject) => {
      port.set({ dtr: on, rts: on }, (err) => (err ? reject(err) : resolve()));
    });
  } catch (err) {
    if (port.isOpen) port.close(() => {});
    err.kind = classifyOpenError(err, process.platform);
    throw err;
  }

  // 'close' and 'error' (failed write, failed close after unplug) both end the transport;
  // listeners hear about it exactly once.
  let ended = false;
  let endErr;
  const closeCbs = [];
  const end = (err) => {
    if (ended) return;
    ended = true;
    endErr = err || undefined;
    if (port.isOpen) port.close(() => {});
    for (const cb of closeCbs.splice(0)) cb(endErr);
  };
  port.on('close', end);
  port.on('error', end);

  return {
    path,
    write: (data) => call(port, 'write', data),
    onData: (cb) => port.on('data', cb),
    onClose: (cb) => {
      if (ended) cb(endErr);
      else closeCbs.push(cb);
    },
    close: () => (port.isOpen ? call(port, 'close') : Promise.resolve()),
  };
}

module.exports = { loadSerialport, listPorts, openSerial, _setBindingForTests, _resetForTests };
