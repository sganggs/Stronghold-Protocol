// test/secure/browser.test.mjs — the real browser path: HTTPS page, WASM SP core, WebCrypto AES-GCM, sealed frames.
//
// No puppeteer: the test drives Chromium/Edge through the DevTools protocol over the WebSocket transport it already
// has (`ws`). It is skipped when neither Edge nor Chrome is installed, so `npm run test:secure` works on a server
// without a desktop browser. Set SP_BROWSER to force a path.
//
// What it proves: the browser loads /wasm/sp-core.wasm under the site CSP, completes the three-pass handshake over
// wss://, sends a sealed `ping` and receives a sealed `pong` — i.e. the whole client integration, not just the shared
// module.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

import { startServer } from '../../server/index.js';
import { createBattleFromSpec } from '../../server/sim/spec.js';
import { getData } from '../../server/data.js';

const ROOT = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));

function findBrowser() {
  const candidates = [
    process.env.SP_BROWSER,
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean);
  return candidates.find((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } }) || null;
}

const BROWSER = findBrowser();

/** Minimal DevTools-protocol client (flat sessions). */
class Cdp {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.once('open', resolve);
      this.ws.once('error', reject);
    });
    this.ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString('utf8'));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.message} (${msg.error.code})`));
        else resolve(msg.result);
        return;
      }
      if (msg.method) {
        for (const fn of this.listeners.get(msg.method) || []) fn(msg.params, msg.sessionId);
      }
    });
  }

  send(method, params = {}, sessionId = undefined) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, new Set());
    this.listeners.get(method).add(fn);
    return () => this.listeners.get(method)?.delete(fn);
  }

  close() { try { this.ws.close(); } catch { /* ignore */ } }
}

function launchBrowser(dir) {
  const args = [
    '--headless=new', '--disable-gpu', '--disable-extensions', '--no-first-run', '--no-default-browser-check',
    '--ignore-certificate-errors', '--allow-insecure-localhost', '--disable-background-networking',
    `--user-data-dir=${dir}`, '--remote-debugging-port=0', 'about:blank',
  ];
  const child = spawn(BROWSER, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
  let err = '';
  child.stderr.setEncoding('utf8');
  const endpoint = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`browser did not start: ${err.slice(-500)}`)), 20_000);
    child.stderr.on('data', (chunk) => {
      err += chunk;
      const m = /DevTools listening on (ws:\/\/\S+)/.exec(err);
      if (m) { clearTimeout(timer); resolve(m[1]); }
    });
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`browser exited ${code}: ${err.slice(-500)}`)); });
  });
  return { child, endpoint };
}

const browserOptions = { skip: !BROWSER && 'no Chromium/Edge installed', timeout: 90_000 };

async function openGame(t, beforeNavigate, start = startServer) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-browser-'));
  const tlsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-browser-tls-'));
  const srv = await start({
    port: 0, host: '127.0.0.1', quiet: true, tls: { enabled: true, dir: tlsDir },
    assetIndex: false, studio: false, versions: { enabled: [] }, seal: true,
  });
  const { child, endpoint } = launchBrowser(dataDir);
  const cdp = new Cdp(await endpoint);
  t.after(async () => {
    try { child.kill(); } catch { /* ignore */ }
    cdp.close();
    await Promise.race([new Promise((r) => child.once('exit', r)), new Promise((r) => setTimeout(r, 3000))]);
    await srv.close();
    // A Chromium profile keeps files mapped for a moment after exit; a best-effort cleanup must not fail the test.
    for (const dir of [dataDir, tlsDir]) {
      try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* temp dir */ }
    }
  });
  await cdp.ready;

  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Runtime.enable', {}, sessionId);

  const consoleErrors = [];
  cdp.on('Runtime.consoleAPICalled', (params, sid) => {
    if (sid !== sessionId) return;
    if (params.type === 'error') consoleErrors.push(params.args.map((a) => a.value ?? a.description ?? '').join(' '));
  });
  beforeNavigate?.(srv);
  await cdp.send('Page.navigate', { url: `https://127.0.0.1:${srv.port}/` }, sessionId);
  // The game page pulls hundreds of modules and the asset index; `Page.loadEventFired` is not required for the
  // WebSocket client to be usable, so wait for the document to leave `loading` instead of the network to go idle.
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const { result } = await cdp.send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true }, sessionId);
    if (result.value !== 'loading') break;
    await new Promise((r) => setTimeout(r, 100));
  }

  return { cdp, sessionId, consoleErrors, srv };
}

