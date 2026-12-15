// test/secure/edge.test.mjs — the SP-Shield edge in direct mode: HTTPS termination, HTTP proxying and a WebSocket
// upgrade passed through as raw bytes to an ordinary HTTP origin.
//
// WFP mode is covered by native/sp-shield/e2e.mjs (it needs the Rust sidecar and its DLL); this test keeps the proxy
// itself honest without that dependency.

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

import { startServer } from '../../server/index.js';
import { PROTOCOL_VERSION } from '../../shared/constants.js';

const ROOT = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const NODE = process.execPath;

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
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

async function startEdge(env) {
  const child = spawn(NODE, [path.join(ROOT, 'scripts', 'shield-edge.mjs')], {
    cwd: ROOT,
    env: { ...process.env, ...env, SP_TLS_DIR: env.SP_TLS_DIR },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let output = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (d) => { output += d; });
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`edge did not start: ${output}`)), 15_000);
    child.stdout.on('data', (d) => {
      output += d;
      const m = /HTTPS\/WSS: https:\/\/[^:]+:(\d+)/.exec(output);
      if (m) { clearTimeout(timer); resolve(Number(m[1])); }
    });
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`edge exited ${code}: ${output}`)); });
  });
  return { child, port, output: () => output };
}

test('edge: HTTPS proxy, HSTS and a wss upgrade through to the plain origin', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-edge-'));
  const origin = await startServer({ port: 0, host: '127.0.0.1', quiet: true, tls: { enabled: false }, assetIndex: false, studio: false, versions: { enabled: [] }, seal: false });
  const edgePort = await freePort();
  const edge = await startEdge({
    SP_EDGE_PORT: String(edgePort), SP_EDGE_HOST: '127.0.0.1', SP_EDGE_TUNNEL: 'direct',
    SP_EDGE_ORIGIN: `http://127.0.0.1:${origin.port}`, SP_TLS_DIR: dir,
  });
  t.after(async () => {
    edge.child.kill();
    await origin.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const health = await httpsGet(edgePort, '/healthz');
  assert.equal(health.status, 200);
  assert.equal(health.headers['strict-transport-security'], 'max-age=15552000');
  assert.equal(JSON.parse(health.body.toString('utf8')).ok, true);

  // The origin sees the forwarded client, not the edge's loopback peer.
  const ws = new WebSocket(`wss://127.0.0.1:${edgePort}/ws`, { rejectUnauthorized: false });
  t.after(() => ws.close());
  const welcome = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`welcome timeout: ${edge.output()}`)), 8000);
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', rid: 1, name: 'edge-test', version: PROTOCOL_VERSION })));
    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      const msg = JSON.parse(data.toString('utf8'));
      if (msg.t === 'welcome') { clearTimeout(timer); resolve(msg); }
      if (msg.t === 'error') { clearTimeout(timer); reject(new Error(`${msg.code}: ${msg.detail || msg.msg}`)); }
    });
    ws.on('error', reject);
  });
  assert.equal(welcome.name, 'edge-test');
  assert.equal(welcome.seal, undefined, 'the origin had seal off, so nothing is advertised');
});
