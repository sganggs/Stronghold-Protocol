// Pure Node.js wire-compatible implementation of the WFP v0.7.0 encrypted multiplexed tunnel.
// Matches native/sp-shield/vendor/wfp-minimal (ABI 0x00010000) byte-for-byte so pure Node.js
// endpoints and native sp-shield binaries interoperate seamlessly with zero compilation.

import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

export const WFP_VERSION_STR = '0.7.0-node';
export const WFP_ABI_VERSION = 0x0001_0000;

export const K_VERSION = 0x0001;
export const K_SUITE = 0x05;
export const K_MIN_CELL = 64;
export const K_MAX_CELL = 16384;
export const K_MAX_STREAMS = 1024;
export const K_TIMESTAMP_TOLERANCE_SEC = 300;
export const K_REPLAY_WINDOW_MS = (K_TIMESTAMP_TOLERANCE_SEC * 2 + 60) * 1000;
const S2C_DOMAIN_BIT = 0x8000000000000000n;

export const PADDING = Object.freeze({
  off: 0,
  bulk: 1,
  balanced: 2,
  interactive: 3,
});

const PADDING_K = [0.0, 0.08, 0.25, 0.80];

export const METHOD = Object.freeze({ CONNECT: 0, UDP_ASSOCIATE: 1, PING: 2, RESUME: 3 });
export const FLAGS = Object.freeze({
  PROXY: 1 << 0,
  KEEPALIVE: 1 << 1,
  PAD: 1 << 2,
  END: 1 << 3,
  CONTROL: 1 << 4,
  REKEY: 1 << 5,
});
export const OP = Object.freeze({
  OPEN: 0x01,
  OPEN_OK: 0x02,
  OPEN_ERR: 0x03,
  DATA: 0x04,
  FIN: 0x05,
  RST: 0x06,
  WINDOW: 0x07,
  PING: 0x08,
  PONG: 0x09,
  REKEY: 0x0a,
  CLOSE: 0x0b,
  EXTEND: 0x0c,
  EXTENDED: 0x0d,
});
export const STATUS = Object.freeze({
  OK: 0,
  AUTH_FAIL: 1,
  QUOTA: 2,
  UNREACHABLE: 3,
  UNSUPPORTED_VERSION: 4,
});

const TLV_REQ = Object.freeze({
  VERSION: 0x01,
  METHOD: 0x02,
  CLIENT_CODE: 0x03,
  ADDR_BLOCK: 0x04,
  TARGET: 0x05,
  TIMESTAMP: 0x06,
  NONCE: 0x07,
  CAPS: 0x08,
  PADDING: 0x09,
  RESUME_LC: 0x0b,
});

const TLV_REP = Object.freeze({
  STATUS: 0x81,
  SERVER_CODE: 0x82,
  ADDR_BLOCK: 0x83,
  LC: 0x84,
  KM: 0x85,
  PARAMS: 0x86,
  EPOCH_TAG: 0x87,
  PADDING: 0x88,
});

// ---------------------------------------------------------------------------
// RFC 7693 BLAKE2s-256 (supports optional 0..32-byte key; OpenSSL omits keyed BLAKE2s)
// ---------------------------------------------------------------------------

const BLAKE2S_IV = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]);

const BLAKE2S_SIGMA = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
  [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4],
  [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
  [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13],
  [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
  [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11],
  [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
  [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5],
  [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0],
];

function rotr32(x, n) {
  return (x >>> n) | (x << (32 - n));
}

/**
 * RFC 7693 BLAKE2s-256 with optional 0..32-byte key.
 * @param {Uint8Array} data
 * @param {Uint8Array | null} [key]
 * @returns {Buffer}
 */
export function blake2s256(data, key = null) {
  const keyLen = key ? key.length : 0;
  if (keyLen > 32) throw new RangeError('BLAKE2s key length must be <= 32');
  const h = new Uint32Array(BLAKE2S_IV);
  h[0] ^= 0x01010020 | (keyLen << 8);

  const block = new Uint8Array(64);
  let blockLen = 0;
  let tLow = 0;
  let tHigh = 0;
  const v = new Uint32Array(16);
  const m = new Uint32Array(16);

  function addCounter(n) {
    const next = (tLow + n) >>> 0;
    if (next < tLow) tHigh = (tHigh + 1) >>> 0;
    tLow = next;
  }

  function compress(last) {
    for (let i = 0; i < 16; i++) {
      const o = i * 4;
      m[i] = (block[o] | (block[o + 1] << 8) | (block[o + 2] << 16) | (block[o + 3] << 24)) >>> 0;
    }
    for (let i = 0; i < 8; i++) {
      v[i] = h[i];
      v[i + 8] = BLAKE2S_IV[i];
    }
    v[12] ^= tLow;
    v[13] ^= tHigh;
    if (last) v[14] = (~v[14]) >>> 0;

    function g(a, b, c, d, x, y) {
      v[a] = (v[a] + v[b] + x) >>> 0;
      v[d] = rotr32(v[d] ^ v[a], 16) >>> 0;
      v[c] = (v[c] + v[d]) >>> 0;
      v[b] = rotr32(v[b] ^ v[c], 12) >>> 0;
      v[a] = (v[a] + v[b] + y) >>> 0;
      v[d] = rotr32(v[d] ^ v[a], 8) >>> 0;
      v[c] = (v[c] + v[d]) >>> 0;
      v[b] = rotr32(v[b] ^ v[c], 7) >>> 0;
    }

    for (let r = 0; r < 10; r++) {
      const s = BLAKE2S_SIGMA[r];
      g(0, 4, 8, 12, m[s[0]], m[s[1]]);
      g(1, 5, 9, 13, m[s[2]], m[s[3]]);
      g(2, 6, 10, 14, m[s[4]], m[s[5]]);
      g(3, 7, 11, 15, m[s[6]], m[s[7]]);
      g(0, 5, 10, 15, m[s[8]], m[s[9]]);
      g(1, 6, 11, 12, m[s[10]], m[s[11]]);
      g(2, 7, 8, 13, m[s[12]], m[s[13]]);
      g(3, 4, 9, 14, m[s[14]], m[s[15]]);
    }
    for (let i = 0; i < 8; i++) {
      h[i] = (h[i] ^ v[i] ^ v[i + 8]) >>> 0;
    }
  }

  function update(chunk) {
    let off = 0;
    while (off < chunk.length) {
      if (blockLen === 64) {
        addCounter(64);
        compress(false);
        blockLen = 0;
      }
      const take = Math.min(64 - blockLen, chunk.length - off);
      block.set(chunk.subarray(off, off + take), blockLen);
      blockLen += take;
      off += take;
    }
  }

  if (keyLen > 0) {
    const kblock = new Uint8Array(64);
    kblock.set(key);
    update(kblock);
  }
  if (data && data.length > 0) update(data);

  addCounter(blockLen);
  if (blockLen < 64) block.fill(0, blockLen);
  compress(true);

  const out = Buffer.allocUnsafe(32);
  for (let i = 0; i < 8; i++) out.writeUInt32LE(h[i], i * 4);
  return out;
}

// ---------------------------------------------------------------------------
// Crypto & KDF helpers
// ---------------------------------------------------------------------------

function hmacSha256(key, data) {
  return crypto.createHmac('sha256', key).update(data).digest();
}

function hkdfExtract(salt, ikm) {
  const effectiveSalt = salt && salt.length > 0 ? salt : Buffer.alloc(32);
  return hmacSha256(effectiveSalt, ikm);
}

function hkdfExpand(prk, info, outLen) {
  const n = Math.ceil(outLen / 32);
  const out = Buffer.allocUnsafe(outLen);
  let prev = Buffer.alloc(0);
  let off = 0;
  for (let i = 1; i <= n; i++) {
    const input = Buffer.concat([prev, info, Buffer.from([i])]);
    prev = hmacSha256(prk, input);
    const take = Math.min(32, outLen - off);
    prev.copy(out, off, 0, take);
    off += take;
  }
  return out;
}

function aes256EcbBlock(key, block16) {
  const cipher = crypto.createCipheriv('aes-256-ecb', key, null);
  cipher.setAutoPadding(false);
  return Buffer.concat([cipher.update(block16), cipher.final()]);
}

function aes256CtrXor(key, nonce12, data) {
  if (data.length === 0) return Buffer.alloc(0);
  const iv = Buffer.alloc(16);
  nonce12.copy(iv, 0, 0, 12);
  const cipher = crypto.createCipheriv('aes-256-ctr', key, iv);
  return Buffer.concat([cipher.update(data), cipher.final()]);
}

function aes256GcmSeal(key, nonce12, aad, plaintext) {
  const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce12);
  if (aad && aad.length > 0) cipher.setAAD(aad);
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return { ct, tag };
}

function aes256GcmOpen(key, nonce12, aad, ciphertext, tag) {
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, nonce12);
    if (aad && aad.length > 0) decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    return null;
  }
}

