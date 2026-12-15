// shared/secure/spSeal.js — SP-Seal: an end-to-end authenticated envelope for the game WebSocket.
//
// Why another layer under TLS? TLS ends at the first TLS terminator. A cloudflared tunnel, an nginx/Caddy reverse
// proxy, a hosting load balancer or a compromised edge sees the game's JSON in clear text — including the reconnect
// token, room state and private match data. SP-Seal moves the trust boundary back to the game server: the browser and
// `server/net.js` agree on a per-connection key and every frame after the handshake is AES-256-GCM ciphertext, while
// the WebSocket itself stays a normal `wss://` connection.
//
// The key agreement is SpherePassCrypto v2 (Ristretto255 three-pass, ~50 µs per step on the native library) compiled to
// WebAssembly so the browser runs exactly the same code as the server (native/wasm/, shared/secure/spCore.js). The
// handshake rides on the existing `hello`/`welcome` exchange: the server advertises `welcome.seal`, the client answers
// with C1, the server with C2, the client with C3, and from then on both sides speak sealed frames. No extra round
// trip on a fresh page load beyond the one the handshake needs, and a server or client without the capability keeps
// the plain protocol (text frames), which is why old clients and `SP_SEAL=0` keep working.
//
// Wire format (binary WebSocket messages; the first byte is what tells them apart from JSON text frames):
//   handshake  [0x53][0x01][phase 1|2|3][32-byte SpherePass block]
//   data       [0x53][0x02][flags][seq: u64 BE][ciphertext || tag(16)]
//     flags bit 0: the plaintext was deflate-raw compressed before encryption.
//     nonce 12 B = 4-byte per-direction salt || seq (u64 BE); AAD = the 11-byte header.
//     c2s and s2c derive separate keys, so a reflected frame cannot decrypt.
//
// The negotiation is deliberately silent on failure: if the WASM module cannot load (CSP, ancient browser, a broken
// download) the client simply never sends C1 and stays on the TLS-protected plain protocol. The server never closes a
// socket over a failed handshake.

export const SEAL_MAGIC = 0x53;
export const SEAL_VERSION = 1;
export const SEAL_TYPE = Object.freeze({ HANDSHAKE: 1, DATA: 2 });
export const SEAL_FLAG = Object.freeze({ DEFLATE: 1 });
export const SEAL_PHASE = Object.freeze({ C1: 1, C2: 2, C3: 3 });
/** Largest plaintext a sealed frame may carry (the server's plaintext frame budget). */
export const SEAL_MAX_PLAINTEXT = 128 * 1024;
/** Compress only from this size up: small replies gain nothing and cost a deflate call. */
export const SEAL_COMPRESS_MIN = 512;
const HEADER_BYTES = 11;
const TAG_BYTES = 16;

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const noopLog = { info() {}, warn() {}, error() {}, debug() {} };

/** Bytes of a WebSocket payload (ArrayBuffer, TypedArray, Buffer), or null. */
export function frameBytes(data) {
  if (data instanceof Uint8Array) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return null;
}

const isNodeRuntime = () => typeof process !== 'undefined' && !!process.versions?.node;

function writeU64(bytes, offset, value) {
  let v = BigInt(value);
  for (let i = 7; i >= 0; i--) { bytes[offset + i] = Number(v & 0xffn); v >>= 8n; }
}

function readU64(bytes, offset) {
  let v = 0n;
  for (let i = 0; i < 8; i++) v = (v << 8n) | BigInt(bytes[offset + i]);
  return v;
}