test('browser: sealed ping, reconnect on active failure and ignore stale channel errors', browserOptions, t => checkSealedBrowser(t));

const nativeDir = path.join(ROOT, 'native', 'sp-shield', 'bin');
const hasWfp = ['sp-shield.exe', 'wfp.dll'].every(name => fs.existsSync(path.join(nativeDir, name)));
test('browser: managed WFP launcher serves HTTPS and reconnects sealed WSS through the native tunnel', {
  ...browserOptions, skip: browserOptions.skip || process.platform !== 'win32' || !hasWfp,
}, async t => {
  const { startWfpGame } = await import('../../scripts/launch.mjs');
  const cache = path.join(ROOT, '.cache');
  fs.mkdirSync(cache, { recursive: true });
  const localDir = fs.mkdtempSync(path.join(cache, 'wfp-managed-'));
  try {
    await checkSealedBrowser(t, game => startWfpGame({ port: 0, localDir, tlsOptions: game.tls, game }));
  } finally {
    // Registered after openGame's browser and gateway teardown.
    t.after(() => {
      try { assert.deepEqual(fs.readdirSync(localDir), []); }
      finally { fs.rmSync(localDir, { recursive: true, force: true }); }
    });
  }
});

async function checkSealedBrowser(t, start) {
  const { cdp, sessionId, consoleErrors, srv } = await openGame(t, null, start);
  const expression = `(async () => {
    const { net } = await import('/js/net.js');
    net.setName('sealbot');
    if (net.status !== 'online') net.connect();
    const waitFor = (fn, ms) => new Promise((resolve, reject) => {
      const t0 = performance.now();
      const tick = () => {
        if (fn()) return resolve(true);
        if (performance.now() - t0 > ms) return reject(new Error('timeout waiting'));
        setTimeout(tick, 25);
      };
      tick();
    });
    await waitFor(() => net.status === 'online', 15000);
    await waitFor(() => !!(net.seal && net.seal.active), 10000);
    const old = net.seal;
    old.fail(new Error('test channel failure'));
    await waitFor(() => net.seal !== old && net.seal?.active, 10000);
    const current = net.seal;
    old.onError(new Error('late error'));
    if (net.seal !== current) throw new Error('stale channel affected the new connection');
    const t0 = performance.now();
    const pong = await net.request('ping', { c: 12345 });
    return JSON.stringify({
      status: net.status,
      playerId: net.playerId,
      sealPresent: !!net.seal,
      sealActive: !!net.seal?.active,
      pong: pong && pong.t,
      pongC: pong && pong.c,
      rtt: Math.round(performance.now() - t0),
      wasm: typeof WebAssembly,
      secureContext: isSecureContext,
    });
  })()`;
  const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', {
    expression, awaitPromise: true, returnByValue: true, timeout: 45_000,
  }, sessionId);
  assert.equal(exceptionDetails, undefined, exceptionDetails?.exception?.description || consoleErrors.join('\n'));
  const value = JSON.parse(result.value);
  assert.equal(value.status, 'online');
  assert.equal(value.sealPresent, true);
  assert.equal(value.sealActive, true, 'the browser channel must be active, not fall back to plain TLS');
  assert.equal(value.pong, 'pong');
  assert.equal(value.pongC, 12345);
  assert.equal(value.secureContext, true);
  assert.equal(value.wasm, 'object');

  const report = await new Promise((resolve, reject) => {
    https.get({ host: '127.0.0.1', port: srv.port, path: '/healthz', rejectUnauthorized: false }, (res) => {
      let body = '';
      res.on('data', (d) => { body += d; });
      res.on('end', () => resolve({ ...JSON.parse(body), transport: res.headers['x-sp-transport'] }));
    }).on('error', reject);
  });
  assert.ok(report.secure.seal.active >= 1, JSON.stringify(report.secure.seal));
  assert.ok(report.secure.seal.framesIn >= 1, JSON.stringify(report.secure.seal));
  assert.ok(report.secure.seal.framesOut >= 1, JSON.stringify(report.secure.seal));
  if (start) {
    assert.equal(report.transport, 'https+wfp');
    assert.equal(report.secure.tls, false);
  }
  assert.deepEqual(consoleErrors.filter((e) => /seal|wasm|WebAssembly/i.test(e)), []);
}

