// server/secure/tls.js — HTTPS/WSS for Stronghold-Protocol (SP-Shield, stage 1).
//
// Before this module the game server only ever spoke plain HTTP: TLS was the job of a reverse proxy or a cloudflared
// tunnel (docs/DEPLOY.md §2.4). That split is what the "从 http 转发到 https 转发" work removes — the server itself
// can now terminate TLS, so the LAN URL a host shares is https:// from the first byte, and the WebSocket is wss://
// (public/js/net.js defaultWsUrl already derives it from location.protocol).
//
// Modes (SP_TLS):
//   on    — HTTPS, minting a local CA + leaf on first start if needed (the default: a start script gets https/wss, not
//           plain http, and the browser is opened on https://);
//   off   — plain HTTP, exactly as before (a reverse proxy / tunnel terminates TLS in front — set this for those);
//   auto  — HTTPS only when a certificate is configured or was already minted (never mints one behind your back).
//
// Certificates (SP_TLS_CERT / SP_TLS_KEY take precedence and are never touched):
//   .sp-shield/tls/{ca.pem,ca-key.pem,cert.pem,key.pem,meta.json} — a local P-256 CA (10 years) plus a ≤397-day leaf
//   whose SANs cover localhost, 127.0.0.1, ::1, the host name, every non-internal interface address and SP_TLS_HOSTS.
//   The CA is only re-minted when it is about to expire; a moved machine or a new LAN address only re-mints the leaf,
//   so a trust-store install survives. `ca.pem` is served at /sp-shield-ca.crt for the one-time install.
//
// HTTP → HTTPS: SP_TLS_REDIRECT_PORT (e.g. 3080) starts a second, plain listener that answers 308 to the https URL
// (old bookmarks keep working). It is off by default and refuses to guess a port.
//
// TLS settings: TLS 1.2 minimum (TLS 1.3 preferred), session tickets rotated per process, 10-minute session cache,
// no client certificates. The HTTPS response wrapper adds HSTS (180 days) — but only when the connection really is TLS:
// behind a terminating proxy the header must come from the proxy, never from here (SP_TLS=off in that deployment).

import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { ROOT } from '../http/config.js';
import { createCertificate, coversNames, localNames, toPem } from './x509.js';

/** SP_TLS values. */
export const TLS_MODES = Object.freeze(['off', 'auto', 'on']);

/** HSTS lifetime used on real TLS responses (180 days). */
export const HSTS_VALUE = 'max-age=15552000';

/** Re-mint the leaf when it expires within this window. */
export const RENEW_BEFORE_MS = 30 * 86_400_000;

/** Where the CA certificate can be downloaded for the one-time trust install. */
export const CA_DOWNLOAD_PATH = '/sp-shield-ca.crt';

const noopLog = { info() {}, warn() {}, error() {}, debug() {} };

function boolEnv(value) {
  const v = String(value ?? '').trim().toLowerCase();
  if (['1', 'on', 'true', 'yes'].includes(v)) return true;
  if (['0', 'off', 'false', 'no'].includes(v)) return false;
  return null;
}

/**
 * Certificate settings out of startServer()'s `tls` option and the environment.
 * @param {{ enabled?: boolean | 'auto' | 'on' | 'off', cert?: string, key?: string, dir?: string,
 *   hosts?: string[], redirectPort?: number | null, ca?: string }} [opts]
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {{ mode: 'off'|'auto'|'on', enabled: boolean, explicitCert: boolean,
 *   dir: string, hosts: string[], redirectPort: number, envCert: string | null, envKey: string | null }}
 */
