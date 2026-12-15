#!/usr/bin/env node
// scripts/shield-edge.mjs — the SP-Shield edge: HTTPS/WSS in front, WFP-encrypted link to the origin.
//
// This is the "从 http 转发到 https 转发" deployment in one process:
//
//   [browser] --HTTPS/WSS--> [this edge] --127.0.0.1:<local>--> [sp-shield client] ==WFP==> [sp-shield serve]
//                                                                                              |
//                                                                                        [origin node :3000]
//
// * The origin keeps serving plain HTTP on 127.0.0.1:3000 (unchanged `npm start`, `HOST=127.0.0.1`);
// * the edge terminates TLS with the local CA minted by server/secure/tls.js (or SP_TLS_CERT/KEY);
// * with SP_EDGE_TUNNEL=wfp the hop to the origin is the WFP tunnel (AES-256-GCM, multiplexed, rekeying), using the
//   native sp-shield sidecar when built or the built-in pure Node.js WFP engine (SP_WFP_IMPL=auto|native|node);
//   with SP_EDGE_TUNNEL=direct it is loopback TCP (one machine / tests);
// * WebSocket upgrades are tunnelled as raw bytes, so /ws is wss:// to the browser and ordinary HTTP/1.1 upstream.
//
// Environment:
//   SP_EDGE_PORT       listen port (default 3443)
//   SP_EDGE_HOST       bind address (default "::", dual stack; use 0.0.0.0 for IPv4 only)
//   SP_EDGE_REDIRECT   plain port that answers 308 to https (default off; e.g. 3080)
//   SP_EDGE_TUNNEL     direct | wfp (default direct)
//   SP_EDGE_ORIGIN     origin for direct mode (default http://127.0.0.1:3000)
//   SP_EDGE_TARGET     target the WFP server dials (default 127.0.0.1:3000)
//   SP_WFP_SERVER      WFP server address for wfp mode (required), e.g. game.example.com:9443
//   SP_WFP_DERIV       client DerivArray file (default .sp-shield/tunnel/wfp-client.deriv)
//   SP_WFP_IMPL        auto | native | node (default auto: use native sidecar if built, else pure Node.js WFP)
//   SP_WFP_BIN         sp-shield executable path (default native/sp-shield/bin/sp-shield[.exe])
//   SP_TLS / SP_TLS_DIR / SP_TLS_CERT / SP_TLS_KEY   as for the game server (server/secure/tls.js)
//
// Start the origin side once (on the machine that serves the game):
//   node native/sp-shield/build.mjs
//   bin\sp-shield.exe keygen --dir .sp-shield\tunnel
//   bin\sp-shield.exe serve --listen 0.0.0.0:9443 --key .sp-shield\tunnel\wfp-server.key
// Copy wfp-client.deriv to the edge machine, then:
//   SP_EDGE_TUNNEL=wfp SP_WFP_SERVER=<origin>:9443 npm run edge
//
// The edge is deliberately not a general proxy: only the origin host is reachable, and the WebSocket path and HTTP
// methods are passed through untouched. HSTS is answered here; the origin keeps SP_TLS=off and never sees TLS itself.

import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import process from 'node:process';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  resolveTls, createTlsServerOptions, createRedirectServer, HSTS_VALUE, CA_DOWNLOAD_PATH,
} from '../server/secure/tls.js';
import {
  keygenToDir, loadClientDerivFile, startWfpClient, startWfpServer,
} from '../server/secure/wfp.js';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const log = {
  info: (m) => console.log(`[edge] ${m}`),
  warn: (m) => console.warn(`[edge] ! ${m}`),
  error: (m, e) => console.error(`[edge] ERROR ${m}`, e || ''),
  debug: () => {},
};

const env = process.env;
const HOP_BY_HOP = new Set(['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer',
  'transfer-encoding', 'upgrade']);

function intEnv(name, fallback) {
  const n = Number(env[name]);
  return Number.isInteger(n) && n >= 0 && n <= 65535 ? n : fallback;
}

function parseOrigin(value) {
  const url = new URL(String(value || 'http://127.0.0.1:3000').includes('://') ? value : `http://${value}`);
  return { host: url.hostname.replace(/^\[|\]$/g, ''), port: Number(url.port) || 80, label: url.origin };
}

// ---------------------------------------------------------------------------------------------------
// WFP tunnel sidecar
// ---------------------------------------------------------------------------------------------------

function nativeLibName() {
  if (process.platform === 'win32') return 'wfp.dll';
  if (process.platform === 'darwin') return 'libwfp.dylib';
  return 'libwfp.so';
}