test('browser: only a confirmed seal warms the lobby; temporary art survives reconnect and serves foreground images', browserOptions, async t => {
  const requests = [];
  const { cdp, sessionId } = await openGame(t, ({ server }) => {
    // An unmodified checkout has manifests but no game art. Serve a tiny local image with no HTTP
    // caching so the second request can only succeed without hitting the server through the worker.
    const handler = server.listeners('request')[0];
    server.removeListener('request', handler);
    server.on('request', (req, res) => {
      requests.push(req.url);
      if (!req.url.startsWith('/assets/ui/battleReady/')) return handler(req, res);
      res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' });
      res.end('<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"><rect width="2" height="2"/></svg>');
    });
  });
  const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', {
    expression: `(async () => {
      const { net } = await import('/js/net.js');
      const { data } = await import('/js/data.js');
      const { SIM_DATA_FILES } = await import('/js/battle/priority.js');
      const { engineStatus } = await import('/js/battle/engine.js');
      const { runtimeHealth } = await import('/js/diag.js');
      const progress = () => runtimeHealth().network.preload;
      const names = async () => (await caches.keys()).filter(name => name.startsWith('sp-session-art-'));
      const until = async fn => {
        const deadline = performance.now() + 15000;
        while (!await fn()) {
          if (performance.now() > deadline) throw new Error('timeout: ' + fn + ' ' + JSON.stringify(progress()));
          await new Promise(r => setTimeout(r, 25));
        }
      };
      await until(() => window.__SP__);
      net._sealOptOut = true;
      net.setName('warmtest');
      await until(() => net.status === 'online');
      await net.request('ping', { c: 1 });
      const before = [progress().status, engineStatus().stage, (await names()).length];
      net._sealOptOut = false;
      net.reconnectNow();
      await until(() => progress().cached >= 1);
      const [name] = await names();
      const cache = await caches.open(name);
      const [first] = await cache.keys();
      const path = new URL(first.url).pathname;
      const tables = SIM_DATA_FILES.every(key => data.status(key) === 'ready');
      const count = progress().cached;
      net.reconnectNow();
      const pause = progress().status;
      await until(() => progress().cached > count);
      const resumed = await names();
      const img = new Image();
      img.src = first.url;
      await img.decode();
      const permanent = await caches.match(first, { cacheName: 'sp-imported-assets-v1' });
      // Hold only speculative art. Creating and starting a real room must not wait for it.
      const original = window.fetch;
      let held;
      window.fetch = (url, opts) => {
        if (opts?.cache !== 'no-store' || opts.priority !== 'low' || !String(url).startsWith('/assets/')) {
          return original(url, opts);
        }
        held = opts.signal;
        return new Promise((_, reject) => held.addEventListener('abort', () => reject(held.reason)));
      };
      window.__SP__.store.patch('session', { entered: true });
      await net.request('room.create', { mode: 'coop', difficulty: 'NORMAL' });
      await until(() => held && window.__SP__.store.get().room?.code);
      await net.request('room.start', {});
      await until(() => held.aborted && progress().status === 'paused');
      window.fetch = original;
      net.close();
      window.dispatchEvent(new PageTransitionEvent('pagehide'));
      await until(async () => !(await names()).length);
      return { before, tables, engine: engineStatus().stage, pause, resumed: resumed.length === 1 && resumed[0] === name,
        permanent: !!permanent, path, width: img.naturalWidth, aborted: held.aborted };
    })()`, awaitPromise: true, returnByValue: true, timeout: 45_000,
  }, sessionId);
  assert.equal(exceptionDetails, undefined, exceptionDetails?.exception?.description);
  const value = result.value;
  assert.deepEqual(value.before, ['waiting', 'idle', 0]);
  assert.equal(value.engine, 'ready');
  assert.equal(value.tables, true);
  assert.equal(value.pause, 'paused');
  assert.equal(value.resumed, true);
  assert.equal(value.permanent, false);
  assert.equal(value.aborted, true);
  assert.ok(value.width > 0);
  assert.equal(requests.filter(url => url === value.path).length, 1, 'the foreground image should be a worker hit');
  assert.equal(requests.filter(url => url === '/data/waves.json').length, 1);
});

