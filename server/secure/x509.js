// server/secure/x509.js — dependency-free X.509 certificates for SP-Shield.
//
// Node can create key pairs and sign bytes, but it cannot mint a certificate: there is no API for "make me a
// self-signed TLS certificate for these names". This module writes the DER by hand (RFC 5280) and signs it with
// node:crypto, so a fresh checkout can serve HTTPS without OpenSSL, mkcert or an external CA.
//
// What it produces (server/secure/tls.js owns the files and their lifetime):
//   * a local CA (ECDSA P-256, CA:TRUE, 10 years) — installed once in the operating system / browser trust store,
//     after which every leaf this server mints is trusted;
//   * a leaf (ECDSA P-256, serverAuth, ≤ 397 days) whose subjectAltName covers localhost, 127.0.0.1, ::1, the machine
//     name and every non-internal address of the machine (LAN, Tailscale, ZeroTier) plus SP_TLS_HOSTS entries.
// Re-minting the leaf keeps the CA, so trust survives renewals and address changes.
//
// Only the subset of RFC 5280 a TLS server certificate needs is emitted: version 3, serial, ECDSA-with-SHA256,
// issuer/subject CN, UTCTime validity, SPKI, and the extensions basicConstraints, keyUsage, extKeyUsage,
// subjectAltName, subjectKeyIdentifier, authorityKeyIdentifier. RSA issuer keys are supported too (signature
// algorithm chosen from the key), but the generator itself always creates P-256 keys.

import crypto from 'node:crypto';
import os from 'node:os';

const OID = Object.freeze({
  commonName: '2.5.4.3',
  organization: '2.5.4.10',
  ecdsaWithSHA256: '1.2.840.10045.4.3.2',
  rsaWithSHA256: '1.2.840.113549.1.1.11',
  basicConstraints: '2.5.29.19',
  keyUsage: '2.5.29.15',
  extKeyUsage: '2.5.29.37',
  subjectAltName: '2.5.29.17',
  subjectKeyIdentifier: '2.5.29.14',
  authorityKeyIdentifier: '2.5.29.35',
  serverAuth: '1.3.6.1.5.5.7.3.1',
  clientAuth: '1.3.6.1.5.5.7.3.2',
});

/** Thrown for inputs a certificate cannot carry (an empty SAN set, a bad IP, a missing key). */
export class X509Error extends Error {
  constructor(message) { super(message); this.name = 'X509Error'; }
}

// ---------------------------------------------------------------------------------------------------
// DER primitives
// ---------------------------------------------------------------------------------------------------