export function parsePaddingProfile(s) {
  const v = String(s || 'balanced').trim().toLowerCase();
  if (v in PADDING) return PADDING[v];
  throw new RangeError(`--padding invalid: ${s}`);
}

export function parseHostPort(addr) {
  if (!addr || typeof addr !== 'string') return null;
  if (addr.startsWith('[')) {
    const end = addr.indexOf(']');
    if (end < 0 || end + 2 > addr.length || addr[end + 1] !== ':') return null;
    const host = addr.slice(1, end);
    const port = Number(addr.slice(end + 2));
    if (!Number.isInteger(port) || port < 0 || port > 65535) return null;
    return { host, port };
  }
  const pos = addr.lastIndexOf(':');
  if (pos < 0) return null;
  const host = addr.slice(0, pos);
  const port = Number(addr.slice(pos + 1));
  if (!host || !Number.isInteger(port) || port < 0 || port > 65535) return null;
  return { host, port };
}

export function formatHostPort(host, port) {
  return host.includes(':') && !host.startsWith('[') ? `[${host}]:${port}` : `${host}:${port}`;
}

// ---------------------------------------------------------------------------
// ServiceKey & DerivArray lifecycle
// ---------------------------------------------------------------------------

/** @param {bigint[]} lanes */
export function derivToBytes(lanes) {
  const out = Buffer.allocUnsafe(32);
  for (let i = 0; i < 4; i++) out.writeBigUInt64LE(BigInt(lanes[i]), i * 8);
  return out;
}

/** @param {Buffer} buf */
export function bytesToDeriv(buf) {
  return [
    buf.readBigUInt64LE(0),
    buf.readBigUInt64LE(8),
    buf.readBigUInt64LE(16),
    buf.readBigUInt64LE(24),
  ];
}

function computeDerivAuthTag(serviceKey, lane0, lane1, clientId) {
  const msg = Buffer.allocUnsafe(15 + 24);
  msg.write('WFP2/deriv-auth', 0, 'ascii');
  msg.writeBigUInt64LE(BigInt(lane0), 15);
  msg.writeBigUInt64LE(BigInt(lane1), 23);
  msg.writeBigUInt64LE(BigInt(clientId), 31);
  return hmacSha256(serviceKey, msg).subarray(0, 16);
}

export function generateServiceKey() {
  return crypto.randomBytes(32);
}

export function issueDerivArray(serviceKey, clientId = 1n) {
  const cid = BigInt(clientId);
  const rand = crypto.randomBytes(16);
  const lane0 = rand.readBigUInt64LE(0);
  const lane1 = rand.readBigUInt64LE(8);
  const auth = computeDerivAuthTag(serviceKey, lane0, lane1, cid);
  const lane2 = auth.readBigUInt64LE(0);
  const lane3 = auth.readBigUInt64LE(8);
  return { clientId: cid, lanes: [lane0, lane1, lane2, lane3] };
}

export function verifyDerivArray(lanes, clientId, serviceKey) {
  if (!Array.isArray(lanes) || lanes.length !== 4) return false;
  const expected = computeDerivAuthTag(serviceKey, lanes[0], lanes[1], BigInt(clientId));
  const actual = Buffer.allocUnsafe(16);
  actual.writeBigUInt64LE(BigInt(lanes[2]), 0);
  actual.writeBigUInt64LE(BigInt(lanes[3]), 8);
  return crypto.timingSafeEqual(actual, expected);
}

function writeRestrictedFile(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, content, { encoding: 'utf8', mode: 0o600 });
  try { fs.chmodSync(tmp, 0o600); } catch { /* Windows ignores POSIX mode */ }
  fs.renameSync(tmp, file);
}

export function saveServerKeyFile(file, serviceKey) {
  const hex = Buffer.from(serviceKey).toString('hex');
  writeRestrictedFile(file, `{\n  "service_key": "${hex}"\n}\n`);
}

export function loadServerKeyFile(file) {
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!data || typeof data.service_key !== 'string' || !/^[0-9a-fA-F]{64}$/.test(data.service_key)) {
    throw new Error(`Invalid service_key in ${file}`);
  }
  return Buffer.from(data.service_key, 'hex');
}

export function saveClientDerivFile(file, deriv) {
  const hexLanes = deriv.lanes.map((v) => BigInt(v).toString(16).padStart(16, '0'));
  const content =
    `{\n  "client_id": ${BigInt(deriv.clientId).toString(10)},\n  "deriv_array": [\n` +
    hexLanes.map((h) => `    "${h}"`).join(',\n') +
    '\n  ]\n}\n';
  writeRestrictedFile(file, content);
}

export function loadClientDerivFile(file) {
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!data || !Array.isArray(data.deriv_array) || data.deriv_array.length !== 4) {
    throw new Error(`Invalid deriv_array in ${file}`);
  }
  const clientId = data.client_id !== undefined ? BigInt(data.client_id) : 1n;
  const lanes = data.deriv_array.map((h) => {
    if (typeof h !== 'string' || !/^[0-9a-fA-F]{16}$/.test(h)) {
      throw new Error(`Invalid deriv lane in ${file}`);
    }
    return BigInt('0x' + h);
  });
  return { clientId, lanes };
}

export function keygenToDir(dir, clientId = 1n) {
  fs.mkdirSync(dir, { recursive: true });
  const serverKeyPath = path.join(dir, 'wfp-server.key');
  const clientDerivPath = path.join(dir, 'wfp-client.deriv');
  const serviceKey = generateServiceKey();
  const deriv = issueDerivArray(serviceKey, clientId);
  if (!verifyDerivArray(deriv.lanes, deriv.clientId, serviceKey)) {
    throw new Error('DerivArray self-verification failed');
  }
  saveServerKeyFile(serverKeyPath, serviceKey);
  saveClientDerivFile(clientDerivPath, deriv);
  return { serverKeyPath, clientDerivPath, serviceKey, deriv };
}

// ---------------------------------------------------------------------------
// Wire primitives: H1 / H2 / Cells
// ---------------------------------------------------------------------------

function issueLcTicket(serviceKey, clientId) {
  const nonce8 = crypto.randomBytes(8);
  const msg = Buffer.allocUnsafe(14 + 8 + 8);
  msg.write('WFP2/lc-ticket', 0, 'ascii');
  nonce8.copy(msg, 14);
  msg.writeBigUInt64LE(BigInt(clientId), 22);
  const tag = hmacSha256(serviceKey, msg).subarray(0, 8);
  return Buffer.concat([nonce8, tag]);
}

function h1TlenMask(salt) {
  const input = Buffer.concat([Buffer.from('WFP2/tlen', 'ascii'), salt]);
  return blake2s256(input)[0];
}

function h1SlenMask(salt) {
  const input = Buffer.concat([Buffer.from('WFP2/slen', 'ascii'), salt]);
  return blake2s256(input).readUInt16LE(0);
}

function h1IdMask(salt) {
  const in0 = Buffer.concat([Buffer.from('WFP2/h1-id', 'ascii'), salt, Buffer.from([0])]);
  const in1 = Buffer.concat([Buffer.from('WFP2/h1-id', 'ascii'), salt, Buffer.from([1])]);
  return Buffer.concat([blake2s256(in0), blake2s256(in1).subarray(0, 8)]);
}

function h1ComputeMark(salt, titleBuf, deriv, dirByte) {
  const dbytes = derivToBytes(deriv);
  const input = Buffer.concat([
    Buffer.from('WFP2/mark!', 'ascii'),
    titleBuf,
    salt,
    Buffer.from([dirByte]),
  ]);
  return blake2s256(input, dbytes).subarray(0, 8);
}

function clientDerivKeystream(deriv, salt, ctr, data) {
  if (data.length === 0) return Buffer.alloc(0);
  const dbytes = derivToBytes(deriv);
  const aesKey = blake2s256(Buffer.from('WFP2/c-ctr-key', 'ascii'), dbytes);
  const nonce12 = Buffer.allocUnsafe(12);
  for (let i = 0; i < 4; i++) nonce12[i] = salt[i] ^ salt[8 + i];
  const low64 = salt.readBigUInt64LE(4) ^ BigInt(ctr);
  nonce12.writeBigUInt64LE(low64, 4);
  return aes256CtrXor(aesKey, nonce12, data);
}

function clientDerivMac(deriv, aad, payload) {
  const dbytes = derivToBytes(deriv);
  const aadLen = Buffer.allocUnsafe(8);
  aadLen.writeBigUInt64LE(BigInt(aad.length), 0);
  const payLen = Buffer.allocUnsafe(8);
  payLen.writeBigUInt64LE(BigInt(payload.length), 0);
  const msg = Buffer.concat([
    Buffer.from('WFP2/c-mac', 'ascii'),
    aadLen,
    aad,
    payLen,
    payload,
  ]);
  return blake2s256(msg, dbytes).subarray(0, 16);
}

