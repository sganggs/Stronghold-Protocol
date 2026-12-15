// test/secure/tls.test.mjs — HTTPS/WSS, HSTS, the CA download and the HTTP→HTTPS redirect (server/secure/tls.js).
//
// `node --test test/secure/` runs these. Every test binds an ephemeral port and a temporary certificate directory, so
// a checkout's .sp-shield/ is never touched and two test files can run in parallel.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import WebSocket from 'ws';

import { ensureLocalCertificate, resolveTls, createRedirectServer, HSTS_VALUE } from '../../server/secure/tls.js';
import { coversNames, localNames } from '../../server/secure/x509.js';
import { PROTOCOL_VERSION } from '../../shared/constants.js';
import { startServer } from '../../server/index.js';

const tmpDirs = [];
function tempDir(prefix = 'sp-tls-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}
test.after(() => { for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true }); });

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
  });
}

function httpsGet(port, urlPath) {
  return new Promise((resolve, reject) => {
    const req = https.get({ host: '127.0.0.1', port, path: urlPath, rejectUnauthorized: false }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
  });
}

function httpGet(port, urlPath) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: urlPath }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    }).on('error', reject);
  });
}

/** Start a quiet TLS server with its own certificate directory and asset index off. */
async function tlsServer(extra = {}) {
  const dir = extra.dir || tempDir();
  const redirectPort = extra.redirectPort;
  const srv = await startServer({
    port: 0, host: '127.0.0.1', quiet: true, tls: { enabled: true, dir, redirectPort },
    assetIndex: false, studio: false, versions: { enabled: [] }, ...extra.options,
  });
  return { srv, dir, redirectPort };
}

test('x509: a leaf covers localhost, loopback, LAN addresses and extra hosts', () => {
  const dir = tempDir();
  const material = ensureLocalCertificate({ dir, hosts: ['game.example.test', '10.9.8.7'] });
  const cert = new crypto.X509Certificate(material.cert);
  assert.equal(cert.ca, false);
  assert.match(cert.subjectAltName, /DNS:localhost/);
  assert.match(cert.subjectAltName, /IP Address:127\.0\.0\.1/);
  assert.match(cert.subjectAltName, /DNS:game\.example\.test/);
  assert.match(cert.subjectAltName, /IP Address:10\.9\.8\.7/);
  assert.equal(coversNames(cert, localNames({ extra: ['game.example.test', '10.9.8.7'] })), true);
  // The leaf is signed by the local CA.
  const ca = new crypto.X509Certificate(fs.readFileSync(path.join(dir, 'ca.pem'), 'utf8'));
  assert.equal(cert.checkIssued(ca), true);
  assert.equal(cert.verify(ca.publicKey), true);
});

test('x509: the CA is kept across restarts, the leaf only re-mints when names change', () => {
  const dir = tempDir();
  const first = ensureLocalCertificate({ dir });
  const second = ensureLocalCertificate({ dir });
  assert.equal(first.mintedCa, true);
  assert.equal(second.mintedCa, false);
  assert.equal(second.mintedLeaf, false);
  assert.equal(first.caPath, second.caPath);
  const caFingerprint = new crypto.X509Certificate(first.ca).fingerprint256;
  assert.equal(new crypto.X509Certificate(second.ca).fingerprint256, caFingerprint);
  // A new name (a new LAN address, a new SP_TLS_HOSTS entry) only re-mints the leaf.
  const third = ensureLocalCertificate({ dir, hosts: ['new-host.example.test'] });
  assert.equal(third.mintedCa, false);
  assert.equal(third.mintedLeaf, true);
  assert.match(new crypto.X509Certificate(third.cert).subjectAltName, /DNS:new-host\.example\.test/);
  assert.equal(new crypto.X509Certificate(third.ca).fingerprint256, caFingerprint);
});

test('tls: mode auto is off without a certificate and on after one exists', () => {
  const dir = tempDir();
  const off = resolveTls({ tls: { enabled: 'auto', dir } });
  assert.equal(off.enabled, false);
  ensureLocalCertificate({ dir });
  const on = resolveTls({ tls: { enabled: 'auto', dir } });
  assert.equal(on.enabled, true);
  assert.equal(on.info.selfSigned, true);
});