/** DER length octets (definite form). */
function derLength(n) {
  if (!Number.isInteger(n) || n < 0) throw new X509Error(`invalid DER length ${n}`);
  if (n < 0x80) return Buffer.from([n]);
  const bytes = [];
  let v = n;
  while (v > 0) { bytes.unshift(v & 0xff); v = Math.floor(v / 256); }
  if (bytes.length > 4) throw new X509Error('DER length too large');
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

/** Tag-length-value. */
function tlv(tag, content) {
  return Buffer.concat([Buffer.from([tag]), derLength(content.length), content]);
}

const seq = (...items) => tlv(0x30, Buffer.concat(items));
const set = (...items) => tlv(0x31, Buffer.concat(items));
const octet = (bytes) => tlv(0x04, bytes);
const bitString = (bytes, unused = 0) => tlv(0x03, Buffer.concat([Buffer.from([unused]), bytes]));
const boolean = (value) => Buffer.from([0x01, 0x01, value ? 0xff : 0x00]);
const utf8 = (text) => tlv(0x0c, Buffer.from(text, 'utf8'));
const nul = Buffer.from([0x05, 0x00]);

/** Context-specific tag; constructed for `[n] EXPLICIT`, primitive otherwise. */
const context = (n, content, constructed = true) => tlv((constructed ? 0xa0 : 0x80) | n, content);

/** INTEGER from an unsigned big-endian buffer (kept positive). */
function integer(bytes) {
  let i = 0;
  while (i < bytes.length - 1 && bytes[i] === 0) i++;
  let body = bytes.subarray(i);
  if (body.length === 0) body = Buffer.from([0]);
  if (body[0] & 0x80) body = Buffer.concat([Buffer.from([0]), body]);
  return tlv(0x02, body);
}

/** OBJECT IDENTIFIER from dotted form. */
function oid(dotted) {
  const parts = String(dotted).split('.').map(Number);
  if (parts.length < 2 || parts.some((n) => !Number.isInteger(n) || n < 0)) throw new X509Error(`invalid OID ${dotted}`);
  const body = [40 * parts[0] + parts[1]];
  for (const part of parts.slice(2)) {
    const groups = [];
    let v = part;
    do { groups.unshift(v & 0x7f); v = Math.floor(v / 128); } while (v > 0);
    for (let i = 0; i < groups.length - 1; i++) groups[i] |= 0x80;
    body.push(...groups);
  }
  return tlv(0x06, Buffer.from(body));
}

/** UTCTime (years 1950–2049) as required for certificate validity. */
function utcTime(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) throw new X509Error('invalid validity date');
  const year = d.getUTCFullYear();
  if (year < 1950 || year > 2049) throw new X509Error(`UTCTime cannot encode year ${year}`);
  const p = (n) => String(n).padStart(2, '0');
  const text = `${p(year % 100)}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}`
    + `${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
  return tlv(0x17, Buffer.from(text, 'ascii'));
}

/** Name with a single commonName attribute. */
function name(cn, organization = null) {
  const attrs = [set(seq(oid(OID.commonName), utf8(cn)))];
  if (organization) attrs.push(set(seq(oid(OID.organization), utf8(organization))));
  return seq(...attrs);
}

/** keyUsage BIT STRING from bit positions (RFC 5280 §4.2.1.3). */
function keyUsage(bits) {
  const max = Math.max(...bits);
  const bytes = Buffer.alloc(Math.floor(max / 8) + 1);
  for (const bit of bits) bytes[bit >> 3] |= 0x80 >> (bit & 7);
  const unused = bytes.length * 8 - (max + 1);
  return bitString(bytes, unused);
}

/** Extensions wrapper `[3] EXPLICIT SEQUENCE OF Extension`. */
function extensions(list) {
  const items = list.map(({ id, critical, value }) => {
    const parts = [oid(id)];
    if (critical) parts.push(boolean(true));
    parts.push(octet(value));
    return seq(...parts);
  });
  return context(3, seq(...items));
}

/** 4- or 16-byte IP address for a GeneralName. */
function ipBytes(address) {
  const version = address.includes('.') ? 4 : 6;
  if (version === 4) {
    const parts = address.split('.');
    if (parts.length !== 4 || parts.some((s) => !/^\d{1,3}$/.test(s) || Number(s) > 255)) {
      throw new X509Error(`invalid IPv4 address ${address}`);
    }
    return Buffer.from(parts.map(Number));
  }
  // IPv6: expand "::" and optional embedded IPv4 tail.
  const [head, tail = ''] = address.split('::');
  const parse = (text) => (text ? text.split(':') : []);
  const left = parse(head);
  const right = parse(tail);
  const missing = 8 - (left.length + right.length);
  if (missing < 0 || (address.split('::').length > 2)) throw new X509Error(`invalid IPv6 address ${address}`);
  const groups = [...left, ...Array(address.includes('::') ? missing : 0).fill('0'), ...right];
  if (groups.length !== 8) throw new X509Error(`invalid IPv6 address ${address}`);
  const bytes = Buffer.alloc(16);
  groups.forEach((g, i) => {
    const v = parseInt(g, 16);
    if (!Number.isFinite(v) || v < 0 || v > 0xffff) throw new X509Error(`invalid IPv6 address ${address}`);
    bytes.writeUInt16BE(v, i * 2);
  });
  return bytes;
}

/** subjectAltName value: dNSName [2] and iPAddress [7] GeneralNames. */
function subjectAltName({ dns = [], ips = [] }) {
  const names = [];
  for (const h of dns) {
    if (!/^[A-Za-z0-9.*_-]{1,253}$/.test(h)) throw new X509Error(`invalid DNS name ${h}`);
    names.push(tlv(0x82, Buffer.from(h, 'ascii')));
  }
  for (const a of ips) names.push(tlv(0x87, ipBytes(a)));
  if (!names.length) throw new X509Error('a certificate needs at least one subjectAltName');
  return seq(...names);
}

/** AlgorithmIdentifier for the signing key (ECDSA-with-SHA256 or sha256WithRSAEncryption). */
function signatureAlgorithm(privateKey) {
  const type = privateKey.asymmetricKeyType;
  if (type === 'ec') return seq(oid(OID.ecdsaWithSHA256));
  if (type === 'rsa' || type === 'rsa-pss') return seq(oid(OID.rsaWithSHA256), nul);
  throw new X509Error(`unsupported key type ${type} (need ec or rsa)`);
}

/** SHA-1 of the SPKI's subjectPublicKey BIT STRING content (best effort: hashes the SPKI). */
function keyIdentifier(spkiDer) {
  return crypto.createHash('sha1').update(spkiDer).digest();
}

/**
 * Build and sign one certificate.
 * @param {{
 *   subject: { commonName: string, organization?: string },
 *   issuer: { commonName: string, organization?: string },
 *   publicKey: crypto.KeyObject,
 *   signingKey: crypto.KeyObject,
 *   serial?: Buffer,
 *   notBefore?: Date,
 *   notAfter?: Date,
 *   ca?: boolean,
 *   pathLen?: number,
 *   serverAuth?: boolean,
 *   clientAuth?: boolean,
 *   dns?: string[],
 *   ips?: string[],
 *   issuerKeyId?: Buffer,
 * }} spec
 * @returns {{ der: Buffer, pem: string, serial: string, notAfter: string }}
 */
export function createCertificate(spec) {
  const {
    subject, issuer, publicKey, signingKey,
    serial = crypto.randomBytes(16), notBefore = new Date(Date.now() - 5 * 60_000),
    notAfter, ca = false, pathLen = null, serverAuth = true, clientAuth = false,
    dns = [], ips = [], issuerKeyId = null,
  } = spec || {};
  if (!subject?.commonName) throw new X509Error('subject.commonName is required');
  if (!issuer?.commonName) throw new X509Error('issuer.commonName is required');
  if (!publicKey || !signingKey) throw new X509Error('publicKey and signingKey are required');
  const end = notAfter || new Date(Date.now() + (ca ? 3650 : 397) * 86_400_000);
  if (end <= notBefore) throw new X509Error('notAfter must be after notBefore');

  const spki = publicKey.export({ type: 'spki', format: 'der' });
  const keyId = keyIdentifier(spki);
  const sid = integer(serial);
  const alg = signatureAlgorithm(signingKey);
  const exts = [
    { id: OID.basicConstraints, critical: true, value: ca
      ? (pathLen == null ? seq(boolean(true)) : seq(boolean(true), integer(Buffer.from([pathLen]))))
      : seq() },
    { id: OID.keyUsage, critical: true, value: ca ? keyUsage([0, 5, 6]) : keyUsage([0]) },
    { id: OID.extKeyUsage, critical: false, value: seq(...[
      ...(serverAuth ? [oid(OID.serverAuth)] : []),
      ...(clientAuth ? [oid(OID.clientAuth)] : []),
    ]) },
    { id: OID.subjectAltName, critical: false, value: subjectAltName({ dns, ips }) },
    { id: OID.subjectKeyIdentifier, critical: false, value: octet(keyId) },
  ];
  if (issuerKeyId) {
    exts.push({ id: OID.authorityKeyIdentifier, critical: false, value: seq(context(0, issuerKeyId, false)) });
  }

  const tbs = seq(
    context(0, integer(Buffer.from([2]))), // v3
    sid,
    alg,
    name(issuer.commonName, issuer.organization),
    seq(utcTime(notBefore), utcTime(end)),
    name(subject.commonName, subject.organization),
    spki,
    extensions(exts),
  );
  const signature = crypto.sign('sha256', tbs, { key: signingKey, dsaEncoding: 'der' });
  const der = seq(tbs, alg, bitString(signature));
  const pem = toPem(der, 'CERTIFICATE');
  return {
    der,
    pem,
    serial: serial.toString('hex'),
    notAfter: end.toISOString(),
    keyId,
  };
}

/** PEM wrapper with 64-column base64. */
export function toPem(der, label) {
  const body = der.toString('base64').replace(/(.{64})/g, '$1\n').replace(/\n$/, '');
  return `-----BEGIN ${label}-----\n${body}\n-----END ${label}-----\n`;
}

/** PEM → DER (or throw). */
export function fromPem(pem) {
  const m = /-----BEGIN ([A-Z ]+)-----([\s\S]*?)-----END \1-----/.exec(String(pem));
  if (!m) throw new X509Error('not a PEM block');
  return Buffer.from(m[2].replace(/\s+/g, ''), 'base64');
}

/**
 * Desired subjectAltName names for this machine: localhost, loopback, the host name and every non-internal
 * address. `extra` adds operator names (SP_TLS_HOSTS); IPv6 literals go to `ips`, everything else to `dns`.
 * @param {{ extra?: string[], interfaces?: object }} [opts]
 * @returns {{ dns: string[], ips: string[] }}
 */
export function localNames({ extra = [], interfaces = null } = {}) {
  const dns = new Set(['localhost']);
  const ips = new Set(['127.0.0.1', '::1']);
  try {
    const host = os.hostname();
    if (host) dns.add(host.toLowerCase());
  } catch { /* hostname is optional */ }
  const nets = interfaces || (() => { try { return os.networkInterfaces(); } catch { return {}; } })();
  for (const list of Object.values(nets || {})) {
    for (const a of list || []) {
      if (!a || a.internal) continue;
      const address = String(a.address || '');
      if (a.family === 'IPv4' || a.family === 4) ips.add(address);
      else if ((a.family === 'IPv6' || a.family === 6) && !/^fe80:/i.test(address)) ips.add(address);
    }
  }
  for (const raw of extra) {
    const value = String(raw || '').trim();
    if (!value) continue;
    if (value.includes(':') && !/^\[.*\]$/.test(value)) ips.add(value);
    else if (/^\d{1,3}(\.\d{1,3}){3}$/.test(value)) ips.add(value);
    else dns.add(value.replace(/^\[|\]$/g, '').toLowerCase());
  }
  return { dns: [...dns].sort(), ips: [...ips].sort() };
}

/** Normalize an address to a comparable hex key (IPv4 → 8 hex chars, IPv6 → 32). */
function addressKey(address) {
  const text = String(address).replace(/^\[|\]$/g, '');
  try {
    const bytes = ipBytes(text);
    return `${bytes.length}:${bytes.toString('hex')}`;
  } catch {
    return `?${text.toLowerCase()}`;
  }
}

/** Is `names` covered by the SAN list of `certificate` (an X509Certificate or a PEM string)? */
export function coversNames(certificate, names) {
  const cert = typeof certificate === 'string' ? new crypto.X509Certificate(certificate) : certificate;
  if (!cert || typeof cert.subjectAltName !== 'string') return false;
  const dnsSeen = new Set();
  const ipSeen = new Set();
  for (const entry of cert.subjectAltName.split(',')) {
    const part = entry.trim();
    const dns = /^DNS:(.+)$/i.exec(part);
    if (dns) { dnsSeen.add(dns[1].toLowerCase()); continue; }
    const ip = /^IP Address:(.+)$/i.exec(part);
    if (ip) ipSeen.add(addressKey(ip[1]));
  }
  for (const h of names.dns || []) if (!dnsSeen.has(String(h).toLowerCase())) return false;
  for (const a of names.ips || []) if (!ipSeen.has(addressKey(a))) return false;
  return true;
}
