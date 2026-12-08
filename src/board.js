'use strict';

const { EventEmitter } = require('node:events');
const { openSerial, listPorts } = require('./transport/serial');
const { rankPorts, releasesLines } = require('./detect');

const REPORT_AFTER = 5; // consecutive failed polls (≈5 s) before an open error is reported

/**
 * Sole owner of the serial transport. Reconnects automatically when the
 * board disappears (reset, unplug) and comes back.
 *
 * Events: 'data'(Buffer), 'state'(state, detail?), 'error'(err with .kind)
 */
class BoardConnection extends EventEmitter {
  constructor({ open = openSerial, list = listPorts, rank = rankPorts, pollMs = 1000 } = {}) {
    super();
    this._open = open;
    this._list = list;
    this._rank = rank;
    this._pollMs = pollMs;
    this._state = 'disconnected';
    this._port = null;
    this._transport = null;
    this._timer = null;
    this._gen = 0; // bumped on every connect/disconnect; stale callbacks compare against it
    this._failCount = 0; // consecutive polls on which the listed port failed to open
    this._reported = false; // an open error was already emitted for this waiting spell
  }

  get state() { return this._state; }
  get port() { return this._port; }

  _setState(state, detail) {
    this._state = state;
    this.emit('state', state, detail);
  }

  _clearTimer() {
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
  }

  async _closeTransport() {
    const t = this._transport;
    this._transport = null;
    if (t) {
      try { await t.close(); } catch { /* already gone */ }
    }
  }

  async _attach(port, gen) {
    let transport;
    try {
      transport = await this._open(port.path, {
        baudRate: 115200,
        lines: releasesLines(port) ? 'released' : 'asserted',
      });
    } catch (err) {
      if (err && !err.kind) err.kind = 'other';
      throw err;
    }
    if (gen !== this._gen) {
      // superseded while opening
      try { await transport.close(); } catch { /* ignore */ }
      return false;
    }
    this._transport = transport;
    this._port = port;
    transport.onData((buf) => {
      if (this._transport === transport) this.emit('data', buf);
    });
    transport.onClose(() => {
      if (this._transport === transport) this._onLost(gen);
    });
    return true;
  }

  async connect(port) {
    const gen = ++this._gen;
    this._clearTimer();
    await this._closeTransport();
    if (gen !== this._gen) return;
    this._port = port;
    this._failCount = 0;
    this._reported = false;
    this._setState('connecting');
    try {
      const ok = await this._attach(port, gen);
      if (!ok) return;
    } catch (err) {
      if (gen !== this._gen) throw err;
      if (err.kind === 'busy') {
        // Another program holds the port: keep the port and poll until it frees up.
        this._reported = true;
        this._setState('waiting', 'busy');
        this._schedule(gen);
        this._emitError(err, port);
        return;
      }
      this._port = null;
      this._setState('disconnected');
      throw err;
    }
    this._setState('connected');
  }

  async write(data) {
    const t = this._transport;
    if (!t || this._state !== 'connected') return;
    await t.write(data);
  }

  async disconnect() {
    this._gen++;
    this._clearTimer();
    await this._closeTransport();
    this._port = null;
    if (this._state !== 'disconnected') this._setState('disconnected');
  }

  _emitError(err, port) {
    if (!err.port) err.port = port;
    if (this.listenerCount('error') > 0) this.emit('error', err);
  }

  _onLost(gen) {
    if (gen !== this._gen) return;
    this._transport = null;
    this._failCount = 0;
    this._reported = false;
    this._setState('waiting');
    this._schedule(gen);
  }

  _schedule(gen) {
    this._clearTimer();
    this._timer = setTimeout(() => this._poll(gen), this._pollMs);
  }

  _matches(p) {
    const orig = this._port;
    if (!orig) return false;
    return orig.serialNumber ? p.serialNumber === orig.serialNumber : p.path === orig.path;
  }

  async _poll(gen) {
    this._timer = null;
    if (gen !== this._gen) return;
    let found = null;
    try {
      const listed = await this._list();
      // a port picked by hand may have an unknown VID: then it is only in the raw list
      found = this._rank(listed).find((p) => this._matches(p)) || listed.find((p) => this._matches(p)) || null;
    } catch { /* treat as nothing listed */ }
    if (gen !== this._gen) return;

    if (!found) {
      // port gone: the next appearance starts a new failure streak
      this._failCount = 0;
      this._reported = false;
    } else {
      // Retry every poll; report only a failure that lasts REPORT_AFTER polls, and only once.
      try {
        const ok = await this._attach(found, gen);
        if (!ok) return;
        this._failCount = 0;
        this._reported = false;
        this._setState('connected');
        return;
      } catch (err) {
        if (gen !== this._gen) return;
        this._failCount++;
        this._schedule(gen);
        if (!this._reported && this._failCount >= REPORT_AFTER) {
          this._reported = true;
          this._emitError(err, found);
        }
        return;
      }
    }
    this._schedule(gen);
  }
}

module.exports = { BoardConnection };