export function tlsSettingsFrom(opts = {}, env = process.env) {
  let mode = String(env.SP_TLS ?? 'on').trim().toLowerCase();
  if (!TLS_MODES.includes(mode)) mode = 'on';
  if (opts.enabled === true || opts.enabled === 'on') mode = 'on';
  else if (opts.enabled === false || opts.enabled === 'off') mode = 'off';
  else if (typeof opts.enabled === 'string' && TLS_MODES.includes(opts.enabled)) mode = opts.enabled;

  const envCert = opts.cert || env.SP_TLS_CERT || null;
  const envKey = opts.key || env.SP_TLS_KEY || null;
  const explicitCert = !!(envCert && envKey);

  const hosts = [
    ...String(opts.hosts?.join?.(',') ?? env.SP_TLS_HOSTS ?? '').split(/[,\s]+/),
  ].map((s) => s.trim()).filter(Boolean);

  const rawRedirect = opts.redirectPort ?? (env.SP_TLS_REDIRECT_PORT ?? env.SP_HTTP_PORT ?? '');
  let redirectPort = 0;
  if (rawRedirect !== '' && rawRedirect != null && String(rawRedirect).trim().toLowerCase() !== 'off') {
    const n = Number(rawRedirect);
    if (Number.isInteger(n) && n >= 0 && n <= 65535) redirectPort = n;
  }

  const dir = path.resolve(opts.dir || env.SP_TLS_DIR || path.join(ROOT, '.sp-shield', 'tls'));
  const configured = mode === 'on' || (mode === 'auto' && (explicitCert || fs.existsSync(path.join(dir, 'cert.pem'))));
  return { mode, enabled: mode === 'on' || configured, explicitCert, dir, hosts, redirectPort, envCert, envKey };
}

/** Atomic file write (tmp + rename) with restrictive permissions on the keys. */
function writeFileAtomic(file, data, mode = 0o600) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data, { mode });
  try { fs.chmodSync(tmp, mode); } catch { /* Windows ignores the mode */ }
  fs.renameSync(tmp, file);
}

/** Read a text file, or null. */
function readIfPresent(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch { return null; }
}

/** PEM of the file at `ca.pem`, or (for an explicit SP_TLS_CERT) the configured CA chain. */
function loadCaChain(dir, explicit) {
  if (explicit) return null;
  return readIfPresent(path.join(dir, 'ca.pem'));
}

/**
 * Load the local CA/leaf pair, minting whatever is missing or stale. Synchronous: it runs once during boot.
 * @param {{ dir: string, hosts?: string[], log?: object, now?: number, force?: boolean, interfaces?: object }} opts
 * @returns {{ cert: string, key: string, ca: string | null, certPath: string, keyPath: string, caPath: string,
 *   fingerprint: string, names: { dns: string[], ips: string[] }, notAfter: string, mintedCa: boolean, mintedLeaf: boolean }}
 */
