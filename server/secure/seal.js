// server/secure/seal.js — the server end of SP-Seal (shared/secure/spSeal.js).
//
// The heavy parts — the Ristretto255 three-pass in WebAssembly and the AES-256-GCM primitives — are loaded once, when
// the server starts, so a connection never waits for a module fetch. If that load fails (a stripped install, an old
// Node without WebAssembly, a corrupt .wasm) the server simply does not advertise `welcome.seal` and stays on the
// plain protocol; TLS is unaffected.
//
// A channel is per socket. `bindSeal`/`sealFor` keep a side table for the send helpers in net.js: once a socket is
// active, every string passed to sendRaw() is encrypted by the channel instead of being sent as a text frame. The
// channel's own frames bypass sendRaw (it calls ws.send directly), so there is no recursion.

import { SealChannel, loadSealCrypto } from '../../shared/secure/spSeal.js';

const noopLog = { info() {}, warn() {}, error() {}, debug() {} };

/** @type {null | { sp: any, crypto: any, error: Error | null }} */
let support = null;
let enabled = false;
const channels = new WeakMap();
const live = new Set();
const totals = { handshakes: 0, active: 0, failed: 0, framesIn: 0, framesOut: 0, bytesIn: 0, bytesOut: 0 };

/** Would SP_SEAL enable the layer? `SP_SEAL=0/off/false/no` (or startServer({ seal: false })) disables it. */
export function sealEnabledFrom(opts = {}, env = process.env) {
  if (opts.seal === false) return false;
  if (opts.seal === true || opts.seal === 'on') return true;
  const v = String(env.SP_SEAL ?? '').trim().toLowerCase();
  if (['0', 'off', 'false', 'no'].includes(v)) return false;
  return true;
}

/**
 * Load the WASM core and the crypto primitives once.
 * @param {{ enabled?: boolean, log?: object }} [opts]
 * @returns {Promise<boolean>} whether the layer is on
 */
export async function enableSeal({ enabled: want = true, log = noopLog } = {}) {
  enabled = false;
  support = null;
  if (!want) return false;
  try {
    const [{ loadSpCore }, crypto] = await Promise.all([import('../../shared/secure/spCore.js'), loadSealCrypto()]);
    const sp = await loadSpCore();
    if (!sp.selfTest()) throw new Error('SP core self-test failed');
    support = { sp, crypto, error: null };
    enabled = true;
    log.info(`[seal] SP-Seal on (SpherePassCrypto v${sp.version || sp.abiVersion}, ${crypto.kind === 'web' ? 'WebCrypto' : 'node:crypto'} AES-256-GCM)`);
    return true;
  } catch (e) {
    support = { sp: null, crypto: null, error: e };
    enabled = false;
    log.warn(`[seal] SP-Seal off: ${e?.message || e}`);
    return false;
  }
}

/** Is the layer loaded and advertised? */
export function isSealEnabled() { return enabled && !!support?.sp; }

/**
 * Create the channel for a freshly connected socket.
 * @param {{ ws: any, log?: object, onText: (text: string) => void,
 *   sendPlain: (text: string) => void, onError?: (e: Error) => void }} opts
 * @returns {SealChannel | null}
 */
export function createServerChannel({ ws, log = noopLog, onText, sendPlain, onError }) {
  if (!isSealEnabled()) return null;
  const channel = new SealChannel({
    role: 'server',
    sp: support.sp,
    crypto: support.crypto,
    log,
    onText,
    sendPlain,
    onError,
    send: (bytes) => {
      if (ws.readyState !== 1) return;
      try { ws.send(bytes, { compress: false }); } catch { /* closing */ }
    },
  });
  channels.set(ws, channel);
  live.add(channel);
  totals.handshakes += 0; // a handshake only counts once C1 arrives
  return channel;
}

/** The channel bound to a socket, if any. */
export function sealFor(ws) { return channels.get(ws) || null; }

/** Drop the channel of a closing socket and fold its counters into the totals. */
export function releaseSeal(ws, channel = null) {
  const ch = channel || channels.get(ws);
  if (!ch) return;
  channels.delete(ws);
  live.delete(ch);
  totals.framesIn += ch.stats.framesIn;
  totals.framesOut += ch.stats.framesOut;
  totals.bytesIn += ch.stats.bytesIn;
  totals.bytesOut += ch.stats.bytesOut;
  if (ch.stats.activeAt) totals.active++;
  if (ch.stats.failures) totals.failed++;
  ch.close();
}

/** Counters for /healthz: live channels plus the totals of closed ones. Never key material. */
export function sealStats() {
  let active = 0;
  let handshaking = 0;
  for (const ch of live) {
    if (ch.active) active++;
    else if (!ch.failed) handshaking++;
  }
  return {
    ...totals,
    enabled: isSealEnabled(),
    version: 1,
    errors: support?.error ? String(support.error.message || support.error) : null,
    active,
    handshaking,
    // Live counters are reported on top of the closed-socket totals.
    framesIn: totals.framesIn + [...live].reduce((n, c) => n + c.stats.framesIn, 0),
    framesOut: totals.framesOut + [...live].reduce((n, c) => n + c.stats.framesOut, 0),
    bytesIn: totals.bytesIn + [...live].reduce((n, c) => n + c.stats.bytesIn, 0),
    bytesOut: totals.bytesOut + [...live].reduce((n, c) => n + c.stats.bytesOut, 0),
  };
}

/** Test hook: forget all loaded state (node --test runs many servers in one process). */
export function resetSealForTests() {
  support = null;
  enabled = false;
  live.clear();
  totals.handshakes = totals.active = totals.failed = totals.framesIn = totals.framesOut = totals.bytesIn = totals.bytesOut = 0;
}