test('browser: preload a single verified engine in the room; page and Worker run the same field', browserOptions, async (t) => {
  const requests = [];
  const { cdp, sessionId } = await openGame(t, ({ server }) => {
    server.on('request', req => { if (req.url.startsWith('/sim/')) requests.push(req.url); });
  });
  const expression = `(async () => {
    const { net } = await import('/js/net.js');
    const { store } = await import('/js/store.js');
    const { battleRunner } = await import('/js/battle/runner.js');
    const { WorkerSimHost } = await import('/js/battle/simHost.js');
    const { runtimeHealth } = await import('/js/diag.js');
    const until = async fn => {
      const deadline = performance.now() + 20000;
      while (!fn()) {
        if (performance.now() > deadline) throw new Error('timeout: ' + fn);
        await new Promise(r => setTimeout(r, 50));
      }
    };
    performance.setResourceTimingBufferSize(5000);
    await until(() => window.__SP__);
    net.setName('bundletest');
    store.patch('session', { entered: true });
    await until(() => net.seal?.active);
    await net.request('room.create', { mode: 'coop', difficulty: 'NORMAL' });
    await until(() => store.get().room?.code);
    await until(() => performance.getEntriesByType('resource').some(r => /\\/sim\\/engine-[a-f0-9]{64}\\.js$/.test(r.name)));
    const { preloadEngine } = await import('/js/battle/engine.js');
    const engine = await preloadEngine();
    let spec, snaps = 0;
    net.on('b.start', m => { spec = m.spec; });
    battleRunner.on('snap', () => snaps++);
    await net.request('room.start', {});
    await until(() => store.get().match.public?.phase);
    await net.request('g.autoplay', { on: true });
    await until(() => spec && snaps > 3 && battleRunner.currentBattle()?.time > 0);
    await until(() => runtimeHealth().rendering.snaps > 0);
    const health = runtimeHealth();
    const sim = await battleRunner.ensureSim();
    if (engine.support.gameData() !== sim.raw) throw new Error('data shim did not see the injected tables');
    const pageRequests = performance.getEntriesByType('resource').map(r => new URL(r.name).pathname).filter(path => path.startsWith('/sim/'));
    const worker = new WorkerSimHost();
    try {
      const { sha256Hex } = await import('/shared/sha256.js');
      const plugin = {
        id: 'test', class: 'script', execution: 'sandbox',
        manifestSource: JSON.stringify({ id: 'test', class: 'script', permissions: ['sim.code'], entry: { sim: 'test.js' } }),
        sources: { 'test.js': 'export default function setup(sp) { sp.kits.register("testOnly", () => ({})); }' },
      };
      const files = { '@script': sha256Hex(JSON.stringify(plugin)), 'plugin.json': sha256Hex(plugin.manifestSource),
        'test.js': sha256Hex(plugin.sources['test.js']) };
      await worker.load('test', { cs: 'test', data: sim.raw, scripts: [plugin], hashInput: { plugins: [{ id: 'test', files }], settings: {} } });
      await worker.start(spec);
      await worker.step(150, {});
      const local = sim.spec.createBattleFromSpec(spec, sim.ds, { resourceNumbers: true });
      for (let i = 0; i < 150 && !local.finished; i++) local.step();
      return { snaps, spec, health, pageRequests, snapshot: local.snapshot(), worker: worker.battle.snapshot() };
    } finally { worker.stop(); }
  })()`;
  const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', {
    expression, awaitPromise: true, returnByValue: true, timeout: 60_000,
  }, sessionId);
  assert.equal(exceptionDetails, undefined, exceptionDetails?.exception?.description);
  assert.ok(result.value.snaps > 3);
  const { network, simulation, rendering } = result.value.health;
  assert.equal(network.status, 'online');
  assert.ok(network.sealed && network.messages > 0 && Number.isFinite(network.startMs));
  assert.equal(simulation.status, 'running');
  assert.ok(simulation.ticks > 0 && simulation.snaps > 3);
  assert.equal(rendering.status, 'drawing');
  assert.ok(rendering.frames > 0 && rendering.snaps > 0);
  const reference = createBattleFromSpec(result.value.spec, getData(), { resourceNumbers: true });
  for (let i = 0; i < 150 && !reference.finished; i++) reference.step();
  assert.deepEqual(result.value.snapshot, JSON.parse(JSON.stringify(reference.snapshot())));
  assert.deepEqual(result.value.worker, result.value.snapshot);
  assert.equal(result.value.pageRequests.length, 2, result.value.pageRequests.join(', '));
  // A separate Worker may fetch the same hashed file again if its HTTP cache is cold.
  assert.equal(new Set(requests).size, 2, requests.join(', '));
  assert.equal(requests[0], '/sim/engine-info.js');
  assert.match(requests[1], /^\/sim\/engine-[a-f0-9]{64}\.js$/);
});