export function ensureLocalCertificate({ dir, hosts = [], log = noopLog, now = Date.now(), force = false, interfaces = null }) {
  const paths = {
    caCert: path.join(dir, 'ca.pem'),
    caKey: path.join(dir, 'ca-key.pem'),
    cert: path.join(dir, 'cert.pem'),
    key: path.join(dir, 'key.pem'),
    meta: path.join(dir, 'meta.json'),
  };
  const names = localNames({ extra: hosts, interfaces });
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

  const meta = (() => { try { return JSON.parse(readIfPresent(paths.meta) || 'null'); } catch { return null; } })();
  let caCertPem = force ? null : readIfPresent(paths.caCert);
  let caKeyPem = force ? null : readIfPresent(paths.caKey);
  let mintedCa = false;

  const caUsable = caCertPem && caKeyPem && (() => {
    try {
      const x = new crypto.X509Certificate(caCertPem);
      return new Date(x.validTo).getTime() - now > RENEW_BEFORE_MS * 4;
    } catch { return false; }
  })();

  if (!caUsable) {
    const keys = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const ca = createCertificate({
      subject: { commonName: 'Stronghold-Protocol SP-Shield Local CA', organization: 'Stronghold-Protocol' },
      issuer: { commonName: 'Stronghold-Protocol SP-Shield Local CA', organization: 'Stronghold-Protocol' },
      publicKey: keys.publicKey,
      signingKey: keys.privateKey,
      ca: true,
      dns: ['localhost'],
      ips: ['127.0.0.1', '::1'],
    });
    caCertPem = ca.pem;
    caKeyPem = keys.privateKey.export({ type: 'pkcs8', format: 'pem' });
    writeFileAtomic(paths.caCert, caCertPem, 0o644);
    writeFileAtomic(paths.caKey, caKeyPem, 0o600);
    mintedCa = true;
    log.warn(`[tls] minted a local CA at ${paths.caCert} — install it once (Windows: certutil -addstore -user Root "${paths.caCert}")`);
  }

  const caX = new crypto.X509Certificate(caCertPem);
  const caKey = crypto.createPrivateKey(caKeyPem);
  const caKeyId = crypto.createHash('sha1').update(caX.publicKey.export({ type: 'spki', format: 'der' })).digest();

  let certPem = force ? null : readIfPresent(paths.cert);
  let leafKeyPem = force ? null : readIfPresent(paths.key);
  let mintedLeaf = false;
  const leafUsable = certPem && leafKeyPem && (() => {
    try {
      const x = new crypto.X509Certificate(certPem);
      if (new Date(x.validTo).getTime() - now < RENEW_BEFORE_MS) return false;
      // Only reuse a leaf this CA signed: an unknown cert.pem (or one from another directory) must not be served.
      if (x.checkIssued(caX) === false) return false;
      return coversNames(x, names);
    } catch { return false; }
  })();

  if (!leafUsable) {
    const keys = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const leaf = createCertificate({
      subject: { commonName: names.dns[0] || 'localhost', organization: 'Stronghold-Protocol' },
      issuer: { commonName: 'Stronghold-Protocol SP-Shield Local CA', organization: 'Stronghold-Protocol' },
      publicKey: keys.publicKey,
      signingKey: caKey,
      dns: names.dns,
      ips: names.ips,
      issuerKeyId: caKeyId,
    });
    certPem = leaf.pem;
    leafKeyPem = keys.privateKey.export({ type: 'pkcs8', format: 'pem' });
    mintedLeaf = true;
    if (!mintedCa) log.info(`[tls] minted a leaf for ${[...names.dns, ...names.ips].join(', ')}`);
  }

  if (mintedLeaf) {
    writeFileAtomic(paths.cert, certPem, 0o644);
    writeFileAtomic(paths.key, leafKeyPem, 0o600);
  }
  const leafX = new crypto.X509Certificate(certPem);
  const record = {
    version: 1,
    names,
    created: meta?.created ?? new Date(now).toISOString(),
    leafNotAfter: leafX.validTo,
    caNotAfter: caX.validTo,
    fingerprint256: leafX.fingerprint256,
    caFingerprint256: caX.fingerprint256,
  };
  if (mintedCa || mintedLeaf || !meta) writeFileAtomic(paths.meta, `${JSON.stringify(record, null, 2)}\n`, 0o644);

  try { fs.chmodSync(paths.caKey, 0o600); fs.chmodSync(paths.key, 0o600); } catch { /* Windows */ }
  return {
    cert: certPem,
    key: leafKeyPem,
    ca: caCertPem,
    certPath: paths.cert,
    keyPath: paths.key,
    caPath: paths.caCert,
    fingerprint: leafX.fingerprint256,
    names,
    notAfter: leafX.validTo,
    mintedCa,
    mintedLeaf,
  };
}

/**
 * Resolve everything startServer() needs, or null when TLS is off. Generates a certificate only in mode `on`
 * (or when startServer() explicitly asked for one with `tls: { enabled: true }`).
 * @param {{ log?: object, env?: NodeJS.ProcessEnv, tls?: object, now?: number, interfaces?: object }} [opts]
 */