function pushTlv(chunks, type, val) {
  const hdr = Buffer.allocUnsafe(3);
  hdr[0] = type;
  hdr.writeUInt16LE(val.length, 1);
  chunks.push(hdr, val);
}

function parseTlvs(buf) {
  const map = new Map();
  let off = 0;
  while (off + 3 <= buf.length) {
    const ty = buf[off];
    const tlen = buf.readUInt16LE(off + 1);
    off += 3;
    if (off + tlen > buf.length) break;
    map.set(ty, buf.subarray(off, off + tlen));
    off += tlen;
  }
  return map;
}

function encodeAddrBlockNone() {
  const out = crypto.randomBytes(24);
  out[0] = 0x00;
  return out;
}

function encodeAddrBlockFromHostPort(host, port) {
  const out = crypto.randomBytes(24);
  if (net.isIPv4(host)) {
    out[0] = 0x04;
    const parts = host.split('.').map(Number);
    for (let i = 0; i < 4; i++) out[1 + i] = parts[i];
    out.writeUInt16LE(port, 17);
  } else {
    out[0] = 0x00;
  }
  return out;
}

class ReplayCache {
  constructor(windowMs = K_REPLAY_WINDOW_MS, maxEntries = 262144) {
    this.windowMs = windowMs;
    this.maxEntries = maxEntries;
    this.map = new Map();
  }

  prune(now) {
    for (const [k, exp] of this.map) {
      if (now - exp > this.windowMs || this.map.size > this.maxEntries) {
        this.map.delete(k);
      } else {
        break;
      }
    }
  }

  has(buf) {
    const now = Date.now();
    this.prune(now);
    return this.map.has(buf.toString('hex'));
  }

  add(buf) {
    const now = Date.now();
    this.prune(now);
    this.map.set(buf.toString('hex'), now);
  }
}

export function buildH1({ clientId, lanes, title = 'sp-shield/0.1', method = METHOD.CONNECT, target = '' }) {
  const salt = crypto.randomBytes(16);
  const nonce = crypto.randomBytes(16);
  const clientCode = crypto.randomBytes(8);
  const ts = BigInt(Math.floor(Date.now() / 1000));

  let titleBuf = Buffer.from(String(title || ''), 'utf8');
  if (titleBuf.length > 23) titleBuf = titleBuf.subarray(0, 23);
  const tlen = titleBuf.length;

  const chunks = [];
  const b2 = Buffer.allocUnsafe(2);
  b2.writeUInt16LE(K_VERSION, 0);
  pushTlv(chunks, TLV_REQ.VERSION, b2);
  pushTlv(chunks, TLV_REQ.METHOD, Buffer.from([method]));
  pushTlv(chunks, TLV_REQ.CLIENT_CODE, clientCode);
  pushTlv(chunks, TLV_REQ.ADDR_BLOCK, encodeAddrBlockNone());
  pushTlv(chunks, TLV_REQ.TARGET, Buffer.from(target, 'utf8'));
  const b8 = Buffer.allocUnsafe(8);
  b8.writeBigUInt64LE(ts, 0);
  pushTlv(chunks, TLV_REQ.TIMESTAMP, b8);
  pushTlv(chunks, TLV_REQ.NONCE, nonce);
  const caps = Buffer.allocUnsafe(2);
  caps.writeUInt16LE(0x0f, 0);
  pushTlv(chunks, TLV_REQ.CAPS, caps);
  const padLen = 16 + crypto.randomInt(0, 113);
  pushTlv(chunks, TLV_REQ.PADDING, crypto.randomBytes(padLen));
  const reqPlain = Buffer.concat(chunks);

  const tlenm = tlen ^ h1TlenMask(salt);
  const mark = h1ComputeMark(salt, titleBuf, lanes, 0x01);
  const slenm = reqPlain.length ^ h1SlenMask(salt);

  const hdrLen = 27 + tlen + 40;
  const packet = Buffer.allocUnsafe(hdrLen + reqPlain.length + 16);
  packet[0] = tlenm;
  if (tlen > 0) titleBuf.copy(packet, 1);
  salt.copy(packet, 1 + tlen);
  mark.copy(packet, 17 + tlen);
  packet.writeUInt16LE(slenm, 25 + tlen);

  const idBlock = Buffer.allocUnsafe(40);
  idBlock.writeBigUInt64LE(BigInt(clientId), 0);
  derivToBytes(lanes).copy(idBlock, 8);
  const idMask = h1IdMask(salt);
  for (let i = 0; i < 40; i++) packet[27 + tlen + i] = idBlock[i] ^ idMask[i];

  const sealed = clientDerivKeystream(lanes, salt, 0, reqPlain);
  sealed.copy(packet, hdrLen);
  const tag = clientDerivMac(lanes, packet.subarray(0, hdrLen), sealed);
  tag.copy(packet, hdrLen + sealed.length);

  return { packet, salt, nonce, clientCode, title: titleBuf.toString('utf8') };
}

export function tryParseH1(buf, serviceKey, replayCache, nowSec = Math.floor(Date.now() / 1000)) {
  if (buf.length < 27 + 40) return { status: 'need_more' };

  for (let tlen = 0; tlen <= 23; tlen++) {
    const hdrLen = 27 + tlen + 40;
    if (buf.length < hdrLen) return { status: 'need_more' };

    const salt = buf.subarray(1 + tlen, 17 + tlen);
    const decodedTlen = buf[0] ^ h1TlenMask(salt);
    if (decodedTlen !== tlen) continue;

    const idMask = h1IdMask(salt);
    const idBlock = Buffer.allocUnsafe(40);
    for (let i = 0; i < 40; i++) idBlock[i] = buf[27 + tlen + i] ^ idMask[i];
    const clientId = idBlock.readBigUInt64LE(0);
    const lanes = bytesToDeriv(idBlock.subarray(8, 40));

    const titleBuf = buf.subarray(1, 1 + tlen);
    const expectedMark = h1ComputeMark(salt, titleBuf, lanes, 0x01);
    if (!crypto.timingSafeEqual(buf.subarray(17 + tlen, 25 + tlen), expectedMark)) continue;

    if (!verifyDerivArray(lanes, clientId, serviceKey)) {
      return { status: 'fail', reason: 'deriv_verify_fail' };
    }
    if (replayCache && replayCache.has(salt)) {
      return { status: 'fail', reason: 'replay' };
    }

    const sealedLen = buf.readUInt16LE(25 + tlen) ^ h1SlenMask(salt);
    if (sealedLen < 16 || sealedLen > 4096) return { status: 'fail', reason: 'mark_fail' };
    const totalLen = hdrLen + sealedLen + 16;
    if (buf.length < totalLen) return { status: 'need_more' };

    const sealed = buf.subarray(hdrLen, hdrLen + sealedLen);
    const expectedTag = clientDerivMac(lanes, buf.subarray(0, hdrLen), sealed);
    if (!crypto.timingSafeEqual(buf.subarray(hdrLen + sealedLen, totalLen), expectedTag)) {
      return { status: 'fail', reason: 'mac_fail' };
    }

    const plain = clientDerivKeystream(lanes, salt, 0, sealed);
    const tlvs = parseTlvs(plain);
    const vSpan = tlvs.get(TLV_REQ.VERSION);
    const mSpan = tlvs.get(TLV_REQ.METHOD);
    const ccSpan = tlvs.get(TLV_REQ.CLIENT_CODE);
    const abSpan = tlvs.get(TLV_REQ.ADDR_BLOCK);
    const tsSpan = tlvs.get(TLV_REQ.TIMESTAMP);
    const nSpan = tlvs.get(TLV_REQ.NONCE);
    if (!vSpan || !mSpan || !ccSpan || !abSpan || !tsSpan || !nSpan ||
        vSpan.length !== 2 || mSpan.length < 1 || ccSpan.length !== 8 ||
        abSpan.length !== 24 || tsSpan.length !== 8 || nSpan.length !== 16) {
      return { status: 'fail', reason: 'bad_tlv' };
    }

    const ts = Number(tsSpan.readBigUInt64LE(0));
    if (Math.abs(nowSec - ts) > K_TIMESTAMP_TOLERANCE_SEC) {
      return { status: 'fail', reason: 'timeout' };
    }
    if (replayCache && replayCache.has(nSpan)) {
      return { status: 'fail', reason: 'replay' };
    }
    if (replayCache) {
      replayCache.add(salt);
      replayCache.add(nSpan);
    }

    const capsSpan = tlvs.get(TLV_REQ.CAPS);
    const targetSpan = tlvs.get(TLV_REQ.TARGET);
    return {
      status: 'ok',
      ok: {
        consumed: totalLen,
        title: titleBuf.toString('utf8'),
        salt: Buffer.from(salt),
        clientId,
        lanes,
        version: vSpan.readUInt16LE(0),
        method: mSpan[0],
        clientCode: Buffer.from(ccSpan),
        addrVer: abSpan[0],
        target: targetSpan ? targetSpan.toString('utf8') : '',
        caps: capsSpan && capsSpan.length >= 2 ? capsSpan.readUInt16LE(0) : 0x0f,
      },
    };
  }
  return { status: 'fail', reason: 'mark_fail' };
}

