#!/usr/bin/env node
// sp-shield 真实端到端验证（无第三方依赖）
//
//   node e2e.mjs               跑完整链路：HTTP 源站 → serve → client → HTTP 200（无原生产物时自动使用内置 Node WFP）
//   node e2e.mjs --node        强制使用内置纯 Node.js WFP（scripts/wfp-tunnel.mjs）
//   node e2e.mjs --keep        保留临时密钥/日志目录，便于排查
//   node e2e.mjs --with-qos    额外跑一次 qos 门禁基准（仅原生模式）
//
// 拓扑：
//   [node:http 源站 127.0.0.1:P0] <-TCP- [serve 127.0.0.1:随机] <==WFP==> [client 127.0.0.1:随机]
//                                                                     ^ HTTP 请求从这里进
//
// 断言：经隧道的 HTTP 200、响应内容与直连一致、32 并发全部成功、
//       serve/client stderr 无 error/panic、指标 tx/rx cells > 0。

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const WORK = path.join(ROOT, '.e2e-run');
const KEEP = process.argv.includes('--keep');
const WITH_QOS = process.argv.includes('--with-qos');
const MESSAGE = 'stronghold-sp-shield-e2e-ok';
const CONCURRENCY = 32;

const FORCE_NODE = process.argv.includes('--node');
const NODE_TUNNEL = path.resolve(ROOT, '..', '..', 'scripts', 'wfp-tunnel.mjs');
const IS_WIN = process.platform === 'win32';
const EXE_NAME = IS_WIN ? 'sp-shield.exe' : 'sp-shield';
const LIB_NAME = IS_WIN ? 'wfp.dll' : process.platform === 'darwin' ? 'libwfp.dylib' : 'libwfp.so';

const RUNNER = (() => {
  if (!FORCE_NODE) {
    const bin = path.join(ROOT, 'bin', EXE_NAME);
    const lib = path.join(ROOT, 'bin', LIB_NAME);
    if (fs.existsSync(bin) && fs.existsSync(lib)) return { cmd: bin, prefix: [], isNode: false };
    const rel = path.join(ROOT, 'target', 'release', EXE_NAME);
    if (fs.existsSync(rel) && fs.existsSync(lib)) {
      console.log(`[note] 未找到 bin/${EXE_NAME}，改用 ${rel}（建议先运行 node build.mjs）`);
      return { cmd: rel, prefix: [], isNode: false };
    }
  }
  console.log(`[note] ${FORCE_NODE ? '已指定 --node' : '未找到原生边车'}，使用内置纯 Node.js WFP (${NODE_TUNNEL})`);
  return { cmd: process.execPath, prefix: [NODE_TUNNEL], isNode: true };
})();