function defaultNativeBin() {
  return path.join(ROOT, 'native', 'sp-shield', 'bin', process.platform === 'win32' ? 'sp-shield.exe' : 'sp-shield');
}

function nativeAvailable(binPath) {
  const exe = path.resolve(binPath || defaultNativeBin());
  const lib = path.join(path.dirname(exe), nativeLibName());
  return fs.existsSync(exe) && fs.existsSync(lib);
}

class NodeTunnel {
  constructor() {
    this.srv = null;
    this.cli = null;
    this.dir = null;
    this.closing = false;
  }

  async start({ server, deriv, target, localDir }) {
    let clientDeriv;
    if (localDir) {
      fs.mkdirSync(localDir, { recursive: true, mode: 0o700 });
      this.dir = fs.mkdtempSync(path.join(localDir, 'run-'));
      const keys = keygenToDir(this.dir, 1n);
      this.srv = await startWfpServer({ listen: '127.0.0.1:0', serviceKey: keys.serviceKey });
      server = `127.0.0.1:${this.srv.port}`;
      clientDeriv = keys.deriv;
    } else {
      if (!server || !fs.existsSync(deriv)) {
        throw new Error('WFP requires SP_WFP_SERVER=<host:port> and a client .deriv file');
      }
      clientDeriv = loadClientDerivFile(deriv);
    }
    this.cli = await startWfpClient({
      server,
      deriv: clientDeriv,
      local: '127.0.0.1:0',
      target,
    });
    log.info(`WFP tunnel ready (node): 127.0.0.1:${this.cli.port} → ${server} → ${target}`);
    return { host: '127.0.0.1', port: this.cli.port, label: `wfp:${server}→${target}` };
  }

  async stop() {
    if (this.closing) return;
    this.closing = true;
    try { await this.cli?.close(); } catch { /* ignore */ }
    try { await this.srv?.close(); } catch { /* ignore */ }
    if (this.dir) {
      try { fs.rmSync(this.dir, { recursive: true, force: true, maxRetries: 3 }); }
      catch (err) { log.warn(`清理临时目录失败：${err.message}`); }
    }
  }
}

class Tunnel {
  constructor(bin, onFailure) {
    this.exe = path.resolve(bin || env.SP_WFP_BIN || defaultNativeBin());
    if (!fs.existsSync(this.exe)) throw new Error(`WFP 边车不存在：${this.exe}（运行 npm run native:wfp，或使用 SP_WFP_IMPL=node）`);
    this.children = new Set();
    this.onFailure = onFailure;
    this.onExit = () => this.stop();
    process.once('exit', this.onExit);
  }

  // Let the OS reserve each loopback port until the sidecar exits. Read the actual address from its ready line.
  async spawnReady(role, args) {
    const child = spawn(this.exe, [role, ...args], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
      cwd: this.dir ? path.dirname(this.dir) : process.cwd() });
    this.children.add(child);
    const ready = new RegExp(`${role} ready 127\\.0\\.0\\.1:(\\d+)\\r?\\n`);
    return new Promise((resolve, reject) => {
      let buffered = '', started = false;
      const timer = setTimeout(() => reject(new Error(`WFP ${role} 启动超时`)), 15_000);
      child.stdout.setEncoding('utf8').on('data', chunk => {
        if (started) return;
        buffered = (buffered + chunk).slice(-4096);
        const match = ready.exec(buffered);
        if (!match) return;
        clearTimeout(timer);
        if (!Number(match[1])) return reject(new Error(`WFP ${role} 未能分配本机端口`));
        started = true;
        resolve(Number(match[1]));
      });
      child.stderr.setEncoding('utf8').on('data', chunk => log.warn(chunk.trim()));
      child.once('error', err => { clearTimeout(timer); reject(err); });
      child.once('exit', (code, signal) => {
        this.children.delete(child);
        clearTimeout(timer);
        if (this.closing) return;
        const err = new Error(`WFP ${role} 已退出 (${code ?? signal})`);
        if (!started) reject(err);
        else this.onFailure(err);
      });
    });
  }

  async start({ server, deriv, target, localDir }) {
    if (localDir) {
      // Co-located endpoints have no need for persistent or shared credentials. Never touch the manual deployment's keys.
      fs.mkdirSync(localDir, { recursive: true, mode: 0o700 });
      this.dir = fs.mkdtempSync(path.join(localDir, 'run-'));
      execFileSync(this.exe, ['keygen', '--dir', '.'], { cwd: this.dir, windowsHide: true, timeout: 10_000 });
      const folder = path.basename(this.dir);
      const port = await this.spawnReady('serve', ['--listen', '127.0.0.1:0', '--key', path.join(folder, 'wfp-server.key')]);
      server = `127.0.0.1:${port}`;
      deriv = path.join(folder, 'wfp-client.deriv');
    } else if (!server || !fs.existsSync(deriv)) {
      throw new Error('WFP requires SP_WFP_SERVER=<host:port> and a client .deriv file');
    }
    const port = await this.spawnReady('client', ['--server', server, '--deriv', deriv, '--local', '127.0.0.1:0', '--target', target]);
    log.info(`WFP tunnel ready: 127.0.0.1:${port} → ${server} → ${target}`);
    return { host: '127.0.0.1', port, label: `wfp:${server}→${target}` };
  }

  stop() {
    if (this.closing) return;
    this.closing = true;
    process.off('exit', this.onExit);
    for (const child of this.children) child.kill();
    if (this.dir) {
      try { fs.rmSync(this.dir, { recursive: true, force: true, maxRetries: 3 }); }
      catch (err) { log.warn(`清理临时目录失败：${err.message}`); }
    }
  }
}