export function buildH2({
  clientTitle = '',
  serverTag = 'wfp',
  statusCode = STATUS.OK,
  profile = PADDING.balanced,
  keepaliveSec = 30,
  epochTag = 1,
  lanes,
  lc,
  exitAddr = null,
}) {
  const salt2 = crypto.randomBytes(16);
  const km = crypto.randomBytes(32);
  const serverCode = crypto.randomBytes(8);
  const effectiveLc = lc || crypto.randomBytes(16);

  const combined = clientTitle ? `${clientTitle}/${serverTag}` : serverTag;
  let combinedBuf = Buffer.from(combined, 'utf8');
  if (combinedBuf.length > 23) combinedBuf = combinedBuf.subarray(0, 23);
  const tlen = combinedBuf.length;

  const params = Buffer.from([
    K_SUITE,
    profile & 0xff,
    keepaliveSec & 0xff,
    (keepaliveSec >> 8) & 0xff,
  ]);
  const epochBuf = Buffer.allocUnsafe(4);
  epochBuf.writeUInt32LE(epochTag >>> 0, 0);

  let ab = encodeAddrBlockNone();
  if (exitAddr) {
    const parsed = parseHostPort(exitAddr);
    if (parsed) ab = encodeAddrBlockFromHostPort(parsed.host, parsed.port);
  }

  const chunks = [];
  pushTlv(chunks, TLV_REP.STATUS, Buffer.from([statusCode]));
  pushTlv(chunks, TLV_REP.SERVER_CODE, serverCode);
  pushTlv(chunks, TLV_REP.ADDR_BLOCK, ab);
  pushTlv(chunks, TLV_REP.LC, effectiveLc);
  pushTlv(chunks, TLV_REP.KM, km);
  pushTlv(chunks, TLV_REP.PARAMS, params);
  pushTlv(chunks, TLV_REP.EPOCH_TAG, epochBuf);
  const padLen = 16 + crypto.randomInt(0, 81);
  pushTlv(chunks, TLV_REP.PADDING, crypto.randomBytes(padLen));
  const repPlain = Buffer.concat(chunks);

  const tlenm = tlen ^ h1TlenMask(salt2);
  const mark2 = h1ComputeMark(salt2, combinedBuf, lanes, 0x02);
  const slenm = repPlain.length ^ h1SlenMask(salt2);

  const hdrLen = 27 + tlen;
  const packet = Buffer.allocUnsafe(hdrLen + repPlain.length + 16);
  packet[0] = tlenm;
  if (tlen > 0) combinedBuf.copy(packet, 1);
  salt2.copy(packet, 1 + tlen);
  mark2.copy(packet, 17 + tlen);
  packet.writeUInt16LE(slenm, 25 + tlen);

  const sealed = clientDerivKeystream(lanes, salt2, 1, repPlain);
  sealed.copy(packet, hdrLen);
  const tag = clientDerivMac(lanes, packet.subarray(0, hdrLen), sealed);
  tag.copy(packet, hdrLen + sealed.length);

  return { packet, salt2, lc: effectiveLc, km, serverCode };
}

export function tryParseH2(buf, lanes) {
  if (buf.length < 27) return { status: 'need_more' };

  for (let tlen = 0; tlen <= 23; tlen++) {
    const hdrLen = 27 + tlen;
    if (buf.length < hdrLen) return { status: 'need_more' };

    const salt2 = buf.subarray(1 + tlen, 17 + tlen);
    if ((buf[0] ^ h1TlenMask(salt2)) !== tlen) continue;

    const titleBuf = buf.subarray(1, 1 + tlen);
    const expectedMark = h1ComputeMark(salt2, titleBuf, lanes, 0x02);
    if (!crypto.timingSafeEqual(buf.subarray(17 + tlen, 25 + tlen), expectedMark)) continue;

    const sealedLen = buf.readUInt16LE(25 + tlen) ^ h1SlenMask(salt2);
    if (sealedLen < 16 || sealedLen > 4096) return { status: 'fail' };

    const totalLen = hdrLen + sealedLen + 16;
    if (buf.length < totalLen) return { status: 'need_more' };

    const sealed = buf.subarray(hdrLen, hdrLen + sealedLen);
    const expectedTag = clientDerivMac(lanes, buf.subarray(0, hdrLen), sealed);
    if (!crypto.timingSafeEqual(buf.subarray(hdrLen + sealedLen, totalLen), expectedTag)) {
      return { status: 'fail' };
    }

    const plain = clientDerivKeystream(lanes, salt2, 1, sealed);
    const tlvs = parseTlvs(plain);
    const stSpan = tlvs.get(TLV_REP.STATUS);
    const lcSpan = tlvs.get(TLV_REP.LC);
    const pSpan = tlvs.get(TLV_REP.PARAMS);
    if (!stSpan || !lcSpan || !pSpan || stSpan.length < 1 || lcSpan.length !== 16 || pSpan.length < 4) {
      return { status: 'fail' };
    }

    const scSpan = tlvs.get(TLV_REP.SERVER_CODE);
    const kmSpan = tlvs.get(TLV_REP.KM);
    const epSpan = tlvs.get(TLV_REP.EPOCH_TAG);
    return {
      status: 'ok',
      ok: {
        consumed: totalLen,
        title: titleBuf.toString('utf8'),
        salt2: Buffer.from(salt2),
        statusCode: stSpan[0],
        lc: Buffer.from(lcSpan),
        serverCode: scSpan && scSpan.length === 8 ? Buffer.from(scSpan) : Buffer.alloc(8),
        km: kmSpan && kmSpan.length === 32 ? Buffer.from(kmSpan) : Buffer.alloc(32),
        profile: pSpan[1],
        keepaliveSec: pSpan.readUInt16LE(2),
        epochTag: epSpan && epSpan.length === 4 ? epSpan.readUInt32LE(0) : 1,
      },
    };
  }
  return { status: 'fail' };
}

// ---------------------------------------------------------------------------
// Directional Session Keys & Cell Codecs
// ---------------------------------------------------------------------------

function expandDirectionalEpochKeys(prk, lc, dirCode, isC2s) {
  const e2ePrefix = Buffer.from(isC2s ? 'WFP2/e2e-c2s' : 'WFP2/e2e-s2c', 'ascii');
  const aeadKey = hkdfExpand(prk, Buffer.concat([e2ePrefix, lc, dirCode]), 32);

  const hdrPrefix = Buffer.from(isC2s ? 'WFP2/hdr-c2s!!' : 'WFP2/hdr-s2c!!', 'ascii');
  const hdrKey = hkdfExpand(prk, Buffer.concat([hdrPrefix, dirCode]), 32);

  const afPrefix = Buffer.from(isC2s ? 'WFP2/af-c2s!' : 'WFP2/af-s2c!', 'ascii');
  const afKey = hkdfExpand(prk, Buffer.concat([afPrefix, lc]), 32);

  const ratPrefix = Buffer.from(isC2s ? 'WFP2/rat-c2s!!' : 'WFP2/rat-s2c!!', 'ascii');
  const ratchetSecret = hkdfExpand(prk, Buffer.concat([ratPrefix, lc]), 32);

  return { aeadKey, hdrKey, afKey, ratchetSecret, code: dirCode };
}

export function deriveDirectionalKeys(lanes, salt1, salt2, lc, km, clientCode, isC2s) {
  const ikm = Buffer.concat([derivToBytes(lanes), km]);
  const salt = Buffer.concat([salt1, salt2]);
  const prk = hkdfExtract(salt, ikm);
  const cbuf = Buffer.concat([clientCode, lc, Buffer.from([isC2s ? 0x01 : 0x02])]);
  const dirCode = blake2s256(cbuf).subarray(0, 4);
  return expandDirectionalEpochKeys(prk, lc, Buffer.from(dirCode), isC2s);
}

export function ratchetDirectionalKeys(prev, newKm, nextEpoch) {
  const salt = Buffer.allocUnsafe(14 + 4 + 4);
  salt.write('WFP2/rekey-v1!', 0, 'ascii');
  salt.writeUInt32BE(nextEpoch >>> 0, 14);
  prev.code.copy(salt, 18);
  const ikm = Buffer.concat([prev.ratchetSecret, newKm]);
  const prk = hkdfExtract(salt, ikm);
  return {
    code: prev.code,
    aeadKey: hkdfExpand(prk, Buffer.from('WFP2/rekey/aead', 'ascii'), 32),
    hdrKey: hkdfExpand(prk, Buffer.from('WFP2/rekey/hdr!', 'ascii'), 32),
    afKey: hkdfExpand(prk, Buffer.from('WFP2/rekey/af!!', 'ascii'), 32),
    ratchetSecret: hkdfExpand(prk, Buffer.from('WFP2/rekey/next', 'ascii'), 32),
  };
}