function concatBytes(...chunks) {
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

// ---------------------------------------------------------------------------------------------------
// Runtime primitives: WebCrypto in the browser, node:crypto / node:zlib on the server.
// ---------------------------------------------------------------------------------------------------

let cryptoPromise = null;

/** Load the AEAD/HKDF/hash/deflate primitives for the current runtime (cached per process/page). */
export function loadSealCrypto() {
  cryptoPromise ||= (isNodeRuntime() ? loadNodeCrypto() : loadWebCrypto());
  return cryptoPromise;
}

async function loadNodeCrypto() {
  const nodeCrypto = await import('node:crypto');
  const zlib = await import('node:zlib');
  const deflate = (bytes, raw) => new Promise((resolve, reject) => {
    const fn = raw ? zlib.deflateRaw : zlib.deflate;
    fn(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), (err, out) => (err ? reject(err) : resolve(new Uint8Array(out))));
  });
  const inflate = (bytes, raw) => new Promise((resolve, reject) => {
    const fn = raw ? zlib.inflateRaw : zlib.inflate;
    fn(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), (err, out) => (err ? reject(err) : resolve(new Uint8Array(out))));
  });
  return {
    kind: 'node',
    random(n) { return new Uint8Array(nodeCrypto.randomBytes(n)); },
    async sha256(bytes) { return new Uint8Array(nodeCrypto.createHash('sha256').update(bytes).digest()); },
    async hkdf(key, salt, info, length) {
      return new Uint8Array(nodeCrypto.hkdfSync('sha256', key, salt, encoder.encode(info), length));
    },
    async encrypt(key, nonce, aad, data) {
      const cipher = nodeCrypto.createCipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG_BYTES });
      cipher.setAAD(aad);
      const head = cipher.update(data);
      const tail = cipher.final();
      return concatBytes(new Uint8Array(head), new Uint8Array(tail), new Uint8Array(cipher.getAuthTag()));
    },
    async decrypt(key, nonce, aad, data) {
      if (data.length < TAG_BYTES) throw new Error('seal: ciphertext too short');
      const ciphertext = data.subarray(0, data.length - TAG_BYTES);
      const tag = data.subarray(data.length - TAG_BYTES);
      const decipher = nodeCrypto.createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG_BYTES });
      decipher.setAAD(aad);
      decipher.setAuthTag(tag);
      return concatBytes(new Uint8Array(decipher.update(ciphertext)), new Uint8Array(decipher.final()));
    },
    async deflate(bytes) { return deflate(bytes, true); },
    async inflate(bytes, fallback) { try { return await inflate(bytes, true); } catch (e) { if (!fallback) throw e; return inflate(bytes, false); } },
  };
}

async function loadWebCrypto() {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('seal: WebCrypto is unavailable (a secure context is required)');
  const keyCache = new WeakMap();
  const importKey = async (raw, usage) => {
    let map = keyCache.get(raw);
    if (!map) { map = new Map(); keyCache.set(raw, map); }
    if (!map.has(usage)) map.set(usage, subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, [usage]));
    return map.get(usage);
  };
  const canRawDeflate = (() => {
    try { return typeof CompressionStream === 'function' && typeof DecompressionStream === 'function'; } catch { return false; }
  })();
  const stream = async (bytes, Ctor) => {
    const piped = new Blob([bytes]).stream().pipeThrough(new Ctor('deflate-raw'));
    return new Uint8Array(await new Response(piped).arrayBuffer());
  };
  return {
    kind: 'web',
    random(n) { const b = new Uint8Array(n); globalThis.crypto.getRandomValues(b); return b; },
    async sha256(bytes) { return new Uint8Array(await subtle.digest('SHA-256', bytes)); },
    async hkdf(key, salt, info, length) {
      const base = await subtle.importKey('raw', key, 'HKDF', false, ['deriveBits']);
      return new Uint8Array(await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info: encoder.encode(info) }, base, length * 8));
    },
    async encrypt(key, nonce, aad, data) {
      const k = await importKey(key, 'encrypt');
      const out = await subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: aad, tagLength: TAG_BYTES * 8 }, k, data);
      return new Uint8Array(out);
    },
    async decrypt(key, nonce, aad, data) {
      const k = await importKey(key, 'decrypt');
      const out = await subtle.decrypt({ name: 'AES-GCM', iv: nonce, additionalData: aad, tagLength: TAG_BYTES * 8 }, k, data);
      return new Uint8Array(out);
    },
    async deflate(bytes) { return canRawDeflate ? stream(bytes, CompressionStream) : bytes; },
    async inflate(bytes) { return canRawDeflate ? stream(bytes, DecompressionStream) : bytes; },
    canCompress: canRawDeflate,
  };
}