test('https: /healthz, HSTS and the CA download', async (t) => {
  const { srv } = await tlsServer();
  t.after(() => srv.close());
  assert.match(srv.url, /^https:\/\//);

  const health = await httpsGet(srv.port, '/healthz');
  assert.equal(health.status, 200);
  assert.equal(health.headers['strict-transport-security'], HSTS_VALUE);
  const report = JSON.parse(health.body.toString('utf8'));
  assert.equal(report.secure.tls, true);
  assert.equal(report.secure.selfSigned, true);
  assert.match(report.secure.fingerprint, /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
  for (const key of Object.keys(report.secure)) assert.doesNotMatch(key, /key|pem/i);

  const ca = await httpsGet(srv.port, '/sp-shield-ca.crt');
  assert.equal(ca.status, 200);
  assert.equal(ca.headers['content-type'], 'application/x-x509-ca-cert');
  assert.match(ca.body.toString('utf8'), /BEGIN CERTIFICATE/);
});

test('wss: an HTTPS server upgrades /ws and answers welcome', async (t) => {
  const { srv } = await tlsServer();
  t.after(() => srv.close());
  const ws = new WebSocket(`wss://127.0.0.1:${srv.port}/ws`, { rejectUnauthorized: false });
  t.after(() => ws.close());
  const welcome = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('welcome timeout')), 5000);
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', rid: 1, name: 'wss-test', version: PROTOCOL_VERSION })));
    ws.on('message', (data) => {
      const msg = JSON.parse(data.toString('utf8'));
      if (msg.t === 'welcome') { clearTimeout(timer); resolve(msg); }
      if (msg.t === 'error') { clearTimeout(timer); reject(new Error(`${msg.code}: ${msg.detail || msg.msg}`)); }
    });
    ws.on('error', reject);
  });
  assert.equal(welcome.t, 'welcome');
  assert.equal(welcome.name, 'wss-test');
});

test('redirect: plain HTTP gets 308 to the HTTPS origin, path and query preserved', async (t) => {
  const port = await freePort();
  const { srv } = await tlsServer({ redirectPort: port });
  t.after(() => srv.close());
  const res = await httpGet(port, '/healthz?traffic=1');
  assert.equal(res.status, 308);
  assert.equal(res.headers.location, `https://127.0.0.1:${srv.port}/healthz?traffic=1`);
});

test('redirect: an HTTPS-forwarded request is refused instead of looping', async (t) => {
  const port = await freePort();
  const redirect = createRedirectServer({ port: 0, host: '127.0.0.1', httpsPort: 443, log: { error() {} } });
  t.after(() => new Promise((resolve) => { redirect.closeAllConnections?.(); redirect.close(resolve); }));
  await new Promise((resolve) => redirect.listen(0, '127.0.0.1', resolve));
  const actual = redirect.address().port;
  const res = await new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port: actual, path: '/', headers: { 'x-forwarded-proto': 'https' } }, (r) => {
      r.resume();
      resolve({ status: r.statusCode });
    });
    req.on('error', reject);
  });
  assert.equal(res.status, 400);
});

test('tls off: the server still speaks plain HTTP (the reverse-proxy deployment)', async (t) => {
  const srv = await startServer({ port: 0, host: '127.0.0.1', quiet: true, tls: { enabled: false }, assetIndex: false, studio: false, versions: { enabled: [] } });
  t.after(() => srv.close());
  assert.match(srv.url, /^http:\/\//);
  const health = await new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: srv.port, path: '/healthz' }, (res) => {
      let body = '';
      res.on('data', (d) => { body += d; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    }).on('error', reject);
  });
  assert.equal(health.status, 200);
  assert.equal(health.headers['strict-transport-security'], undefined);
  const report = JSON.parse(health.body);
  assert.equal(report.secure.tls, false, 'the report still says TLS is off');
  assert.equal(report.secure.seal.enabled, true, 'SP-Seal is independent of TLS');
});