function interceptEngine(server, intercept) {
  const handler = server.listeners('request')[0];
  server.removeListener('request', handler);
  server.on('request', (req, res) => {
    const file = req.url.split('?')[0];
    if (/^\/sim\/engine-(?:[a-f0-9]{64}|info)\.js$/.test(file) && intercept(req.url, file, res)) return;
    handler(req, res);
  });
}

test('browser: room prioritizes waves, shares a slow download with the simulator and shows three health layers', browserOptions, async (t) => {
  const { cdp, sessionId } = await openGame(t);
  const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', {
    expression: `(async () => {
      const { net } = await import('/js/net.js');
      const { store } = await import('/js/store.js');
      const { battleRunner } = await import('/js/battle/runner.js');
      const { data } = await import('/js/data.js');
      const until = async fn => {
        const deadline = performance.now() + 12000;
        while (!fn()) {
          if (performance.now() > deadline) throw new Error('timeout: ' + fn);
          await new Promise(r => setTimeout(r, 25));
        }
      };
      const original = window.fetch;
      const priorities = [];
      let release;
      const slow = new Promise(r => { release = r; });
      window.fetch = async (url, opts) => {
        if (url === '/data/waves.json') {
          priorities.push(opts.priority);
          await slow;
        }
        return original(url, opts);
      };
      await until(() => window.__SP__);
      net.setName('priority');
      store.patch('session', { entered: true });
      await until(() => net.seal?.active);
      await net.request('room.create', { mode: 'coop', difficulty: 'NORMAL' });
      await until(() => priorities.length && document.querySelector('.room-settings'));
      document.querySelector('.room-settings').click();
      await until(() => document.querySelector('[data-settings-tab="resources"]'));
      document.querySelector('[data-settings-tab="resources"]').click();
      await until(() => document.querySelector('[data-testid="diag-layers"]'));
      const layers = [...document.querySelectorAll('.set-diag__layer')].map(el => el.firstElementChild.textContent);
      const sim = battleRunner.ensureSim();
      await until(() => data.status('backups') === 'ready');
      release();
      const loaded = await sim;
      return { priorities, layers, reused: loaded.raw.waves === data.getRaw('waves') };
    })()`, awaitPromise: true, returnByValue: true, timeout: 45_000,
  }, sessionId);
  assert.equal(exceptionDetails, undefined, exceptionDetails?.exception?.description);
  assert.deepEqual(result.value.priorities, ['high']);
  assert.ok(result.value.reused);
  assert.deepEqual(result.value.layers, ['通信', '模拟', '渲染']);
});