// ---------------------------------------------------------------------------------------------------
// Channel
// ---------------------------------------------------------------------------------------------------

/**
 * One end of a sealed connection.
 *
 * Events/callbacks:
 *   onText(text)   a decrypted, decompressed JSON frame
 *   onError(error) the channel failed (the caller decides whether to drop the socket); optional
 *   send(bytes)    raw binary send (never routed back through the channel)
 *   sendPlain(text) plaintext send, used to flush the queue when sealing fails
 */
export class SealChannel {
  /**
   * @param {{ role: 'client' | 'server', send: (bytes: Uint8Array) => void,
   *   sendPlain?: (text: string) => void, onText: (text: string) => void, onError?: (e: Error) => void,
   *   log?: object, sp: any, crypto: any, compress?: boolean, maxPlaintext?: number }} opts
   */
  constructor({ role, send, sendPlain, onText, onError, log = noopLog, sp, crypto, compress = true, maxPlaintext = SEAL_MAX_PLAINTEXT }) {
    if (role !== 'client' && role !== 'server') throw new Error('seal: role must be client or server');
    if (typeof send !== 'function' || typeof onText !== 'function') throw new Error('seal: send and onText are required');
    if (!sp || !crypto) throw new Error('seal: sp and crypto are required');
    this.role = role;
    this.sp = sp;
    this.crypto = crypto;
    this.send = send;
    this.sendPlain = sendPlain || (() => {});
    this.onText = onText;
    this.onError = onError || null;
    this.log = log;
    this.compress = compress !== false && crypto.canCompress !== false;
    this.maxPlaintext = maxPlaintext;

    this.state = 'idle'; // idle → c1 → c2 → active | failed
    this.active = false;
    this.failed = false;
    this.closed = false;
    this.queue = [];
    this.chain = Promise.resolve();
    this.handshakeChain = Promise.resolve();
    this.activation = null;

    this.keypair = null;
    this.sessionKey = null;
    this.c1 = null;
    this.c2 = null;
    this.c3 = null;
    this.sendKey = null;
    this.sendIv = null;
    this.recvKey = null;
    this.recvIv = null;
    this.sendSeq = 0;
    this.recvSeq = 0;
    this.stats = { framesIn: 0, framesOut: 0, bytesIn: 0, bytesOut: 0, startedAt: 0, activeAt: 0, failures: 0 };
  }

  /** Client only: generate an ephemeral keypair and send C1. Resolves once C1 is on the wire. */
  start() {
    if (this.role !== 'client') throw new Error('seal: only the client starts the handshake');
    if (this.state !== 'idle') return;
    this.stats.startedAt = Date.now();
    const seed = this.crypto.random(32);
    this.keypair = this.sp.newKeypair(seed);
    const { c1, key } = this.keypair.init(this.crypto.random(32));
    this.c1 = c1;
    this.sessionKey = key;
    this.state = 'await-c2';
    this.#sendHandshake(SEAL_PHASE.C1, c1);
  }

