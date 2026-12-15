// test/secure/wfp-edge.test.mjs — WFP v0.7.0 encrypted tunnel & edge gateway tests:
//
// 1. Pure Node.js WFP (always runs, offline, zero native binaries required):
//    - RFC 7693 BLAKE2s-256 + DerivArray keygen / verification / tamper rejection
//    - https → edge gateway → pure-Node WFP client/serve → plain HTTP origin + wss:// SP-Seal
//    - startWfpGame() (the `only WFP+SPC` launcher path) with pure-Node WFP
// 2. Native Rust+C++ sidecar (skipped when native/sp-shield/bin is not built):
//    - https → edge gateway → native sp-shield tunnel → plain HTTP origin
//    - Bidirectional wire interoperability: Node client ↔ native serve & native client ↔ Node serve

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

import { startEdge } from '../../scripts/shield-edge.mjs';
import { startServer } from '../../server/index.js';
import {
  blake2s256,
  generateServiceKey,
  issueDerivArray,
  keygenToDir,
  loadClientDerivFile,
  loadServerKeyFile,
  startWfpClient,
  startWfpServer,
  verifyDerivArray,
} from '../../server/secure/wfp.js';
import { PROTOCOL_VERSION } from '../../shared/constants.js';

const ROOT = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const LIB_NAME = process.platform === 'win32' ? 'wfp.dll' : process.platform === 'darwin' ? 'libwfp.dylib' : 'libwfp.so';
const BIN = path.join(ROOT, 'native', 'sp-shield', 'bin', process.platform === 'win32' ? 'sp-shield.exe' : 'sp-shield');
const AVAILABLE = fs.existsSync(BIN) && fs.existsSync(path.join(path.dirname(BIN), LIB_NAME));

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
  });
}

function run(args, opts = {}) {
  const child = spawn(BIN, args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, ...opts });
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.output = '';
  child.stdout.on('data', (d) => { child.output += d; });
  child.stderr.on('data', (d) => { child.output += d; });
  return child;
}

function waitForLine(child, pattern, timeoutMs = 15_000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout waiting for ${pattern}: ${child.output.slice(-800)}`)), timeoutMs);
    const check = () => {
      if (pattern.test(child.output)) { clearTimeout(timer); resolve(); }
    };
    child.stdout.on('data', check);
    child.stderr.on('data', check);
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`sidecar exited ${code}: ${child.output.slice(-800)}`)); });
    check();
  });
}

function httpsGet(port, urlPath) {
  return new Promise((resolve, reject) => {
    https.get({ host: '127.0.0.1', port, path: urlPath, rejectUnauthorized: false }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    }).on('error', reject);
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

async function wsHello(port) {
  const ws = new WebSocket(`wss://127.0.0.1:${port}/ws`, { rejectUnauthorized: false });
  try {
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('welcome timeout')), 10_000);
      ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', rid: 1, name: 'wfp-edge', version: PROTOCOL_VERSION })));
      ws.on('message', (data, isBinary) => {
        if (isBinary) return;
        const msg = JSON.parse(data.toString('utf8'));
        if (msg.t === 'welcome') { clearTimeout(timer); resolve(msg); }
        if (msg.t === 'error') { clearTimeout(timer); reject(new Error(`${msg.code}: ${msg.detail || msg.msg}`)); }
      });
      ws.on('error', reject);
    });
  } finally {
    ws.close();
  }
}

test('wfp node: RFC 7693 BLAKE2s-256 and DerivArray keygen/verify', async (t) => {
  assert.equal(
    blake2s256(Buffer.alloc(0)).toString('hex'),
    '69217a3079908094e11121d042354a7c1f55b6482ca1a51e1b250dfd1ed0eef9',
  );
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-wfp-keys-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const keys = keygenToDir(dir, 7n);
  const sk = loadServerKeyFile(keys.serverKeyPath);
  const deriv = loadClientDerivFile(keys.clientDerivPath);
  assert.equal(deriv.clientId, 7n);
  assert.equal(verifyDerivArray(deriv.lanes, deriv.clientId, sk), true);
  assert.equal(verifyDerivArray(deriv.lanes, 8n, sk), false);

  const tampered = [...deriv.lanes];
  tampered[2] ^= 1n;
  assert.equal(verifyDerivArray(tampered, deriv.clientId, sk), false);

  const otherKey = generateServiceKey();
  const otherDeriv = issueDerivArray(otherKey, 7n);
  assert.equal(verifyDerivArray(otherDeriv.lanes, 7n, sk), false);
});