test('browser: recover descriptor and bundle after transient failures without a reload', browserOptions, async (t) => {
  const files = new Map();
  const { cdp, sessionId } = await openGame(t, ({ server }) => interceptEngine(server, (url, file, res) => {
    if (!files.has(file)) files.set(file, []);
    const seen = files.get(file);
    seen.push(url);
    if (seen.length > 1) return false;
    res.writeHead(503);
    res.end();
    return true;
  }));
  const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', {
    expression: `(async () => {
      const { preloadEngine } = await import('/js/battle/engine.js');
      const [first, second] = await Promise.all([preloadEngine(), preloadEngine()]);
      const { createSDK } = await import('/shared/plugins/sdk.js');
      createSDK({ id: 'test' }).kits.register('retryTest', () => ({}));
      return first === second && typeof first.EXTENSIONS.retryTest === 'function';
    })()`, awaitPromise: true, returnByValue: true, timeout: 20_000,
  }, sessionId);
  assert.equal(exceptionDetails, undefined, exceptionDetails?.exception?.description);
  assert.equal(result.value, true);
  assert.equal(files.size, 2);
  for (const requests of files.values()) {
    assert.equal(requests.length, 2);
    assert.notEqual(requests[0], requests[1]);
  }
});

test('browser: a changed engine body fails integrity before execution, including retries', browserOptions, async (t) => {
  let attempts = 0;
  const { cdp, sessionId } = await openGame(t, ({ server }) => interceptEngine(server, (url, file, res) => {
    if (file.endsWith('info.js')) return false;
    attempts++;
    res.writeHead(200, { 'Content-Type': 'text/javascript' });
    res.end('globalThis.unverifiedEngineRan = true;');
    return true;
  }));
  const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', {
    expression: `(async () => {
      const { preloadEngine } = await import('/js/battle/engine.js');
      try { await preloadEngine(); }
      catch (e) { return { message: e.message, ran: !!globalThis.unverifiedEngineRan }; }
    })()`, awaitPromise: true, returnByValue: true, timeout: 20_000,
  }, sessionId);
  assert.equal(exceptionDetails, undefined, exceptionDetails?.exception?.description);
  assert.deepEqual(result.value, { message: 'simulation bundle failed to load or verify', ran: false });
  assert.equal(attempts, 3);
});

test('browser: sustained engine outage triggers a sealed takeover before the result deadline', browserOptions, async (t) => {
  const { cdp, sessionId } = await openGame(t, ({ server }) => interceptEngine(server, (url, file, res) => {
    if (file.endsWith('info.js')) return false;
    res.writeHead(503);
    res.end();
    return true;
  }));
  const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', {
    expression: `(async () => {
      const { net } = await import('/js/net.js');
      const { store } = await import('/js/store.js');
      const { battleRunner } = await import('/js/battle/runner.js');
      const until = async fn => {
        const deadline = performance.now() + 20000;
        while (!fn()) {
          if (performance.now() > deadline) throw new Error('timeout: ' + fn);
          await new Promise(r => setTimeout(r, 50));
        }
      };
      await until(() => window.__SP__);
      net.setName('test-player');
      store.patch('session', { entered: true });
      await until(() => net.seal?.active);
      await net.request('room.create', { mode: 'coop', difficulty: 'NORMAL' });
      await until(() => store.get().room?.code);
      let start, handoff, end, startedAt;
      net.on('b.start', m => { if (m.authoritative) { start = m.battleId; startedAt = performance.now(); } });
      battleRunner.on('takeover', m => { handoff = m; });
      net.on('b.end', m => { if (m.reason === 'takeover') end = m.battleId; });
      await net.request('room.start', {});
      await until(() => store.get().match.public?.phase);
      await net.request('g.autoplay', { on: true });
      await until(() => start && end === start);
      const { diagnosticsText } = await import('/js/diag.js');
      return { start, handoff, sealed: net.seal.active, ms: performance.now() - startedAt,
        report: diagnosticsText({ state: store.get() }) };
    })()`, awaitPromise: true, returnByValue: true, timeout: 50_000,
  }, sessionId);
  assert.equal(exceptionDetails, undefined, exceptionDetails?.exception?.description);
  assert.equal(result.value.handoff?.battleId, result.value.start, result.value.report);
  assert.equal(result.value.handoff.reason, 'load');
  assert.match(result.value.report, /network: online .*seal=on/);
  assert.match(result.value.report, /simulation: failed .*engine=failed .*ticks=0 .*snapshots=0 .*failure=load .*handoff=confirmed/);
  assert.match(result.value.report, /rendering: .*frames=/);
  assert.ok(result.value.sealed);
  assert.ok(result.value.ms < 10_000, JSON.stringify(result.value));
});