  /**
   * Take one inbound WebSocket frame. Returns true when it was a SP-Seal frame (and is being handled), false when the
   * caller should process it as an ordinary text frame.
   */
  accept(data) {
    const bytes = frameBytes(data);
    if (!bytes || bytes.length < 3 || bytes[0] !== SEAL_MAGIC) return false;
    const type = bytes[1];
    if (type === SEAL_TYPE.HANDSHAKE) {
      this.handshakeChain = this.handshakeChain.then(() => this.#onHandshake(bytes)).catch((e) => this.fail(e));
      return true;
    }
    if (type === SEAL_TYPE.DATA) {
      this.chain = this.chain.then(() => this.#onData(bytes)).catch((e) => this.fail(e));
      return true;
    }
    return false;
  }

  /**
   * Encrypt and send one JSON text frame. While the handshake is in flight the frame is queued (order preserved) and
   * sent once the channel is active; on failure the queue is flushed as plaintext.
   * @param {string} text
   */
  sendText(text) {
    if (this.closed) return false;
    if (this.failed) { try { this.sendPlain(text); } catch { /* closed */ } return false; }
    if (!this.active) { this.queue.push(text); return true; }
    this.chain = this.chain.then(async () => {
      const frame = await this.#encode(text);
      if (this.closed) return;
      this.send(frame);
      this.stats.framesOut++;
      this.stats.bytesOut += frame.length;
    }).catch((e) => this.fail(e));
    return true;
  }

  /** Frames queued before activation (diagnostics/tests). */
  get queued() { return this.queue.length; }

  close() {
    this.closed = true;
    this.queue.length = 0;
    try { this.keypair?.free?.(); } catch { /* ignore */ }
    this.keypair = null;
  }

  /** Give up on sealing: flush queued frames as plaintext and let the connection continue. */
  fail(error) {
    if (this.failed || this.closed) return;
    this.failed = true;
    this.active = false;
    this.stats.failures++;
    this.log.warn?.(`[seal] ${this.role} handshake failed: ${error?.message || error}`);
    try { this.onError?.(error instanceof Error ? error : new Error(String(error))); } catch { /* ignore */ }
    const queue = this.queue.splice(0);
    for (const text of queue) { try { this.sendPlain(text); } catch { break; } }
  }

  // ---- internals ---------------------------------------------------------------------------------

  #sendHandshake(phase, block) {
    const frame = new Uint8Array(4 + block.length);
    frame[0] = SEAL_MAGIC;
    frame[1] = SEAL_TYPE.HANDSHAKE;
    frame[2] = phase;
    frame.set(block, 3);
    this.send(frame);
  }

  #onHandshake(bytes) {
    if (this.closed) return;
    const phase = bytes[2];
    const block = bytes.subarray(3, 35);
    if (block.length !== 32) throw new Error('seal: short handshake block');
    if (this.role === 'server') {
      if (phase === SEAL_PHASE.C1 && this.state === 'idle') {
        this.stats.startedAt = Date.now();
        this.keypair = this.sp.newKeypair(this.crypto.random(32));
        this.c1 = new Uint8Array(block);
        this.c2 = this.keypair.respond(this.c1);
        this.state = 'await-c3';
        this.#sendHandshake(SEAL_PHASE.C2, this.c2);
        return;
      }
      if (phase === SEAL_PHASE.C3 && this.state === 'await-c3') {
        this.c3 = new Uint8Array(block);
        this.sessionKey = this.keypair.finish(this.c3);
        this.#activate(this.sp.transcriptMac(this.sessionKey, this.c1, this.c2, this.c3));
        return;
      }
      throw new Error(`seal: unexpected handshake phase ${phase} in state ${this.state}`);
    }
    // client
    if (phase === SEAL_PHASE.C2 && this.state === 'await-c2') {
      this.c2 = new Uint8Array(block);
      this.c3 = this.keypair.peel(this.c2);
      this.#sendHandshake(SEAL_PHASE.C3, this.c3);
      this.#activate(this.sp.transcriptMac(this.sessionKey, this.c1, this.c2, this.c3));
      return;
    }
    throw new Error(`seal: unexpected handshake phase ${phase} in state ${this.state}`);
  }