// ---------------------------------------------------------------------------------------------------
// Proxy
// ---------------------------------------------------------------------------------------------------

function upstreamHeaders(req) {
  const headers = {};
  for (const [key, value] of Object.entries(req.headers)) {
    if (HOP_BY_HOP.has(key.toLowerCase())) continue;
    headers[key] = value;
  }
  const forwardedFor = req.headers['x-forwarded-for'];
  const remote = req.socket.remoteAddress || '';
  headers['x-forwarded-for'] = forwardedFor ? `${forwardedFor}, ${remote}` : remote;
  headers['x-forwarded-proto'] = 'https';
  headers['x-forwarded-host'] = req.headers.host || '';
  return headers;
}

function createProxy({ host, port, label }, viaWfp) {
  // The native client defaults to 256 concurrent streams. Keep capacity for long-lived WS sessions during art bursts.
  const agent = new http.Agent({ keepAlive: true, maxSockets: viaWfp ? 192 : 512, maxFreeSockets: viaWfp ? 16 : 256, timeout: 60_000 });

  const handler = (req, res) => {
    const upstream = http.request({
      host, port, method: req.method, path: req.url, headers: upstreamHeaders(req), agent,
    }, (up) => {
      const headers = {};
      for (const [key, value] of Object.entries(up.headers)) {
        if (HOP_BY_HOP.has(key.toLowerCase())) continue;
        headers[key] = value;
      }
      res.writeHead(up.statusCode || 502, headers);
      up.pipe(res);
    });
    upstream.setTimeout(120_000, () => upstream.destroy(new Error('upstream timeout')));
    upstream.on('error', (e) => {
      log.warn(`upstream ${label} failed: ${e.message}`);
      if (!res.headersSent) { res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); res.end('SP-Shield edge: origin unreachable\n'); }
      else res.destroy();
    });
    req.pipe(upstream);
    req.on('error', () => upstream.destroy());
  };

  /** Raw byte tunnel for WebSocket upgrades (the origin is HTTP/1.1 and does the WS handshake itself). */
  const upgrade = (req, socket, head) => {
    const upstream = net.connect({ host, port }, () => {
      upstream.setNoDelay(true);
      socket.setNoDelay(true);
      const lines = [`${req.method} ${req.url} HTTP/1.1`];
      const headers = upstreamHeaders(req);
      headers.connection = 'Upgrade';
      headers.upgrade = req.headers.upgrade || 'websocket';
      for (const [key, value] of Object.entries(headers)) {
        for (const v of Array.isArray(value) ? value : [value]) lines.push(`${key}: ${v}`);
      }
      upstream.write(`${lines.join('\r\n')}\r\n\r\n`);
      if (head?.length) upstream.write(head);
      socket.pipe(upstream);
      upstream.pipe(socket);
    });
    upstream.on('error', () => { try { socket.destroy(); } catch { /* ignore */ } });
    socket.on('error', () => upstream.destroy());
    socket.on('close', () => upstream.destroy());
    upstream.on('close', () => socket.destroy());
    upstream.setTimeout(0);
  };

  return { handler, upgrade, agent };
}

// ---------------------------------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------------------------------