export function resolveTls({ log = noopLog, env = process.env, tls = {}, now = Date.now(), interfaces = null } = {}) {
  const settings = tlsSettingsFrom(tls, env);
  if (!settings.enabled && settings.mode !== 'on') return { enabled: false, settings, info: null };

  let material;
  if (settings.explicitCert) {
    let cert;
    let key;
    try {
      cert = fs.readFileSync(settings.envCert, 'utf8');
      key = fs.readFileSync(settings.envKey, 'utf8');
    } catch (e) {
      throw new Error(`SP_TLS_CERT / SP_TLS_KEY cannot be read: ${e.message}`);
    }
    const x = new crypto.X509Certificate(cert);
    material = {
      cert, key, ca: loadCaChain(settings.dir, true),
      certPath: path.resolve(settings.envCert), keyPath: path.resolve(settings.envKey), caPath: null,
      fingerprint: x.fingerprint256, names: null, notAfter: x.validTo, mintedCa: false, mintedLeaf: false,
    };
    log.info(`[tls] using the configured certificate ${material.certPath} (expires ${x.validTo})`);
  } else {
    if (settings.mode === 'auto' && !fs.existsSync(path.join(settings.dir, 'cert.pem'))) {
      return { enabled: false, settings, info: null };
    }
    material = ensureLocalCertificate({
      dir: settings.dir, hosts: settings.hosts, log, now, interfaces,
      force: tls.regenerate === true,
    });
    log.info(`[tls] HTTPS on, certificate ${material.certPath} (${material.names.dns.concat(material.names.ips).join(', ')})`);
  }
  return {
    enabled: true,
    settings,
    info: {
      ...material,
      mode: settings.mode,
      selfSigned: !settings.explicitCert,
      hsts: HSTS_VALUE,
      caDownloadPath: material.ca ? CA_DOWNLOAD_PATH : null,
    },
  };
}

/**
 * `https.createServer()` options. TLS 1.2 is the floor (some LAN browsers/TVs still fail 1.3); 1.3 is preferred
 * automatically. Ticket keys are random per process, so a restart invalidates resumption — a 1-RTT reconnect beats a
 * cross-restart ticket, and the reconnect token in sessionStorage keeps the session itself.
 */
export function createTlsServerOptions(info, { ticketKeys = crypto.randomBytes(48) } = {}) {
  if (!info?.cert || !info?.key) throw new Error('TLS info needs cert and key');
  return {
    cert: info.cert,
    key: info.key,
    minVersion: 'TLSv1.2',
    maxVersion: 'TLSv1.3',
    honorCipherOrder: true,
    sessionTimeout: 10 * 60_000,
    ticketKeys,
    ALPNProtocols: ['http/1.1'],
  };
}

/** Strip a port from a Host header, keeping IPv6 brackets. */
export function hostWithoutPort(hostHeader, fallback = 'localhost') {
  const raw = String(hostHeader || '').trim() || fallback;
  if (raw.startsWith('[')) {
    const end = raw.indexOf(']');
    return end > 0 ? raw.slice(0, end + 1) : raw;
  }
  const colon = raw.lastIndexOf(':');
  return colon > 0 && /^\d+$/.test(raw.slice(colon + 1)) ? raw.slice(0, colon) : raw;
}

/**
 * The plain-HTTP listener that sends every request to the HTTPS origin with 308 (method and body preserved).
 * @param {{ port: number, host?: string, httpsPort: number, log?: object, hostName?: string }} opts
 * @returns {http.Server}
 */
export function createRedirectServer({ port, host = '0.0.0.0', httpsPort, log = noopLog, hostName = 'localhost' }) {
  const targetPort = Number(httpsPort) === 443 ? '' : `:${httpsPort}`;
  const server = http.createServer((req, res) => {
    const hostname = hostWithoutPort(req.headers.host, hostName);
    const location = `https://${hostname}${targetPort}${req.url || '/'}`;
    res.statusCode = 308;
    res.setHeader('Location', location);
    res.setHeader('Connection', 'close');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    // A proxy that already terminated TLS would loop forever on itself; say so instead of redirecting.
    if (String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https') {
      res.statusCode = 400;
      res.end('this listener only redirects http to https\n');
      return;
    }
    res.end(`Moved Permanently: ${location}\n`);
  });
  server.on('clientError', (err, socket) => {
    if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    void err;
  });
  server.on('error', (e) => log.error(`[tls] redirect listener :${port} failed`, e));
  return server;
}

/** One-line human hint for trusting the local CA. */
export function trustHint(caPath) {
  if (!caPath) return '';
  return process.platform === 'win32'
    ? `certutil -addstore -user Root "${caPath}"`
    : process.platform === 'darwin'
      ? `sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain "${caPath}"`
      : `sudo cp "${caPath}" /usr/local/share/ca-certificates/sp-shield.crt && sudo update-ca-certificates`;
}

/** Re-export for callers that only need the PEM helper. */
export { toPem };