  /** Derive both directions from the SP session key and the transcript, then flush the queue. */
  #activate(transcriptMac) {
    if (this.activation || this.active || this.closed) return;
    const transcript = concatBytes(this.c1, this.c2, this.c3);
    this.activation = this.crypto.sha256(transcript).then(async (digest) => {
      // SP's transcript MAC commits to C1||C2||C3; mixing it into the HKDF input binds the AES keys to that exact
      // exchange, so a spliced handshake derives a different key on the two ends and the first frame fails closed.
      const base = concatBytes(this.sessionKey, transcriptMac);
      const c2s = await this.crypto.hkdf(base, digest, 'stronghold/sp-seal/v1/c2s', 44);
      const s2c = await this.crypto.hkdf(base, digest, 'stronghold/sp-seal/v1/s2c', 44);
      const sendSide = this.role === 'client' ? c2s : s2c;
      const recvSide = this.role === 'client' ? s2c : c2s;
      this.sendKey = sendSide.subarray(0, 32);
      this.sendIv = sendSide.subarray(32, 44);
      this.recvKey = recvSide.subarray(0, 32);
      this.recvIv = recvSide.subarray(32, 44);
      this.active = true;
      this.state = 'active';
      this.stats.activeAt = Date.now();
      this.log.debug?.(`[seal] ${this.role} active after ${this.stats.activeAt - this.stats.startedAt} ms`);
      const queued = this.queue.splice(0);
      for (const text of queued) this.sendText(text);
    }).catch((e) => this.fail(e));
    return this.activation;
  }

  async #encode(text) {
    const plain = encoder.encode(text);
    if (plain.length > this.maxPlaintext) throw new Error(`seal: frame too large (${plain.length} bytes)`);
    let payload = plain;
    let flags = 0;
    if (this.compress && plain.length >= SEAL_COMPRESS_MIN) {
      const packed = await this.crypto.deflate(plain);
      if (packed.length + 8 < plain.length) { payload = packed; flags |= SEAL_FLAG.DEFLATE; }
    }
    const seq = this.sendSeq++;
    const header = new Uint8Array(HEADER_BYTES);
    header[0] = SEAL_MAGIC;
    header[1] = SEAL_TYPE.DATA;
    header[2] = flags;
    writeU64(header, 3, seq);
    const nonce = new Uint8Array(12);
    nonce.set(this.sendIv.subarray(0, 4), 0);
    writeU64(nonce, 4, seq);
    const body = await this.crypto.encrypt(this.sendKey, nonce, header, payload);
    const out = new Uint8Array(HEADER_BYTES + body.length);
    out.set(header, 0);
    out.set(body, HEADER_BYTES);
    return out;
  }

  async #onData(frame) {
    if (this.closed) return;
    if (this.activation) await this.activation;
    if (!this.active) throw new Error('seal: data frame before the handshake completed');
    if (frame.length < HEADER_BYTES + TAG_BYTES) throw new Error('seal: short data frame');
    const flags = frame[2];
    const seq = readU64(frame, 3);
    if (seq !== BigInt(this.recvSeq)) throw new Error(`seal: out-of-order frame (got ${seq}, want ${this.recvSeq})`);
    const header = frame.subarray(0, HEADER_BYTES);
    const body = frame.subarray(HEADER_BYTES);
    const nonce = new Uint8Array(12);
    nonce.set(this.recvIv.subarray(0, 4), 0);
    writeU64(nonce, 4, seq);
    let plain = await this.crypto.decrypt(this.recvKey, nonce, header, body);
    if (flags & SEAL_FLAG.DEFLATE) plain = await this.crypto.inflate(plain, true);
    if (plain.length > this.maxPlaintext) throw new Error('seal: inflated frame too large');
    this.recvSeq++;
    this.stats.framesIn++;
    this.stats.bytesIn += frame.length;
    this.onText(decoder.decode(plain));
  }

}

/**
 * Build a channel with the runtime primitives and the WASM SP core loaded.
 * @param {ConstructorParameters<typeof SealChannel>[0]} opts
 */
export async function createSealChannel(opts) {
  const [{ loadSpCore }, crypto] = await Promise.all([import('./spCore.js'), loadSealCrypto()]);
  const sp = await loadSpCore();
  return new SealChannel({ ...opts, sp, crypto });
}
