// test/secure/wfp-edge.test.mjs — the full cross-machine topology on one host:
//
//   https client → edge gateway → sp-shield client → WFP tunnel → sp-shield serve → plain-HTTP origin
//
// Needs the Rust sidecar (native/sp-shield/bin/sp-shield.exe) and its wfp.dll; skipped elsewhere. The sidecar's own
// e2e.mjs covers throughput/reconnect; this test proves the gateway and the tunnel compose (and that the origin's
// /healthz is reachable through the encrypted hop).

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

import { startServer } from '../../server/index.js';
import { PROTOCOL_VERSION } from '../../shared/constants.js';

const ROOT = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const BIN = path.join(ROOT, 'native', 'sp-shield', 'bin', process.platform === 'win32' ? 'sp-shield.exe' : 'sp-shield');
const AVAILABLE = process.platform === 'win32' && fs.existsSync(BIN) && fs.existsSync(path.join(path.dirname(BIN), 'wfp.dll'));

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

test('wfp edge: https → gateway → WFP tunnel → plain origin', { skip: !AVAILABLE && 'sp-shield.exe / wfp.dll not built', timeout: 90_000 }, async (t) => {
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
      SP_EDGE_PORT: String(edgePort), SP_EDGE_HOST: '127.0.0.1', SP_EDGE_TUNNEL: 'wfp',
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
  const ws = new WebSocket(`wss://127.0.0.1:${edgePort}/ws`, { rejectUnauthorized: false });
  t.after(() => ws.close());
  const welcome = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`welcome timeout: ${edgeOut}`)), 10_000);
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', rid: 1, name: 'wfp-edge', version: PROTOCOL_VERSION })));
    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      const msg = JSON.parse(data.toString('utf8'));
      if (msg.t === 'welcome') { clearTimeout(timer); resolve(msg); }
      if (msg.t === 'error') { clearTimeout(timer); reject(new Error(`${msg.code}: ${msg.detail || msg.msg}`)); }
    });
    ws.on('error', reject);
  });
  assert.equal(welcome.name, 'wfp-edge');
  assert.equal(welcome.seal?.v, 1);
});