function fastCtagAndMask(dk, domainCtr) {
  const blk = Buffer.alloc(16);
  blk.writeBigUInt64BE(domainCtr, 8);
  const out = aes256EcbBlock(dk.hdrKey, blk);
  return {
    ctag: out.subarray(0, 4),
    lmask: out.readUInt16LE(4),
    dchk: out.subarray(6, 10),
  };
}

function computeAf(dk, flagsVal, sid, ctr, body) {
  const msg = Buffer.alloc(62);
  msg.write('WFP2/af', 0, 'ascii');
  msg[7] = flagsVal & 0xff;
  dk.code.copy(msg, 8);
  msg.writeUInt16LE(sid & 0xffff, 12);
  msg.writeBigUInt64BE(BigInt(ctr), 14);
  const bodyLen = body ? body.length : 0;
  msg.writeBigUInt64LE(BigInt(bodyLen), 22);
  if (body && bodyLen > 0) {
    const head = Math.min(16, bodyLen);
    body.copy(msg, 30, 0, head);
    const tailOff = bodyLen > 16 ? Math.max(16, bodyLen - 16) : bodyLen;
    const tail = bodyLen - tailOff;
    if (tail > 0) body.copy(msg, 46, tailOff, tailOff + tail);
  }
  return hmacSha256(dk.afKey, msg).subarray(0, 8);
}

function cellNonce(epoch, wireCtr) {
  const out = Buffer.allocUnsafe(12);
  out.writeUInt32BE(epoch >>> 0, 0);
  out.writeBigUInt64BE(wireCtr, 4);
  return out;
}

function computePadLen(effectiveInnerLen, profile, maxCell = K_MAX_CELL, minCell = K_MIN_CELL) {
  const overhead = 22;
  const minPad = minCell > overhead + effectiveInnerLen ? minCell - overhead - effectiveInnerLen : 0;
  let maxPad = maxCell > overhead + effectiveInnerLen ? maxCell - overhead - effectiveInnerLen : 0;
  if (maxPad < minPad) maxPad = minPad;
  if (profile === PADDING.off) return minPad;
  const k = PADDING_K[profile] ?? 0.25;
  let pn = Math.floor(k * effectiveInnerLen + 0.5);
  pn = Math.max(16, Math.min(512, pn));
  const jitterCap = Math.min(pn, maxPad - minPad);
  if (jitterCap <= 0) return minPad;
  return minPad + crypto.randomInt(0, jitterCap + 1);
}

function encodeCCell(lanes, txKeys, epoch, ctr, flagsVal, sid, body, profile, maxCell = K_MAX_CELL) {
  const blen = body ? body.length : 0;
  const effectiveLen = 45 + blen;
  const padLen = computePadLen(effectiveLen, profile, maxCell, K_MIN_CELL);
  const innerLen = effectiveLen + padLen;
  const totalLen = 22 + innerLen;

  const { ctag, lmask: lenMask, dchk } = fastCtagAndMask(txKeys, ctr);
  const lmask = (totalLen - 16) ^ lenMask;

  const aad = Buffer.allocUnsafe(6);
  ctag.copy(aad, 0);
  aad.writeUInt16LE(lmask, 4);

  const inner = Buffer.allocUnsafe(innerLen);
  inner[0] = flagsVal & 0xff;
  txKeys.code.copy(inner, 1);
  dchk.copy(inner, 5);
  inner.writeUInt16LE(sid & 0xffff, 9);
  inner.writeUInt16LE(blen & 0xffff, 11);
  derivToBytes(lanes).copy(inner, 13);
  if (blen > 0) body.copy(inner, 45);
  if (padLen > 0) crypto.randomFillSync(inner, 45 + blen, padLen);

  const nonce = cellNonce(epoch, ctr);
  const { ct, tag } = aes256GcmSeal(txKeys.aeadKey, nonce, aad, inner);
  return { packet: Buffer.concat([aad, ct, tag]), padLen };
}

function encodeSCell(txKeys, epoch, ctr, flagsVal, sid, body, profile, maxCell = K_MAX_CELL) {
  const blen = body ? body.length : 0;
  const af = computeAf(txKeys, flagsVal, sid, ctr, body);
  const effectiveLen = 13 + blen + 8;
  const padLen = computePadLen(effectiveLen, profile, maxCell, K_MIN_CELL);
  const innerLen = effectiveLen + padLen;
  const totalLen = 22 + innerLen;

  const wireCtr = ctr | S2C_DOMAIN_BIT;
  const { ctag, lmask: lenMask } = fastCtagAndMask(txKeys, wireCtr);
  const lmask = (totalLen - 16) ^ lenMask;

  const aad = Buffer.allocUnsafe(6);
  ctag.copy(aad, 0);
  aad.writeUInt16LE(lmask, 4);

  const inner = Buffer.allocUnsafe(innerLen);
  inner[0] = flagsVal & 0xff;
  txKeys.code.copy(inner, 1);
  af.copy(inner, 5, 0, 4);
  inner.writeUInt16LE(sid & 0xffff, 9);
  inner.writeUInt16LE(blen & 0xffff, 11);
  if (blen > 0) body.copy(inner, 13);
  af.copy(inner, 13 + blen, 0, 8);
  if (padLen > 0) crypto.randomFillSync(inner, 21 + blen, padLen);

  const nonce = cellNonce(epoch, wireCtr);
  const { ct, tag } = aes256GcmSeal(txKeys.aeadKey, nonce, aad, inner);
  return { packet: Buffer.concat([aad, ct, tag]), padLen };
}

function decodeCCellServer(buf, expectedLanes, rxKeys, epoch, ctr, maxCell = K_MAX_CELL) {
  if (buf.length < 6) return { status: 'need_more' };
  const { ctag, lmask: lenMask, dchk } = fastCtagAndMask(rxKeys, ctr);
  if (!crypto.timingSafeEqual(buf.subarray(0, 4), ctag)) {
    return { status: 'fail', reason: 'ctag_fail' };
  }
  const totalLen = (buf.readUInt16LE(4) ^ lenMask) + 16;
  if (totalLen < K_MIN_CELL || totalLen > maxCell) return { status: 'fail', reason: 'bad_len' };
  if (buf.length < totalLen) return { status: 'need_more' };

  const innerLen = totalLen - 22;
  if (innerLen < 45) return { status: 'fail', reason: 'bad_inner' };

  const nonce = cellNonce(epoch, ctr);
  const inner = aes256GcmOpen(
    rxKeys.aeadKey,
    nonce,
    buf.subarray(0, 6),
    buf.subarray(6, 6 + innerLen),
    buf.subarray(6 + innerLen, totalLen),
  );
  if (!inner) return { status: 'fail', reason: 'gcm_fail' };

  if (!crypto.timingSafeEqual(inner.subarray(1, 5), rxKeys.code)) {
    return { status: 'fail', reason: 'bad_code' };
  }
  if (!crypto.timingSafeEqual(inner.subarray(13, 45), derivToBytes(expectedLanes))) {
    return { status: 'fail', reason: 'deriv_verify_fail' };
  }
  if (!crypto.timingSafeEqual(inner.subarray(5, 9), dchk)) {
    return { status: 'fail', reason: 'bad_deriv_chk' };
  }

  const flagsVal = inner[0];
  const sid = inner.readUInt16LE(9);
  const blen = inner.readUInt16LE(11);
  if (45 + blen > innerLen) return { status: 'fail', reason: 'bad_inner' };

  return {
    status: 'ok',
    ok: {
      consumed: totalLen,
      flags: flagsVal,
      sid,
      body: Buffer.from(inner.subarray(45, 45 + blen)),
      padLen: innerLen - (45 + blen),
      afValid: true,
    },
  };
}