const state = { origin: null, serve: null, client: null };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failed = false;
function check(name, cond, detail = '') {
  const ok = !!cond;
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? ' — ' + detail : ''}`);
  if (!ok) {
    failed = true;
    throw new Error(`断言失败: ${name}${detail ? ' — ' + detail : ''}`);
  }
}

function runSync(runner, args, label) {
  const r = spawnSync(runner.cmd, [...runner.prefix, ...args], { encoding: 'utf8', windowsHide: true });
  const out = (r.stdout || '').trim();
  const err = (r.stderr || '').trim();
  if (r.status !== 0) {
    throw new Error(`${label} 失败 (exit=${r.status})\nstdout:\n${out}\nstderr:\n${err}`);
  }
  return { out, err };
}

class Proc {
  constructor(name, args) {
    this.name = name;
    this.lines = [];
    this.errLines = [];
    this.exitCode = null;
    this.matchers = new Set();
    this.startedAt = Date.now();
    this.child = spawn(RUNNER.cmd, [...RUNNER.prefix, ...args], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    this.child.stdout.setEncoding('utf8');
    this.child.stderr.setEncoding('utf8');
    this.child.on('error', (e) => {
      this.spawnError = e;
    });
    readline.createInterface({ input: this.child.stdout }).on('line', (l) => this.push(l, false));
    readline.createInterface({ input: this.child.stderr }).on('line', (l) => this.push(l, true));
    this.exitPromise = new Promise((resolve) => {
      this.child.on('exit', (code, signal) => {
        this.exitCode = code;
        this.exitSignal = signal;
        resolve({ code, signal });
        this.notify(null);
      });
    });
  }

  push(line, isErr) {
    (isErr ? this.errLines : this.lines).push(line);
    this.notify(line);
  }

  notify(line) {
    for (const fn of [...this.matchers]) {
      try {
        fn(line);
      } catch {
        /* ignore */
      }
    }
  }

  waitForLine(re, timeoutMs = 20000) {
    const hit = this.lines.find((l) => re.test(l));
    if (hit) return Promise.resolve(hit);
    if (this.exitCode !== null) {
      return Promise.reject(
        new Error(
          `${this.name} 已退出 (exit=${this.exitCode})，未等到 ${re}\nstdout:\n${this.lines.join('\n')}\nstderr:\n${this.errLines.join('\n')}`
        )
      );
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.matchers.delete(fn);
        reject(
          new Error(
            `${this.name}: ${timeoutMs}ms 内未等到 ${re}\nstdout:\n${this.lines.slice(-15).join('\n')}\nstderr:\n${this.errLines
              .slice(-15)
              .join('\n')}`
          )
        );
      }, timeoutMs);
      const fn = (line) => {
        if (line === null) {
          clearTimeout(timer);
          this.matchers.delete(fn);
          reject(new Error(`${this.name} 提前退出 (exit=${this.exitCode})，未等到 ${re}`));
          return;
        }
        if (re.test(line)) {
          clearTimeout(timer);
          this.matchers.delete(fn);
          resolve(line);
        }
      };
      this.matchers.add(fn);
    });
  }

  async stop() {
    if (this.exitCode !== null) return;
    this.child.kill();
    const r = await Promise.race([this.exitPromise, sleep(5000).then(() => null)]);
    if (r === null) {
      if (IS_WIN) {
        spawnSync('taskkill', ['/F', '/T', '/PID', String(this.child.pid)], { windowsHide: true });
      } else {
        try { this.child.kill('SIGKILL'); } catch { /* ignore */ }
      }
      await Promise.race([this.exitPromise, sleep(3000)]);
    }
  }

  dump(label) {
    console.log(`--- ${label} stdout (最后 12 行) ---`);
    console.log(this.lines.slice(-12).join('\n') || '(空)');
    console.log(`--- ${label} stderr (最后 12 行) ---`);
    console.log(this.errLines.slice(-12).join('\n') || '(空)');
  }
}

function listen(server, port = 0) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server.address().port));
  });
}

function splitAddr(s) {
  const i = s.lastIndexOf(':');
  return { host: s.slice(0, i), port: Number(s.slice(i + 1)) };
}

function httpGet(port, reqPath = '/', headers = {}, agent = false) {
  return new Promise((resolve, reject) => {
    const t0 = process.hrtime.bigint();
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: reqPath,
        method: 'GET',
        agent,
        // 默认每个请求一条新连接（Connection: close）；传 agent 时保持 keep-alive
        headers: agent ? { ...headers } : { connection: 'close', ...headers },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const buf = Buffer.concat(chunks);
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: buf.toString('utf8'),
            bytes: buf.length,
            ms: Number(process.hrtime.bigint() - t0) / 1e6,
          });
        });
      }
    );
    req.on('error', reject);
    req.setTimeout(20000, () => req.destroy(new Error(`HTTP 请求超时: ${reqPath}`)));
    req.end();
  });
}

function pct(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}

async function main() {
  const tStart = Date.now();

  // 1) 源站
  state.origin = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = JSON.stringify({
        message: MESSAGE,
        method: req.method,
        path: req.url,
        headers: req.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      });
      res.writeHead(200, { 'content-type': 'application/json', 'x-origin': 'sp-shield-e2e' });
      res.end(body);
    });
  });
  const originPort = await listen(state.origin, 0);
  console.log(`[1] HTTP 源站就绪 127.0.0.1:${originPort}（固定文本 + 回显请求头）`);

  fs.rmSync(WORK, { recursive: true, force: true });
  const keyDir = path.join(WORK, 'keys');
  fs.mkdirSync(keyDir, { recursive: true });
  const keyPath = path.join(keyDir, 'wfp-server.key');
  const derivPath = path.join(keyDir, 'wfp-client.deriv');

  // 2) keygen
  const kg = runSync(RUNNER, ['keygen', '--dir', keyDir, '--client-id', '1'], 'keygen');
  for (const p of [keyPath, derivPath]) {
    check(`keygen 生成 ${path.basename(p)}`, fs.existsSync(p), `${fs.statSync(p).size} bytes`);
  }
  check('客户端 deriv 文件可解析', /deriv_array/.test(fs.readFileSync(derivPath, 'utf8')));
  console.log(kg.out.split('\n').filter((l) => l.startsWith('sp-shield:')).join('\n'));

  // 3) serve（端口 0 → 从就绪行取真实地址）
  state.serve = new Proc('serve', ['serve', '--listen', '127.0.0.1:0', '--key', keyPath, '--padding', 'balanced']);
  const serveLine = await state.serve.waitForLine(/^sp-shield: serve ready (\S+)$/, 20000);
  const serveAddr = serveLine.match(/^sp-shield: serve ready (\S+)$/)[1];
  console.log(`[2] serve 就绪 ${serveAddr}（padding=balanced）`);

  // 4) client（本地端口 0 → 从就绪行取真实地址）
  state.client = new Proc('client', [
    'client',
    '--server',
    serveAddr,
    '--deriv',
    derivPath,
    '--local',
    '127.0.0.1:0',
    '--target',
    `127.0.0.1:${originPort}`,
    '--padding',
    'balanced',
    '--metrics-interval-ms',
    '1000',
    '--max-conns',
    '256',
  ]);
  const clientLine = await state.client.waitForLine(/^sp-shield: client ready (\S+)$/, 25000);
  const localAddr = clientLine.match(/^sp-shield: client ready (\S+)$/)[1];
  const local = splitAddr(localAddr);
  console.log(`[3] client 就绪 ${localAddr} → target 127.0.0.1:${originPort}`);

  // 5) 单请求：经隧道 + 直连，内容必须一致
  const reqHeaders = { host: 'origin.test', 'x-sp-test': 'tunnel-echo' };
  const viaTunnel = await httpGet(local.port, '/hello?x=1', reqHeaders);
  const direct = await httpGet(originPort, '/hello?x=1', reqHeaders);
  check('隧道 HTTP 状态 200', viaTunnel.status === 200, `status=${viaTunnel.status}`);
  check('隧道与直连响应字节一致', viaTunnel.body === direct.body, `${viaTunnel.bytes} bytes`);
  const parsed = JSON.parse(viaTunnel.body);
  check('源站固定文本正确', parsed.message === MESSAGE, parsed.message);
  check('请求头回显正确', parsed.headers['x-sp-test'] === 'tunnel-echo', `x-sp-test=${parsed.headers['x-sp-test']}`);
  check('响应头 x-origin 正确', viaTunnel.headers['x-origin'] === 'sp-shield-e2e');
  console.log(`[4] 单请求经隧道成功：status=200 bytes=${viaTunnel.bytes} 耗时=${viaTunnel.ms.toFixed(1)}ms`);

  // 6) 32 并发
  console.log(`[5] 并发 ${CONCURRENCY} 个请求 ...`);
  const t0 = process.hrtime.bigint();
  const results = await Promise.all(
    Array.from({ length: CONCURRENCY }, (_, i) =>
      httpGet(local.port, `/bulk/${i}`, { 'x-sp-test': `c${i}` })
    )
  );
  const wallMs = Number(process.hrtime.bigint() - t0) / 1e6;
  let allOk = true;
  let bytes = 0;
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    bytes += r.bytes;
    let ok = r.status === 200;
    try {
      const p = JSON.parse(r.body);
      ok = ok && p.path === `/bulk/${i}` && p.headers['x-sp-test'] === `c${i}` && p.message === MESSAGE;
    } catch {
      ok = false;
    }
    allOk = allOk && ok;
  }
  const okCount = results.filter((r) => r.status === 200).length;
  check(`${CONCURRENCY} 并发全部 200 且内容正确`, allOk, `ok=${okCount}/${CONCURRENCY}`);
  const lat = results.map((r) => r.ms).sort((a, b) => a - b);
  const avg = lat.reduce((a, b) => a + b, 0) / lat.length;
  const rps = CONCURRENCY / (wallMs / 1000);
  const mbps = bytes / (wallMs / 1000) / 1e6;
  console.log(
    `[6] 并发结果 wall=${wallMs.toFixed(1)}ms avg=${avg.toFixed(1)}ms p50=${pct(lat, 50).toFixed(1)}ms ` +
      `p95=${pct(lat, 95).toFixed(1)}ms max=${lat[lat.length - 1].toFixed(1)}ms ` +
      `吞吐=${rps.toFixed(1)} req/s ${mbps.toFixed(2)} MB/s bytes=${bytes}`
  );

  // 6b) 直连基线（同一源站、同样并发、不经过隧道），用于对照
  const td = process.hrtime.bigint();
  const directResults = await Promise.all(
    Array.from({ length: CONCURRENCY }, (_, i) => httpGet(originPort, `/bulk/${i}`, { 'x-sp-test': `c${i}` }))
  );
  const directWall = Number(process.hrtime.bigint() - td) / 1e6;
  const directLat = directResults.map((r) => r.ms).sort((a, b) => a - b);
  const directAvg = directLat.reduce((a, b) => a + b, 0) / directLat.length;
  console.log(
    `[6b] 直连基线 wall=${directWall.toFixed(1)}ms avg=${directAvg.toFixed(1)}ms p95=${pct(directLat, 95).toFixed(1)}ms ` +
      `（隧道/直连延迟比 ${(avg / Math.max(directAvg, 0.01)).toFixed(2)}x）`
  );

  // 6c) 复用同一条本地连接（浏览器 keep-alive）的稳态转发延迟
  const keepAgent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  const keepLat = [];
  let keepOk = true;
  for (let i = 0; i < 20; i++) {
    const r = await httpGet(local.port, `/keep/${i}`, { 'x-sp-test': `k${i}` }, keepAgent);
    keepOk = keepOk && r.status === 200;
    keepLat.push(r.ms);
  }
  keepAgent.destroy();
  const keepAvg = keepLat.reduce((a, b) => a + b, 0) / keepLat.length;
  const keepSorted = [...keepLat].sort((a, b) => a - b);
  check('keep-alive 20 个请求全部 200', keepOk);
  console.log(
    `[6c] keep-alive 单连接 20 请求：avg=${keepAvg.toFixed(2)}ms p50=${pct(keepSorted, 50).toFixed(2)}ms ` +
      `p95=${pct(keepSorted, 95).toFixed(2)}ms（稳态转发延迟）`
  );

  // 7) WFP 指标（client 周期性打印，interval=1000ms）
  const metricLine = await state.client.waitForLine(/^sp-shield: metrics tx_bytes=\d+/, 10000);
  const kv = {};
  for (const m of metricLine.matchAll(/([a-z_]+)=(\d+)/g)) kv[m[1]] = Number(m[2]);
  check('指标 tx_cells > 0', kv.tx_cells > 0, `tx_cells=${kv.tx_cells}`);
  check('指标 rx_cells > 0', kv.rx_cells > 0, `rx_cells=${kv.rx_cells}`);
  check('指标 tx_bytes > 0', kv.tx_bytes > 0, `tx_bytes=${kv.tx_bytes}`);
  console.log(
    `[7] WFP 指标 tx_cells=${kv.tx_cells} rx_cells=${kv.rx_cells} rekey_count=${kv.rekey_count} ` +
      `tx_bytes=${kv.tx_bytes} rx_bytes=${kv.rx_bytes} pad_bytes=${kv.pad_bytes} dropped_cells=${kv.dropped_cells}`
  );

  // 8) probe 健康检查（新会话）
  const probe = spawnSync(
    RUNNER.cmd,
    [...RUNNER.prefix, 'probe', '--server', serveAddr, '--deriv', derivPath, '--target', `127.0.0.1:${originPort}`],
    { encoding: 'utf8', windowsHide: true }
  );
  const probeOut = (probe.stdout || '').trim();
  if (probe.status !== 0) {
    throw new Error(`probe 失败 (exit=${probe.status})\n${probeOut}\n${probe.stderr || ''}`);
  }
  const probeMetrics = probeOut.split('\n').find((l) => l.includes('probe metrics')) || '';
  const probeHandshake = probeOut.split('\n').find((l) => l.includes('probe handshake')) || '';
  console.log(`[8] ${probeHandshake.trim()}`);
  console.log(`    ${probeMetrics.trim()}`);
  check('probe 握手成功', /probe handshake ok/.test(probeOut));
  check('probe 开流成功（target 可达）', /probe stream target=.*result=opened/.test(probeOut));

  // 9) 断线重连：停掉 serve 再原地址重启，client 应自动重连并恢复转发
  console.log('[9] 停止 serve 并原地址重启，验证 client 自动重连 ...');
  await state.serve.stop();
  state.serve = null;
  await sleep(600);
  state.serve = new Proc('serve2', ['serve', '--listen', serveAddr, '--key', keyPath, '--padding', 'balanced']);
  await state.serve.waitForLine(/^sp-shield: serve ready /, 20000);
  const reconnectStart = Date.now();
  let recovered = false;
  let attempts = 0;
  let lastErr = '';
  for (attempts = 1; attempts <= 20; attempts++) {
    try {
      const r = await httpGet(local.port, '/reconnect', { 'x-sp-test': 'reconnect' });
      if (r.status === 200 && JSON.parse(r.body).headers['x-sp-test'] === 'reconnect') {
        recovered = true;
        break;
      }
      lastErr = `status=${r.status}`;
    } catch (e) {
      lastErr = e.message;
    }
    await sleep(500);
  }
  const recoverMs = Date.now() - reconnectStart;
  check(
    'client 断线后自动重连并恢复转发',
    recovered,
    `尝试 ${attempts} 次, 恢复耗时 ${recoverMs}ms${recovered ? '' : `, 最后错误: ${lastErr}`}`
  );
  check(
    'client 记录了会话丢失并重连',
    state.client.lines.some((l) => /client session lost; reconnecting/.test(l)),
    state.client.lines.filter((l) => /session/.test(l)).slice(-3).join(' | ') || '(无)'
  );
  console.log(`[9b] 重连成功：恢复耗时 ${recoverMs}ms，serve 重启后继续转发 HTTP 200`);

  // 10) stderr 干净
  const bad = (lines) => lines.filter((l) => /error|panic|exception/i.test(l));
  const badServe = bad(state.serve.errLines);
  const badClient = bad(state.client.errLines);
  check('serve stderr 无 error/panic', badServe.length === 0, badServe.join(' | ') || 'stderr 无输出');
  check('client stderr 无 error/panic', badClient.length === 0, badClient.join(' | ') || 'stderr 无输出');

  // 11) 可选 qos
  if (WITH_QOS && !RUNNER.isNode) {
    console.log('[11] qos 门禁基准 ...');
    const q = spawnSync(RUNNER.cmd, [...RUNNER.prefix, 'qos', '--bytes', '67108864', '--streams', '4'], { encoding: 'utf8', windowsHide: true });
    console.log((q.stdout || '').trim());
    if ((q.stderr || '').trim()) console.log((q.stderr || '').trim());
    check('qos 基准返回 0', q.status === 0, `exit=${q.status}`);
    console.log(`    ${(q.stdout || '').split('\n').find((l) => l.includes('qos result')) || ''}`);
  }

  console.log(
    `\n=== E2E PASS ===\n` +
      `并发 ${CONCURRENCY}: ${rps.toFixed(1)} req/s, avg ${avg.toFixed(1)} ms, p95 ${pct(lat, 95).toFixed(1)} ms, ${mbps.toFixed(2)} MB/s\n` +
      `直连基线: avg ${directAvg.toFixed(1)} ms, p95 ${pct(directLat, 95).toFixed(1)} ms\n` +
      `WFP: tx_cells=${kv.tx_cells} rx_cells=${kv.rx_cells} rekey_count=${kv.rekey_count}\n` +
      `断线重连: ${recoverMs} ms 恢复\n` +
      `probe: ${probeHandshake.replace(/^sp-shield:\s*/, '')}\n` +
      `总耗时 ${((Date.now() - tStart) / 1000).toFixed(2)} s`
  );
}

try {
  await main();
} catch (e) {
  failed = true;
  console.error(`\n[e2e] FAILED: ${e && e.message ? e.message : e}`);
  for (const p of [state.client, state.serve]) if (p) p.dump(p.name);
  console.error('\n=== E2E FAIL ===');
} finally {
  try {
    if (state.client) await state.client.stop();
  } catch {
    /* ignore */
  }
  try {
    if (state.serve) await state.serve.stop();
  } catch {
    /* ignore */
  }
  if (state.origin) {
    try {
      state.origin.closeAllConnections?.();
    } catch {
      /* ignore */
    }
    await new Promise((r) => state.origin.close(r));
  }
  if (KEEP) {
    console.log(`[keep] 临时目录保留: ${WORK}`);
  } else if (!failed) {
    fs.rmSync(WORK, { recursive: true, force: true });
  }
  process.exitCode = failed ? 1 : 0;
}