test('wfp edge (pure Node, offline): https → gateway → Node WFP tunnel → plain origin + wss', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-wfp-node-'));
  const tlsDir = path.join(dir, 'tls');
  const keysDir = path.join(dir, 'keys');
  const origin = await startServer({
    port: 0, host: '127.0.0.1', quiet: true, tls: { enabled: false }, assetIndex: false, studio: false,
    versions: { enabled: [] }, seal: true,
  });
  const keys = keygenToDir(keysDir, 1n);
  const wfpSrv = await startWfpServer({ listen: '127.0.0.1:0', serviceKey: keys.serviceKey });
  const edge = await startEdge({
    port: 0,
    host: '127.0.0.1',
    mode: 'wfp',
    impl: 'node',
    wfpServer: wfpSrv.addr,
    deriv: keys.clientDerivPath,
    target: `127.0.0.1:${origin.port}`,
    tlsOptions: { dir: tlsDir },
  });

  t.after(async () => {
    await edge.close();
    await wfpSrv.close();
    await origin.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  const health = await httpsGet(edge.port, '/healthz');
  assert.equal(health.status, 200);
  assert.equal(health.headers['x-sp-transport'], 'https+wfp');
  const report = JSON.parse(health.body.toString('utf8'));
  assert.equal(report.ok, true);
  assert.equal(report.secure.tls, false);
  assert.equal(report.secure.seal.enabled, true);

  const welcome = await wsHello(edge.port);
  assert.equal(welcome.name, 'wfp-edge');
  assert.equal(welcome.seal?.v, 1);
});

test('wfp edge (pure Node, co-located localDir): works without native binary', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-wfp-coloc-'));
  const origin = await startServer({
    port: 0, host: '127.0.0.1', quiet: true, tls: { enabled: false }, assetIndex: false, studio: false,
    versions: { enabled: [] }, seal: true,
  });
  const edge = await startEdge({
    port: 0,
    host: '127.0.0.1',
    mode: 'wfp',
    impl: 'node',
    localDir: path.join(dir, 'local'),
    target: `127.0.0.1:${origin.port}`,
    tlsOptions: { dir: path.join(dir, 'tls') },
  });

  t.after(async () => {
    await edge.close();
    await origin.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  const health = await httpsGet(edge.port, '/healthz');
  assert.equal(health.status, 200);
  assert.equal(health.headers['x-sp-transport'], 'https+wfp');
  const welcome = await wsHello(edge.port);
  assert.equal(welcome.seal?.v, 1);
});

test('wfp edge (native): https → gateway → WFP tunnel → plain origin', { skip: !AVAILABLE && 'sp-shield / wfp shared library not built', timeout: 90_000 }, async (t) => {
  // Under the repo, not os.tmpdir(): the sidecar is a separately spawned native process and the workspace is the one
  // directory the environment guarantees it may write (a temp dir owned by the test runner can be AppContainer-denied).
  const base = path.join(ROOT, '.cache');
  fs.mkdirSync(base, { recursive: true });
  const dir = fs.mkdtempSync(path.join(base, 'sp-wfp-edge-'));
  const tlsDir = path.join(dir, 'tls');
  const keysDir = path.join(dir, 'keys');
  const origin = await startServer({
    port: 0, host: '127.0.0.1', quiet: true, tls: { enabled: false }, assetIndex: false, studio: false,
    versions: { enabled: [] }, seal: true,
  });
  const wfpPort = await freePort();
  const edgePort = await freePort();

  const cleanup = [];
  t.after(async () => {
    for (const child of cleanup.reverse()) {
      try { child.kill(); } catch { /* ignore */ }
    }
    await new Promise((r) => setTimeout(r, 500));
    await origin.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  // keygen on the "origin" machine
  const keygen = run(['keygen', '--dir', keysDir]);
  cleanup.push(keygen);
  assert.equal(await new Promise((r) => keygen.once('exit', r)), 0, keygen.output);
  assert.ok(fs.existsSync(path.join(keysDir, 'wfp-server.key')));
  assert.ok(fs.existsSync(path.join(keysDir, 'wfp-client.deriv')));

  // WFP server in front of the plain-HTTP origin
  const serve = run(['serve', '--listen', `127.0.0.1:${wfpPort}`, '--key', path.join(keysDir, 'wfp-server.key')]);
  cleanup.push(serve);
  await waitForLine(serve, /serve ready/i);

  // Edge gateway: HTTPS on the public side, WFP on the upstream side
  const edge = spawn(process.execPath, [path.join(ROOT, 'scripts', 'shield-edge.mjs')], {
    cwd: ROOT,
    env: {
      ...process.env,
      SP_EDGE_PORT: String(edgePort), SP_EDGE_HOST: '127.0.0.1', SP_EDGE_TUNNEL: 'wfp', SP_WFP_IMPL: 'native',
      SP_WFP_SERVER: `127.0.0.1:${wfpPort}`, SP_WFP_DERIV: path.join(keysDir, 'wfp-client.deriv'),
      SP_EDGE_TARGET: `127.0.0.1:${origin.port}`, SP_WFP_BIN: BIN, SP_TLS_DIR: tlsDir,
    },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  cleanup.push(edge);
  let edgeOut = '';
  edge.stdout.setEncoding('utf8');
  edge.stderr.setEncoding('utf8');
  edge.stderr.on('data', (d) => { edgeOut += d; });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`edge timeout: ${edgeOut}`)), 20_000);
    edge.stdout.on('data', (d) => {
      edgeOut += d;
      if (/HTTPS\/WSS: https/.test(edgeOut)) { clearTimeout(timer); resolve(); }
    });
    edge.once('exit', (code) => { clearTimeout(timer); reject(new Error(`edge exited ${code}: ${edgeOut}`)); });
  });

  const health = await httpsGet(edgePort, '/healthz');
  assert.equal(health.status, 200, edgeOut.slice(-800));
  const report = JSON.parse(health.body.toString('utf8'));
  assert.equal(report.ok, true);
  assert.equal(report.secure.tls, false, 'the origin is plain HTTP behind the tunnel');
  assert.equal(report.secure.seal.enabled, true);

  // The WebSocket handshake crosses the same WFP stream (upgrade is tunnelled as raw bytes).
  const welcome = await wsHello(edgePort);
  assert.equal(welcome.name, 'wfp-edge');
  assert.equal(welcome.seal?.v, 1);
});

test('wfp interop: pure Node.js WFP and native sp-shield interoperate bidirectionally', { skip: !AVAILABLE && 'sp-shield / wfp shared library not built', timeout: 60_000 }, async (t) => {
  const base = path.join(ROOT, '.cache');
  fs.mkdirSync(base, { recursive: true });
  const dir = fs.mkdtempSync(path.join(base, 'sp-wfp-interop-'));
  const origin = http.createServer((req, res) => { res.end(`interop:${req.url}`); });
  await new Promise((resolve) => origin.listen(0, '127.0.0.1', resolve));
  const originPort = origin.address().port;

  const cleanup = [];
  t.after(async () => {
    for (const c of cleanup.reverse()) {
      try { c.kill(); } catch { /* ignore */ }
    }
    await new Promise((r) => setTimeout(r, 300));
    await new Promise((r) => origin.close(r));
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  const keys = keygenToDir(dir, 11n);

  // Direction 1: Node client → native serve
  const nServe = run(['serve', '--listen', '127.0.0.1:0', '--key', keys.serverKeyPath]);
  cleanup.push(nServe);
  await waitForLine(nServe, /serve ready 127\.0\.0\.1:(\d+)/);
  const nServeAddr = /serve ready (127\.0\.0\.1:\d+)/.exec(nServe.output)[1];

  const nodeCli = await startWfpClient({
    server: nServeAddr,
    deriv: loadClientDerivFile(keys.clientDerivPath),
    local: '127.0.0.1:0',
    target: `127.0.0.1:${originPort}`,
  });
  try {
    const res1 = await httpGet(nodeCli.port, '/node-to-native');
    assert.equal(res1.status, 200);
    assert.equal(res1.body.toString('utf8'), 'interop:/node-to-native');
  } finally {
    await nodeCli.close();
  }

  // Direction 2: native client → Node serve
  const nodeSrv = await startWfpServer({ listen: '127.0.0.1:0', serviceKey: loadServerKeyFile(keys.serverKeyPath) });
  try {
    const nClient = run(['client', '--server', nodeSrv.addr, '--deriv', keys.clientDerivPath, '--local', '127.0.0.1:0', '--target', `127.0.0.1:${originPort}`]);
    cleanup.push(nClient);
    await waitForLine(nClient, /client ready 127\.0\.0\.1:(\d+)/);
    const nClientPort = Number(/client ready 127\.0\.0\.1:(\d+)/.exec(nClient.output)[1]);

    const res2 = await httpGet(nClientPort, '/native-to-node');
    assert.equal(res2.status, 200);
    assert.equal(res2.body.toString('utf8'), 'interop:/native-to-node');
  } finally {
    await nodeSrv.close();
  }
});