function decodeSCellClient(buf, rxKeys, epoch, ctr, maxCell = K_MAX_CELL) {
  if (buf.length < 6) return { status: 'need_more' };
  const wireCtr = ctr | S2C_DOMAIN_BIT;
  const { ctag, lmask: lenMask } = fastCtagAndMask(rxKeys, wireCtr);
  if (!crypto.timingSafeEqual(buf.subarray(0, 4), ctag)) {
    return { status: 'fail', reason: 'ctag_fail' };
  }
  const totalLen = (buf.readUInt16LE(4) ^ lenMask) + 16;
  if (totalLen < K_MIN_CELL || totalLen > maxCell) return { status: 'fail', reason: 'bad_len' };
  if (buf.length < totalLen) return { status: 'need_more' };

  const innerLen = totalLen - 22;
  if (innerLen < 21) return { status: 'fail', reason: 'bad_inner' };

  const nonce = cellNonce(epoch, wireCtr);
  const inner = aes256GcmOpen(
    rxKeys.aeadKey,
    nonce,
    buf.subarray(0, 6),
    buf.subarray(6, 6 + innerLen),
    buf.subarray(6 + innerLen, totalLen),
  );
  if (!inner) return { status: 'fail', reason: 'gcm_fail' };

  if (!crypto.timingSafeEqual(inner.subarray(1, 5), rxKeys.code)) {
    return { status: 'fail', reason: 'bad_code' };
  }

  const flagsVal = inner[0];
  const sid = inner.readUInt16LE(9);
  const blen = inner.readUInt16LE(11);
  if (21 + blen > innerLen) return { status: 'fail', reason: 'bad_inner' };

  const body = Buffer.from(inner.subarray(13, 13 + blen));
  const expectedAf = computeAf(rxKeys, flagsVal, sid, ctr, body);
  const afFullOk = crypto.timingSafeEqual(inner.subarray(13 + blen, 21 + blen), expectedAf);
  const afPrefixOk = crypto.timingSafeEqual(inner.subarray(5, 9), expectedAf.subarray(0, 4));

  return {
    status: 'ok',
    ok: {
      consumed: totalLen,
      flags: flagsVal,
      sid,
      body,
      padLen: innerLen - (21 + blen),
      afValid: afFullOk && afPrefixOk,
    },
  };
}

// ---------------------------------------------------------------------------
// Multiplexed WfpSession over a Node net.Socket
// ---------------------------------------------------------------------------

class WfpSession {
  constructor({ socket, leftover = Buffer.alloc(0), isClient, lanes, salt1, salt2, lc, km, clientCode, profile, onOpen, onClose }) {
    this.socket = socket;
    this.isClient = isClient;
    this.lanes = lanes;
    this.profile = profile;
    this.onOpen = onOpen;
    this.onClose = onClose;

    const kC2s = deriveDirectionalKeys(lanes, salt1, salt2, lc, km, clientCode, true);
    const kS2c = deriveDirectionalKeys(lanes, salt1, salt2, lc, km, clientCode, false);
    this.txKeys = isClient ? kC2s : kS2c;
    this.rxKeys = isClient ? kS2c : kC2s;

    this.txEpoch = 0;
    this.rxEpoch = 0;
    this.sendCtr = 0n;
    this.recvCtr = 0n;
    this.closed = false;

    this.maxDataBody = isClient ? K_MAX_CELL - 22 - 45 : K_MAX_CELL - 22 - 21;
    this.nextSid = 1;
    this.streams = new Map();
    this.pendingOpen = new Map();
    this.pendingPings = new Map();
    this.rxBuf = leftover.length ? Buffer.from(leftover) : Buffer.alloc(0);

    this.stats = {
      txBytes: 0,
      rxBytes: 0,
      txCells: 0,
      rxCells: 0,
      droppedCells: 0,
      padBytes: 0,
      rekeyCount: 0,
      rttUs: 0,
      derivOk: 0,
      derivFail: 0,
    };

    socket.setNoDelay(true);
    socket.on('data', (chunk) => this.#onData(chunk));
    socket.on('error', () => this.close(false));
    socket.on('close', () => this.#shutdown());
    socket.on('end', () => {
      if (!this.closed) this.#shutdown();
    });

    if (this.rxBuf.length > 0) queueMicrotask(() => this.#drainRx());
  }

  metrics() {
    return {
      tx_bytes: this.stats.txBytes,
      rx_bytes: this.stats.rxBytes,
      tx_cells: this.stats.txCells,
      rx_cells: this.stats.rxCells,
      dropped_cells: this.stats.droppedCells,
      pad_bytes: this.stats.padBytes,
      streams: this.streams.size,
      rekey_count: this.stats.rekeyCount,
      rtt_us: this.stats.rttUs,
      deriv_ok: this.stats.derivOk,
      deriv_fail: this.stats.derivFail,
    };
  }

  #sendCell(flagsVal, sid, body) {
    if (this.closed || this.socket.destroyed) return false;
    const { packet, padLen } = this.isClient
      ? encodeCCell(this.lanes, this.txKeys, this.txEpoch, this.sendCtr, flagsVal, sid, body, this.profile)
      : encodeSCell(this.txKeys, this.txEpoch, this.sendCtr, flagsVal, sid, body, this.profile);
    this.sendCtr += 1n;
    this.stats.txCells += 1;
    this.stats.padBytes += padLen;
    try {
      this.socket.write(packet);
      return true;
    } catch {
      this.#shutdown();
      return false;
    }
  }

  #sendControl(sid, opCode, payload = null, flagsVal = FLAGS.CONTROL) {
    const body = payload && payload.length > 0
      ? Buffer.concat([Buffer.from([opCode]), payload])
      : Buffer.from([opCode]);
    return this.#sendCell(flagsVal, sid, body);
  }

  #sendData(sid, proxy, data) {
    const f = proxy ? FLAGS.PROXY : 0;
    let off = 0;
    while (off < data.length) {
      const take = Math.min(data.length - off, this.maxDataBody);
      const ok = this.#sendCell(f, sid, data.subarray(off, off + take));
      if (!ok) return false;
      this.stats.txBytes += take;
      off += take;
    }
    return true;
  }