export async function startEdge({ port, host, redirectPort = 0, mode, target, localDir, bin, impl, tlsOptions, onFailure,
  wfpServer = env.SP_WFP_SERVER, deriv = env.SP_WFP_DERIV, direct = env.SP_EDGE_ORIGIN } = {}) {
  const tls = resolveTls({ log, tls: { ...tlsOptions, enabled: 'on' } });
  if (!tls.enabled) throw new Error('TLS could not be initialised');
  if (mode !== 'wfp' && mode !== 'direct') throw new Error('SP_EDGE_TUNNEL must be direct or wfp');
  const wfpImpl = String(impl || env.SP_WFP_IMPL || 'auto').trim().toLowerCase();
  if (!['auto', 'native', 'node'].includes(wfpImpl)) {
    throw new Error('SP_WFP_IMPL must be auto, native, or node');
  }
  const resolvedBin = bin || env.SP_WFP_BIN;
  const useNative = wfpImpl === 'native' || (wfpImpl === 'auto' && nativeAvailable(resolvedBin));
  let origin;
  const tunnel = mode === 'wfp'
    ? (useNative ? new Tunnel(resolvedBin, onFailure || (err => log.error(err.message))) : new NodeTunnel())
    : null;
  try {
    origin = tunnel ? await tunnel.start({ server: wfpServer?.trim(), target, localDir,
      deriv: path.resolve(deriv || path.join(ROOT, '.sp-shield', 'tunnel', 'wfp-client.deriv')) }) : parseOrigin(direct);
    return await listenGateway({ origin, port, host, redirectPort, tls, tunnel });
  } catch (err) {
    await tunnel?.stop();
    throw err;
  }
}

async function listenGateway({ origin, port, host, redirectPort, tls, tunnel }) {
  const proxy = createProxy(origin, !!tunnel);
  const server = https.createServer(createTlsServerOptions(tls.info), (req, res) => {
    res.setHeader('Strict-Transport-Security', HSTS_VALUE);
    if (req.url === '/healthz') res.setHeader('X-SP-Transport', tunnel ? 'https+wfp' : 'https+direct');
    if (tls.info.ca && (req.url || '').split('?')[0] === CA_DOWNLOAD_PATH) {
      const body = Buffer.from(tls.info.ca, 'utf8');
      res.writeHead(200, { 'Content-Type': 'application/x-x509-ca-cert', 'Content-Length': body.length, 'Cache-Control': 'no-store' });
      res.end(body);
      return;
    }
    proxy.handler(req, res);
  });
  server.on('upgrade', proxy.upgrade);
  const sockets = new Set();
  server.on('connection', socket => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  server.on('clientError', (err, socket) => {
    if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    void err;
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  const actualPort = server.address().port;

  let redirect = null;
  if (redirectPort) {
    redirect = createRedirectServer({ port: redirectPort, host, httpsPort: actualPort, log, hostName: 'localhost' });
    await new Promise((resolve) => {
      redirect.once('error', (e) => { log.warn(`redirect port ${redirectPort} unavailable: ${e.message}`); redirect = null; resolve(); });
      redirect.once('listening', resolve);
      redirect.listen(redirectPort, host);
    });
  }

  let closing;
  function close() {
    return closing ??= (async () => {
      await tunnel?.stop();
      proxy.agent.destroy();
      for (const socket of sockets) socket.destroy();
      await new Promise(resolve => server.close(resolve));
      if (redirect) await new Promise(resolve => { redirect.close(resolve); redirect.closeAllConnections?.(); });
    })();
  }
  return { port: actualPort, host, secure: tls, origin, close, redirect: !!redirect };
}

async function main() {
  const host = env.SP_EDGE_HOST || '::';
  const redirectPort = intEnv('SP_EDGE_REDIRECT', 0);
  const mode = String(env.SP_EDGE_TUNNEL || 'direct').trim().toLowerCase();
  const gateway = await startEdge({ host, port: intEnv('SP_EDGE_PORT', 3443), redirectPort, mode,
    target: env.SP_EDGE_TARGET || '127.0.0.1:3000', onFailure: err => { log.error(err.message); process.exit(1); } });
  const { port: actualPort, origin, secure: tls, redirect } = gateway;
  const shown = host === '::' || host === '0.0.0.0' ? '<host>' : host;
  console.log(`\n  SP-Shield edge · ${origin.label}`);
  console.log(`  HTTPS/WSS: https://${shown}:${actualPort}`);
  console.log(`  Origin:    ${mode === 'wfp' ? `WFP tunnel (${env.SP_WFP_SERVER})` : origin.label}`);
  console.log(`  CA:        ${tls.info.caPath} (serve /sp-shield-ca.crt)`);
  if (redirect) console.log(`  Redirect:  http://${shown}:${redirectPort} → 308 https`);
  console.log('');

  let stopping = false;
  const stop = async (signal) => {
    if (stopping) return;
    stopping = true;
    log.info(`${signal}: shutting down`);
    await gateway.close();
    process.exit(0);
  };
  process.on('SIGINT', () => stop('SIGINT'));
  process.on('SIGTERM', () => stop('SIGTERM'));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(`[edge] fatal: ${e.message}`); process.exit(1); });
}