  openStream(target, { proxy = false, timeoutMs = 10_000 } = {}) {
    if (this.closed) return Promise.reject(new Error('Session closed'));
    if (this.streams.size >= K_MAX_STREAMS) return Promise.reject(new Error('Too many concurrent streams'));

    let tries = 0;
    while ((this.nextSid === 0 || this.streams.has(this.nextSid)) && tries < 65536) {
      this.nextSid = (this.nextSid + 1) & 0xffff;
      if (this.nextSid === 0) this.nextSid = 1;
      tries += 1;
    }
    const sid = this.nextSid;
    this.nextSid = (this.nextSid + 1) & 0xffff;
    if (this.nextSid === 0) this.nextSid = 1;

    const stream = this.#makeStream(sid, proxy);
    this.streams.set(sid, stream);

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingOpen.delete(sid);
        this.streams.delete(sid);
        reject(new Error('Stream open timeout'));
      }, timeoutMs);
      this.pendingOpen.set(sid, {
        resolve: () => { clearTimeout(timer); resolve(stream); },
        reject: (err) => { clearTimeout(timer); reject(err); },
      });
      const f = FLAGS.CONTROL | (proxy ? FLAGS.PROXY : 0);
      this.#sendControl(sid, OP.OPEN, Buffer.from(target, 'utf8'), f);
    });
  }

  ping(timeoutMs = 5_000) {
    if (this.closed) return Promise.reject(new Error('Session closed'));
    const nonce = crypto.randomBytes(8);
    const key = nonce.toString('hex');
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingPings.delete(key);
        reject(new Error('Ping timeout'));
      }, timeoutMs);
      this.pendingPings.set(key, {
        sentNs: process.hrtime.bigint(),
        resolve: (rttUs) => { clearTimeout(timer); resolve(rttUs); },
      });
      this.#sendControl(0, OP.PING, nonce, FLAGS.CONTROL | FLAGS.KEEPALIVE);
    });
  }

  rekey() {
    if (this.closed) return;
    const newKm = crypto.randomBytes(32);
    this.#sendControl(0, OP.REKEY, newKm, FLAGS.CONTROL | FLAGS.REKEY);
    this.txEpoch += 1;
    this.txKeys = ratchetDirectionalKeys(this.txKeys, newKm, this.txEpoch);
    this.sendCtr = 0n;
    this.stats.rekeyCount += 1;
  }

  #makeStream(sid, proxy) {
    const session = this;
    const st = {
      sid,
      proxy,
      localEnded: false,
      remoteEnded: false,
      reset: false,
      onData: null,
      onEnd: null,
      onReset: null,
      rxPending: [],
      write(chunk) {
        if (st.localEnded || st.reset || session.closed) return false;
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        return session.#sendData(sid, proxy, buf);
      },
      shutdownWrite() {
        if (st.localEnded || session.closed) return;
        st.localEnded = true;
        session.#sendControl(sid, OP.FIN, null, FLAGS.CONTROL);
        if (st.remoteEnded) session.streams.delete(sid);
      },
      close() {
        st.shutdownWrite();
      },
      resetStream() {
        if (st.reset) return;
        st.reset = true;
        st.localEnded = true;
        st.remoteEnded = true;
        session.#sendControl(sid, OP.RST, null, FLAGS.CONTROL);
        session.streams.delete(sid);
      },
      setHandlers({ onData, onEnd, onReset }) {
        st.onData = onData;
        st.onEnd = onEnd;
        st.onReset = onReset;
        if (st.rxPending.length > 0 && onData) {
          const queued = st.rxPending.splice(0);
          for (const chunk of queued) onData(chunk);
        }
        if (st.reset && onReset) onReset();
        else if (st.remoteEnded && onEnd) onEnd();
      },
    };
    return st;
  }

  #onData(chunk) {
    if (this.closed) return;
    this.rxBuf = this.rxBuf.length ? Buffer.concat([this.rxBuf, chunk]) : chunk;
    this.#drainRx();
  }

  #drainRx() {
    while (this.rxBuf.length > 0 && !this.closed) {
      const dec = this.isClient
        ? decodeSCellClient(this.rxBuf, this.rxKeys, this.rxEpoch, this.recvCtr)
        : decodeCCellServer(this.rxBuf, this.lanes, this.rxKeys, this.rxEpoch, this.recvCtr);

      if (dec.status === 'need_more') break;
      if (dec.status === 'fail') {
        if (!this.isClient) this.stats.derivFail += 1;
        this.stats.droppedCells += 1;
        this.#shutdown();
        return;
      }
      if (!this.isClient) this.stats.derivOk += 1;
      this.recvCtr += 1n;
      this.stats.rxCells += 1;
      this.stats.padBytes += dec.ok.padLen;
      this.rxBuf = this.rxBuf.subarray(dec.ok.consumed);

      if (!dec.ok.afValid) continue;
      if ((dec.ok.flags & FLAGS.PAD) !== 0) continue;

      if ((dec.ok.flags & FLAGS.CONTROL) !== 0) {
        this.#handleControl(dec.ok.sid, dec.ok.flags, dec.ok.body);
      } else {
        this.#handleStreamData(dec.ok.sid, dec.ok.body);
      }
    }
  }

  #handleStreamData(sid, data) {
    const st = this.streams.get(sid);
    if (!st || st.remoteEnded || data.length === 0) return;
    this.stats.rxBytes += data.length;
    if (st.onData) st.onData(data);
    else st.rxPending.push(data);
  }

  #handleControl(sid, flagsVal, body) {
    if (!body || body.length === 0) return;
    const opCode = body[0];
    const payload = body.subarray(1);

    switch (opCode) {
      case OP.OPEN: {
        if (this.isClient || sid === 0) return;
        const proxy = (flagsVal & FLAGS.PROXY) !== 0;
        if (this.streams.has(sid) || this.streams.size >= K_MAX_STREAMS) return;
        const stream = this.#makeStream(sid, proxy);
        this.streams.set(sid, stream);
        const target = payload.toString('utf8');
        Promise.resolve(this.onOpen ? this.onOpen(stream, target, proxy) : false).then((ok) => {
          if (this.closed) return;
          if (ok) {
            this.#sendControl(sid, OP.OPEN_OK, null, FLAGS.CONTROL);
          } else {
            this.streams.delete(sid);
            this.#sendControl(sid, OP.OPEN_ERR, Buffer.from([2]), FLAGS.CONTROL);
          }
        }).catch(() => {
          if (!this.closed) {
            this.streams.delete(sid);
            this.#sendControl(sid, OP.OPEN_ERR, Buffer.from([2]), FLAGS.CONTROL);
          }
        });
        break;
      }
      case OP.OPEN_OK: {
        const pend = this.pendingOpen.get(sid);
        if (pend) {
          this.pendingOpen.delete(sid);
          pend.resolve();
        }
        break;
      }
      case OP.OPEN_ERR: {
        const pend = this.pendingOpen.get(sid);
        if (pend) {
          this.pendingOpen.delete(sid);
          this.streams.delete(sid);
          pend.reject(new Error('Stream open failed'));
        }
        break;
      }
      case OP.DATA: {
        this.#handleStreamData(sid, payload);
        break;
      }
      case OP.FIN: {
        const st = this.streams.get(sid);
        if (st && !st.remoteEnded) {
          st.remoteEnded = true;
          if (st.onEnd) st.onEnd();
          if (st.localEnded) this.streams.delete(sid);
        }
        break;
      }
      case OP.RST: {
        const st = this.streams.get(sid);
        if (st) {
          this.streams.delete(sid);
          st.reset = true;
          st.localEnded = true;
          st.remoteEnded = true;
          if (st.onReset) st.onReset();
        }
        break;
      }
      case OP.PING: {
        this.#sendControl(0, OP.PONG, payload, FLAGS.CONTROL);
        break;
      }
      case OP.PONG: {
        if (payload.length === 8) {
          const pend = this.pendingPings.get(payload.toString('hex'));
          if (pend) {
            this.pendingPings.delete(payload.toString('hex'));
            const rttUs = Number((process.hrtime.bigint() - pend.sentNs) / 1000n);
            this.stats.rttUs = rttUs;
            pend.resolve(rttUs);
          }
        }
        break;
      }
      case OP.REKEY: {
        if (payload.length === 32) {
          this.rxEpoch += 1;
          this.rxKeys = ratchetDirectionalKeys(this.rxKeys, Buffer.from(payload), this.rxEpoch);
          this.recvCtr = 0n;
          this.stats.rekeyCount += 1;
        }
        break;
      }
      case OP.CLOSE: {
        this.#shutdown();
        break;
      }
      default:
        break;
    }
  }

  close(sendClose = true) {
    if (this.closed) return;
    if (sendClose && !this.socket.destroyed) {
      try {
        this.#sendControl(0, OP.CLOSE, Buffer.from([0]), FLAGS.CONTROL);
      } catch { /* ignore */ }
    }
    this.#shutdown();
  }

  #shutdown() {
    if (this.closed) return;
    this.closed = true;
    for (const [, pend] of this.pendingOpen) pend.reject(new Error('Session closed'));
    this.pendingOpen.clear();
    for (const [, st] of this.streams) {
      st.remoteEnded = true;
      st.localEnded = true;
      if (st.onReset) st.onReset();
    }
    this.streams.clear();
    try { this.socket.destroy(); } catch { /* ignore */ }
    this.onClose?.();
  }
}

// ---------------------------------------------------------------------------
// High-level Server, Client & Probe
// ---------------------------------------------------------------------------

function bridgeSocketToStream(socket, stream) {
  socket.setNoDelay(true);
  stream.setHandlers({
    onData: (chunk) => {
      if (!socket.destroyed && socket.writable) socket.write(chunk);
    },
    onEnd: () => {
      if (!socket.destroyed) socket.end();
    },
    onReset: () => {
      if (!socket.destroyed) socket.destroy();
    },
  });
  socket.on('data', (chunk) => {
    if (!stream.write(chunk)) socket.destroy();
  });
  socket.on('end', () => stream.shutdownWrite());
  socket.on('error', () => stream.resetStream());
  socket.on('close', () => {
    if (!stream.localEnded) stream.shutdownWrite();
  });
}

export async function startWfpServer({
  listen = '127.0.0.1:0',
  serviceKey,
  padding = 'balanced',
  circuitOnly = false,
  exitAddr = null,
  onSessionsChange = null,
} = {}) {
  const parsed = parseHostPort(listen);
  if (!parsed) throw new Error(`Invalid WFP listen address: ${listen}`);
  const profile = typeof padding === 'number' ? padding : parsePaddingProfile(padding);
  const replayCache = new ReplayCache();
  const sessions = new Set();

  const server = net.createServer((socket) => {
    let rx = Buffer.alloc(0);
    let handshakeDone = false;
    const timer = setTimeout(() => {
      if (!handshakeDone) socket.destroy();
    }, 5000);

    const onHandshakeData = (chunk) => {
      if (handshakeDone) return;
      rx = rx.length ? Buffer.concat([rx, chunk]) : chunk;
      const res = tryParseH1(rx, serviceKey, replayCache);
      if (res.status === 'need_more') {
        if (rx.length >= 8192) socket.destroy();
        return;
      }
      clearTimeout(timer);
      socket.off('data', onHandshakeData);
      if (res.status === 'fail') {
        socket.destroy();
        return;
      }
      handshakeDone = true;
      const h1 = res.ok;
      if (h1.version !== K_VERSION) {
        const h2 = buildH2({
          clientTitle: h1.title,
          statusCode: STATUS.UNSUPPORTED_VERSION,
          profile,
          lanes: h1.lanes,
        });
        socket.end(h2.packet);
        return;
      }
      if (circuitOnly && h1.addrVer !== 0x00) {
        socket.destroy();
        return;
      }

      const lc = issueLcTicket(serviceKey, h1.clientId);
      const h2 = buildH2({
        clientTitle: h1.title,
        statusCode: STATUS.OK,
        profile,
        lanes: h1.lanes,
        lc,
        exitAddr: circuitOnly ? null : exitAddr,
      });
      socket.write(h2.packet);

      const leftover = rx.subarray(h1.consumed);
      const sess = new WfpSession({
        socket,
        leftover,
        isClient: false,
        lanes: h1.lanes,
        salt1: h1.salt,
        salt2: h2.salt2,
        lc: h2.lc,
        km: h2.km,
        clientCode: h1.clientCode,
        profile,
        onOpen: (stream, target, proxy) => {
          if (circuitOnly && !proxy) return false;
          const hp = parseHostPort(target);
          if (!hp) return false;
          return new Promise((resolve) => {
            const upstream = net.connect({ host: hp.host, port: hp.port }, () => {
              clearTimeout(connTimer);
              bridgeSocketToStream(upstream, stream);
              resolve(true);
            });
            const connTimer = setTimeout(() => {
              upstream.destroy();
              resolve(false);
            }, 5000);
            upstream.once('error', () => {
              clearTimeout(connTimer);
              resolve(false);
            });
          });
        },
        onClose: () => {
          sessions.delete(sess);
          onSessionsChange?.(sessions.size);
        },
      });
      sessions.add(sess);
      onSessionsChange?.(sessions.size);
    };

    socket.on('data', onHandshakeData);
    socket.once('error', () => clearTimeout(timer));
    socket.once('close', () => clearTimeout(timer));
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(parsed.port, parsed.host, resolve);
  });

  const addrInfo = server.address();
  const host = addrInfo.address;
  const port = addrInfo.port;
  const addr = formatHostPort(host, port);

  return {
    host,
    port,
    addr,
    activeSessions: () => sessions.size,
    async close() {
      for (const s of [...sessions]) s.close(true);
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

export async function connectWfpClient({
  server,
  deriv,
  padding = 'balanced',
  title = 'sp-shield/0.1',
  timeoutMs = 10_000,
} = {}) {
  const hp = parseHostPort(server);
  if (!hp) throw new Error(`Invalid WFP server address: ${server}`);
  const profile = typeof padding === 'number' ? padding : parsePaddingProfile(padding);

  const startedAt = Date.now();
  const socket = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      s.destroy();
      reject(new Error(`WFP connect timeout (${server})`));
    }, timeoutMs);
    const s = net.connect({ host: hp.host, port: hp.port }, () => {
      clearTimeout(timer);
      resolve(s);
    });
    s.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });

  const h1 = buildH1({ clientId: deriv.clientId, lanes: deriv.lanes, title });
  socket.write(h1.packet);

  const h2Res = await new Promise((resolve, reject) => {
    let rx = Buffer.alloc(0);
    const timer = setTimeout(() => {
      cleanup();
      socket.destroy();
      reject(new Error('H2 handshake timeout'));
    }, timeoutMs);
    const onData = (chunk) => {
      rx = rx.length ? Buffer.concat([rx, chunk]) : chunk;
      const parsed = tryParseH2(rx, deriv.lanes);
      if (parsed.status === 'need_more') {
        if (rx.length >= 8192) {
          cleanup();
          socket.destroy();
          reject(new Error('Oversized H2 response'));
        }
        return;
      }
      cleanup();
      if (parsed.status === 'fail') {
        socket.destroy();
        reject(new Error('Invalid H2 response'));
        return;
      }
      resolve({ ok: parsed.ok, leftover: rx.subarray(parsed.ok.consumed) });
    };
    const onErr = (e) => { cleanup(); reject(e); };
    const onClose = () => { cleanup(); reject(new Error('Connection closed before H2')); };
    const cleanup = () => {
      clearTimeout(timer);
      socket.off('data', onData);
      socket.off('error', onErr);
      socket.off('close', onClose);
    };
    socket.on('data', onData);
    socket.once('error', onErr);
    socket.once('close', onClose);
  });

  if (h2Res.ok.statusCode !== STATUS.OK) {
    socket.destroy();
    throw new Error(`H2 rejected with status ${h2Res.ok.statusCode}`);
  }

  const sess = new WfpSession({
    socket,
    leftover: h2Res.leftover,
    isClient: true,
    lanes: deriv.lanes,
    salt1: h1.salt,
    salt2: h2Res.ok.salt2,
    lc: h2Res.ok.lc,
    km: h2Res.ok.km,
    clientCode: h1.clientCode,
    profile,
  });

  return { session: sess, handshakeMs: Date.now() - startedAt };
}

export async function startWfpClient({
  server,
  deriv,
  local = '127.0.0.1:0',
  target,
  padding = 'balanced',
  title = 'sp-shield/0.1',
  timeoutMs = 10_000,
  maxConns = 256,
  onListening = null,
  onEstablished = null,
  onSessionLost = null,
  onReady = null,
} = {}) {
  const localHp = parseHostPort(local);
  if (!localHp) throw new Error(`Invalid local listen address: ${local}`);
  if (!parseHostPort(target)) throw new Error(`Invalid target address: ${target}`);

  let closing = false;
  let currentSession = null;
  let connectingPromise = null;
  let readyFired = false;
  let attempt = 0;
  let activeConns = 0;
  let peakConns = 0;
  let acceptedConns = 0;
  const openLocalSockets = new Set();

  async function ensureSession() {
    if (currentSession && !currentSession.closed) return currentSession;
    if (connectingPromise) return connectingPromise;
    connectingPromise = (async () => {
      let backoffMs = 500;
      while (!closing) {
        attempt += 1;
        try {
          const { session, handshakeMs } = await connectWfpClient({ server, deriv, padding, title, timeoutMs });
          if (closing) {
            session.close(false);
            throw new Error('Client closing');
          }
          currentSession = session;
          session.onClose = () => {
            if (currentSession === session) {
              currentSession = null;
              if (!closing) onSessionLost?.();
            }
          };
          onEstablished?.({ handshakeMs, attempt });
          if (!readyFired) {
            readyFired = true;
            onReady?.();
          }
          return session;
        } catch (err) {
          if (closing) throw err;
          await new Promise((r) => setTimeout(r, backoffMs));
          backoffMs = Math.min(30_000, backoffMs * 2);
        }
      }
      throw new Error('Client closed');
    })();
    try {
      return await connectingPromise;
    } finally {
      connectingPromise = null;
    }
  }

  const listener = net.createServer(async (localSocket) => {
    if (closing || activeConns >= maxConns) {
      localSocket.destroy();
      return;
    }
    acceptedConns += 1;
    activeConns += 1;
    if (activeConns > peakConns) peakConns = activeConns;
    openLocalSockets.add(localSocket);
    localSocket.once('close', () => {
      activeConns -= 1;
      openLocalSockets.delete(localSocket);
    });

    // Pause incoming local bytes until stream is open so early pipelined HTTP data is never lost.
    localSocket.pause();
    try {
      let sess = await ensureSession();
      let stream;
      try {
        stream = await sess.openStream(target, { timeoutMs });
      } catch {
        if (currentSession === sess) {
          sess.close(false);
          currentSession = null;
        }
        sess = await ensureSession();
        stream = await sess.openStream(target, { timeoutMs });
      }
      if (closing || localSocket.destroyed) {
        stream.resetStream();
        localSocket.destroy();
        return;
      }
      bridgeSocketToStream(localSocket, stream);
      localSocket.resume();
    } catch {
      localSocket.destroy();
    }
  });

  await new Promise((resolve, reject) => {
    listener.once('error', reject);
    listener.listen(localHp.port, localHp.host, resolve);
  });

  const addrInfo = listener.address();
  const host = addrInfo.address;
  const port = addrInfo.port;
  const addr = formatHostPort(host, port);
  onListening?.(addr);

  // Establish initial WFP session (retrying with backoff until ready or closed).
  await ensureSession();

  return {
    host,
    port,
    addr,
    metrics: () => currentSession?.metrics() ?? null,
    stats: () => ({ accepted: acceptedConns, peakConns }),
    async close() {
      if (closing) return;
      closing = true;
      for (const s of openLocalSockets) s.destroy();
      currentSession?.close(true);
      await new Promise((resolve) => listener.close(() => resolve()));
    },
  };
}

export async function probeWfp({
  server,
  deriv,
  target = '127.0.0.1:1',
  padding = 'balanced',
  timeoutMs = 10_000,
} = {}) {
  const startedAt = Date.now();
  const { session, handshakeMs } = await connectWfpClient({ server, deriv, padding, title: 'sp-shield-probe', timeoutMs });
  try {
    const t0 = Date.now();
    let streamResult;
    try {
      const stream = await session.openStream(target, { timeoutMs });
      streamResult = 'opened';
      stream.close();
    } catch (err) {
      streamResult = `rejected: ${err.message}`;
    }
    const openMs = Date.now() - t0;
    const metrics = session.metrics();
    return { handshakeMs, openMs, streamResult, metrics, totalMs: Date.now() - startedAt };
  } finally {
    session.close(true);
  }
}
