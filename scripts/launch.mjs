#!/usr/bin/env node
// scripts/launch.mjs — cross-platform "prepare + start + open the browser", used by scripts/start-windows.bat,
// scripts/start-windows.ps1 and scripts/start.sh (docs/DEPLOY.md).
//
//   node scripts/launch.mjs [--port 3000] [--host ::] [--tls off|on|wfp] [--ask-tls] [--no-ask-tls] [--no-open] [--no-setup] [--scripts sandbox] [--test-mode 1] [--room-code ARK1] [setup options…]
//
//   0. Encryption for THIS start: unless --tls / SP_TLS_CHOICE / SP_TLS already says otherwise, an interactive launch
//      asks once — 1) TLS off (plain; a reverse proxy/tunnel terminates TLS), 2) TLS on (native HTTPS/WSS, the default),
//      3) only WFP+SPC (managed HTTPS/WSS edge on --port, local WFP and loopback origin + SP-Seal). A non-interactive launch
//      (service, pipe, SP_NO_PROMPT=1) keeps the default `on`; --no-ask-tls skips the question, --ask-tls forces it.
//   1. If our server already answers on the port, just open the browser (double-clicking twice is harmless; no prompt).
//   2. An update package extracted over the folder (UPDATE.json) is finished (server/update.js; the server does it too,
//      for the routes that skip this script); one that does not fit this install stops here with the message.
//   3. node tools/setup.mjs --quiet (dependencies, vendor libs, art download / resume, optional local extraction);
//      setup options such as --no-assets, --no-local, --local, --game <dir>, -y are passed through.
//   4. node server/index.js (PORT / HOST from the options or the environment; SP_COMBAT / SP_VERIFY / TRUST_PROXY /
//      DEBUG are inherited; --scripts off | sandbox | trusted | trusted-force sets SP_PLUGIN_SCRIPTS for it, the plugin
//      script mode of docs/PLUGINS.md §13 — scripts/start-windows-sandbox.bat is `--scripts sandbox` on a double click).
//      --test-mode off | 1 | force sets SP_TEST_MODE for it (docs/DEPLOY.md 测试控制台): off removes an inherited value,
//      a bare --test-mode means 1. 1 enables test rooms on a local or LAN listener, including a wildcard
//      bind when every interface address is private. A public address or a wildcard bind on a machine
//      with a public address is refused with a Chinese hint unless the value is force. An unrecognised
//      SP_TEST_MODE word stays off and warns.
//      --room-code ABCD (4 letters or digits) fixes the alliance key of THIS server instance: every room it creates
//      uses it. It is passed to server/index.js as an argument, not read from the environment and not persisted, so
//      starting again without it is random again. A fixed key is easier to guess than a random one: keep it to a
//      private / LAN server.
//      then — once /healthz answers — prints the addresses to share and opens http://localhost:<port> (not with
//      --no-open, SP_NO_BROWSER=1, or on a Linux box without a display).
// Ctrl+C stops the server (it gets the signal from the terminal itself); the exit code is the server's.

import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import { isIP } from 'node:net';
import { ROOM_CODE_LEN } from '../shared/constants.js';
import { resolveTls } from '../server/secure/tls.js';
import { TLS_CHOICES, applyTlsChoice, describeTlsChoice, isTlsChoice } from './tlsMode.mjs';
import readline from 'node:readline/promises';
// 打开浏览器只有一份实现（走 shell 关联 = 默认浏览器，且不会把浏览器拉成提权）
import { openBrowser as openInBrowser } from './open-browser.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const IS_WIN = process.platform === 'win32';

if (Number(process.versions.node.split('.')[0]) < 22) {
  console.error(`Node.js ${process.versions.node} 太旧，需要 22 或更高（22 / 24 LTS）：https://nodejs.org/zh-cn/download`);
  process.exit(1);
}

const { c, mark } = await import('../tools/setup.mjs');
const { probePort, probeTls, classifyAddresses, hostUrl, KIND_LABEL } = await import('../tools/doctor.mjs');
const { applyPendingUpdate, UPDATE_FILE } = await import('../server/update.js');
const { parseTestModeEnv, testModeGate, unrecognizedTestMode } = await import('../server/testMode.js');

/** The values --scripts takes: off, or a mode server/plugins/policy.js reads from SP_PLUGIN_SCRIPTS. */
export const SCRIPT_MODES = Object.freeze(['off', 'sandbox', 'trusted', 'trusted-force']);
/** The values --test-mode takes. `1` is the local/LAN switch; `force` is the public-listener override. */
export const TEST_MODE_FLAGS = Object.freeze(['off', '1', 'force']);
/** `--room-code` takes exactly four letters or digits (the join field's shape). */
const ROOM_CODE_RE = new RegExp(`^[A-Z0-9]{${ROOM_CODE_LEN}}$`);

export function parseArgs(argv) {
  const o = { port: Number(process.env.PORT) || 3000, host: process.env.HOST || '::', hostExplicit: !!process.env.HOST, open: !/^(1|true|yes)$/i.test(process.env.SP_NO_BROWSER || ''), setup: true, setupArgs: [], help: false, scripts: undefined, testMode: undefined, roomCode: undefined, tls: undefined, askTls: false, noAskTls: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const [k, v] = a.split('=');
    const val = () => (v !== undefined ? v : argv[++i]);
    if (k === '--port') o.port = Number(val()) || o.port;
    else if (k === '--host') { o.host = val() || o.host; o.hostExplicit = true; }
    else if (k === '--tls') o.tls = String(val() ?? '').trim().toLowerCase();
    else if (a === '--ask-tls') o.askTls = true;
    else if (a === '--no-ask-tls') o.noAskTls = true;
    else if (a === '--no-open') o.open = false;
    else if (a === '--no-setup') o.setup = false;
    else if (k === '--scripts') o.scripts = val() ?? '';
    else if (k === '--test-mode') o.testMode = v !== undefined ? v : argv[i + 1] && !argv[i + 1].startsWith('-') ? argv[++i] : '1';
    else if (k === '--room-code') o.roomCode = v !== undefined ? v : argv[i + 1] && !argv[i + 1].startsWith('-') ? argv[++i] : '';
    else if (a === '-h' || a === '--help') o.help = true;
    else if (a === '--game') o.setupArgs.push(a, argv[++i] ?? '');
    else o.setupArgs.push(a);
  }
  return o;
}

/** The server's environment: PORT / HOST, SP_PLUGIN_SCRIPTS from --scripts, SP_TEST_MODE from --test-mode. The fixed key is an argument in main(), not an env var. */
export function serverEnv(o, base = process.env) {
  const env = { ...base, PORT: String(o.port), HOST: o.host };
  // An SP_ROOM_CODE left in the environment by an older build / profile is not a setting any more: this build takes
  // the fixed key as the --room-code argument only, so the child must not inherit a misleading value.
  delete env.SP_ROOM_CODE;
  if (o.scripts === 'off') delete env.SP_PLUGIN_SCRIPTS;
  else if (o.scripts) env.SP_PLUGIN_SCRIPTS = o.scripts;
  if (o.testMode === 'off') delete env.SP_TEST_MODE;
  else if (o.testMode) env.SP_TEST_MODE = o.testMode;
  if (o.tls === 'auto') env.SP_TLS = 'auto';
  else if (o.tls) applyTlsChoice(env, o.tls);
  return env;
}

/**
 * Ask once which encryption this start uses. Returns 'on' when the launch is not interactive (a service, a pipe,
 * SP_NO_PROMPT=1) so nothing can block a boot; --ask-tls forces the question, --no-ask-tls suppresses it.
 * @param {{ tls?: string, askTls?: boolean, noAskTls?: boolean }} o
 * @returns {Promise<'off' | 'on' | 'wfp' | 'auto'>}
 */
export async function resolveTlsChoice(o) {
  if (o.tls) return o.tls;
  const fromEnv = String(process.env.SP_TLS_CHOICE ?? '').trim().toLowerCase();
  if (fromEnv) {
    if (!isTlsChoice(fromEnv)) throw new RangeError(`SP_TLS_CHOICE 只接受 ${TLS_CHOICES.join(' / ')}`);
    return fromEnv;
  }
  const tlsEnv = String(process.env.SP_TLS ?? '').trim().toLowerCase();
  if (['off', 'on', 'auto'].includes(tlsEnv)) return tlsEnv;
  const interactive = o.askTls || (!o.noAskTls && process.stdin.isTTY && process.stdout.isTTY
    && !/^(1|true|yes)$/i.test(process.env.SP_NO_PROMPT || ''));
  if (!interactive) return 'on';
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    console.log('\n本次启动是否附加 TLS 加密？ · TLS for this start');
    for (const [i, choice] of TLS_CHOICES.entries()) console.log(`  ${i + 1}) ${describeTlsChoice(choice)}`);
    for (let attempt = 0; attempt < 3; attempt++) {
      let answer;
      try { answer = (await rl.question('请选择 1 / 2 / 3（默认 2 · TLS on）: ')).trim(); } catch { return 'on'; }
      if (!answer) return 'on';
      if (['1', 'off', 'no', 'n'].includes(answer.toLowerCase())) return 'off';
      if (['2', 'on', 'yes', 'y'].includes(answer.toLowerCase())) return 'on';
      if (['3', 'wfp', 'wfp+spc', 'spc', 'w'].includes(answer.toLowerCase())) return 'wfp';
      console.log(c.warn('  没看懂这个选择，请输入 1、2 或 3。'));
    }
    console.log(c.warn('  连续三次没有有效输入，使用默认 2) TLS on。'));
    return 'on';
  } finally {
    rl.close();
  }
}

function openBrowser(url) {
  return openInBrowser(url) !== null;
}

/**
 * Chinese startup hint for a refused `1` or an unrecognised SP_TEST_MODE. `interfaces` is a test snapshot.
 * @param {{ host?: string }} o @param {NodeJS.ProcessEnv} env @param {{ warn?: (s: string) => void }} [log]
 * @param {object} [interfaces]
 */
export function warnTestMode(o, env, log = console, interfaces) {
  const raw = env && env.SP_TEST_MODE;
  const unknown = unrecognizedTestMode(raw);
  if (unknown) { log.warn?.(unknown); return; }
  const mode = parseTestModeEnv(raw);
  if (mode === 'off') return;
  const gate = testModeGate(mode, o && o.host, interfaces);
  if (gate.warn && mode === 'local') log.warn?.(gate.warn);
}

function printShare(port, scheme = 'http', mode = '') {
  const addrs = classifyAddresses().filter((a) => a.kind === 'lan' || a.kind === 'vpn' || a.kind === 'public');
  const line = c.dim('─'.repeat(56));
  const withScheme = (url) => url.replace(/^http:\/\//, `${scheme}://`);
  console.log(`\n${line}`);
  console.log(`${mark.ok} ${c.bold('服务器已启动')}   本机打开：${c.cyan(`${scheme}://localhost:${port}`)}`);
  if (mode) console.log(`  加密：    ${describeTlsChoice(mode)}`);
  if (addrs.length) {
    console.log('  发给朋友（需要能访问这台电脑的网络）：');
    for (const a of addrs.slice(0, 4)) console.log(`    ${c.cyan(withScheme(hostUrl(a.address, port)))}  ${c.dim(KIND_LABEL[a.kind])}`);
  } else {
    console.log(c.warn('  没有检测到可以分享的地址：朋友暂时无法连接（检查网线/Wi-Fi）。'));
  }
  console.log(c.dim('  建房后把 4 位「同盟密钥」或「复制链接」（…/?room=密钥）发给朋友。'));
  console.log(c.dim('  朋友打不开？运行 node tools/doctor.mjs 检查防火墙。按 Ctrl+C 停止服务器。'));
  console.log(`${line}\n`);
}

const localProbeHost = host => host === '::' ? '::1' : host === '0.0.0.0' ? '127.0.0.1' : host;

async function waitHealthy(port, child, timeoutMs = 30000, scheme = 'http') {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until && child.exitCode === null) {
    if (scheme === 'https') {
      // probePort only speaks plain HTTP; with SP_TLS the port is TLS-only.
      try { if (await probeTls(port)) return true; } catch { /* not up yet */ }
    } else {
      const p = await probePort(port);
      if (p.state === 'ours') return true;
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  return false;
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o.help) {
    const src = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n');
    const end = src.findIndex((l, i) => i > 0 && !l.startsWith('//'));
    console.log(src.slice(1, end).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
    return 0;
  }
  if (o.scripts !== undefined && !SCRIPT_MODES.includes(o.scripts)) {
    console.error(`${mark.err} --scripts 只接受 ${SCRIPT_MODES.join(' / ')}（插件脚本模式，docs/PLUGINS.md §13） · --scripts takes ${SCRIPT_MODES.join(' / ')}`);
    return 2;
  }
  if (o.testMode !== undefined && !TEST_MODE_FLAGS.includes(o.testMode)) {
    console.error(`${mark.err} --test-mode 只接受 ${TEST_MODE_FLAGS.join(' / ')}（测试房间，docs/DEPLOY.md） · --test-mode takes ${TEST_MODE_FLAGS.join(' / ')}`);
    return 2;
  }
  if (o.roomCode !== undefined && !ROOM_CODE_RE.test(String(o.roomCode).trim().toUpperCase())) {
    console.error(`${mark.err} --room-code 只接受 ${ROOM_CODE_LEN} 位字母或数字（例如 ARK1），不传则随机（固定同盟密钥） · --room-code takes ${ROOM_CODE_LEN} letters or digits; omit it for a random key`);
    return 2;
  }
  if (o.tls !== undefined && o.tls !== 'auto' && !isTlsChoice(o.tls)) {
    console.error(`${mark.err} --tls 只接受 off / on / wfp · --tls takes off / on / wfp`);
    return 2;
  }
  // A server that already answers is only opened: the encryption choice cannot change the running process, so do not
  // ask. Plain HTTP first, then HTTPS (the running instance may be either).
  let before = await probePort(o.port, o.host);
  let runningScheme = before.state === 'ours' ? 'http' : null;
  if (!runningScheme) {
    try {
      const host = o.hostExplicit && isIP(o.host) ? localProbeHost(o.host) : '127.0.0.1';
      before = { state: 'ours', ...await probeTls(o.port, host) };
      runningScheme = 'https';
    } catch { /* not ours */ }
  }
  if (before.state === 'ours') {
    const wfp = before.transport === 'https+wfp' && before.health?.secure?.seal?.enabled;
    if ((o.tls ?? process.env.SP_TLS_CHOICE)?.trim().toLowerCase() === 'wfp' && !wfp) {
      console.error(`${mark.err} 端口 ${o.port} 上的服务没有启用 WFP+SPC。请先停止旧服务，或另选 --port。`);
      return 1;
    }
    if (wfp) {
      const { displayHost } = await import('../server/http/boot.js');
      const url = `https://${displayHost(o.hostExplicit ? o.host : '127.0.0.1')}:${o.port}`;
      console.log(`${mark.ok} WFP+SPC 网关已在运行：${url}`);
      if (o.open) openBrowser(url);
      return 0;
    }
    console.log(`${mark.ok} 服务器已经在运行（端口 ${o.port}），直接打开浏览器。`);
    if (o.scripts !== undefined) console.log(c.warn(`  --scripts ${o.scripts} 不会改变正在运行的服务器：先停止它（关掉它的窗口），再重新启动。`));
    if (o.testMode !== undefined) console.log(c.warn(`  --test-mode ${o.testMode} 不会改变正在运行的服务器：先停止它（关掉它的窗口），再重新启动。`));
    if (o.roomCode !== undefined) console.log(c.warn(`  --room-code 不会改变正在运行的服务器：先停止它（关掉它的窗口），再重新启动。`));
    if (o.tls !== undefined) console.log(c.warn(`  --tls ${o.tls} 不会改变正在运行的服务器：先停止它（关掉它的窗口），再重新启动。`));
    if (fs.existsSync(path.join(ROOT, UPDATE_FILE))) {
      console.log(c.warn(`  解压过的更新包还没有应用：正在运行的仍是旧版本。先停止它（关掉它的窗口；开机自启用 install-service-windows.ps1 -Restart），再重新启动即可。`));
    }
    printShare(o.port, runningScheme, '');
    if (o.open) openBrowser(`${runningScheme}://localhost:${o.port}`);
    return 0;
  }
  if (before.state !== 'free') {
    console.error(`${mark.err} 端口 ${o.port} 被其他程序占用或无权限（${before.code || before.state}）。`);
    console.error(`  换一个端口：${IS_WIN ? 'scripts\\start-windows.bat --port 3001' : 'scripts/start.sh --port 3001'}`);
    return 1;
  }

  // Encryption choice for THIS start: --tls, SP_TLS_CHOICE or SP_TLS skip the question; an interactive fresh start
  // asks (default 2). A non-interactive start keeps `on`, so services and pipes never block.
  try {
    o.tls = await resolveTlsChoice(o);
  } catch (e) {
    console.error(`${mark.err} ${e.message}`);
    return 2;
  }
  // The same resolution the server child will do (SP_TLS / SP_TLS_CERT): print and open the scheme that will answer.
  // A certificate that cannot be created is a boot error (the child would fail the same way), not something to hide
  // by silently opening http: let it propagate with the real message.
  const tlsInfo = resolveTls({
    log: { info() {}, warn() {}, error() {} },
    tls: { enabled: o.tls === 'auto' ? 'auto' : o.tls === 'on' ? 'on' : 'off' },
  });
  const scheme = tlsInfo?.enabled ? 'https' : 'http';
  const localUrl = `${scheme}://localhost:${o.port}`;

  // before setup: setup and the server then see the new version's files (its message explains a refusal)
  if (applyPendingUpdate(ROOT).state === 'failed') return 1;

  if (o.setup) {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'setup.mjs'), '--quiet', ...o.setupArgs], { cwd: ROOT, stdio: 'inherit' });
    if (r.status !== 0) { console.error(`${mark.err} 准备步骤失败（见上方）。`); return r.status || 1; }
  }

  const env = serverEnv(o);
  warnTestMode(o, env);
  if (o.tls === 'wfp') {
    // The launcher owns all three listeners. Import the game only after setup has installed its dependencies.
    for (const key of ['SP_PLUGIN_SCRIPTS', 'SP_TEST_MODE', 'SP_ROOM_CODE', 'SP_TLS', 'SP_SEAL', 'HOST']) {
      if (env[key] == null) delete process.env[key];
      else process.env[key] = env[key];
    }
    const { runMain } = await import('../server/http/boot.js');
    await runMain(async () => {
      const srv = await startWfpGame({ port: o.port, host: o.hostExplicit ? o.host : '127.0.0.1',
        game: { roomCode: o.roomCode?.trim().toUpperCase() },
        onFailure: err => { console.error(`${mark.err} ${err.message}`); process.exit(1); } });
      console.log(`${mark.ok} WFP 全链路自检通过 · HTTPS/WSS → WFP → 本机游戏源站 · SP-Seal 已启用`);
      console.log(`  HTTPS 回源地址：${srv.url}（FRP 需支持 HTTPS 回源或 TLS 透传）`);
      if (o.open && !openBrowser(srv.url)) console.log(c.dim(`请手动访问 ${srv.url}`));
      return srv;
    });
    return process.exitCode ?? 0;
  }
  const serverArgs = [path.join(ROOT, 'server', 'index.js')];
  // one instance only: the child reads this argument at startup; nothing is written to the environment or to disk
  if (o.roomCode) serverArgs.push('--room-code', String(o.roomCode).trim().toUpperCase());
  const child = spawn(process.execPath, serverArgs, { cwd: ROOT, env, stdio: 'inherit' });
  const forward = (sig) => { if (child.exitCode === null) { try { child.kill(sig); } catch { /* gone */ } } };
  // SIGINT reaches the server straight from the terminal (same process group / console); forwarding it too would make
  // the server's second-signal path force-exit. Other signals (service managers, `kill`) are forwarded.
  process.on('SIGINT', () => {});
  for (const sig of ['SIGTERM', 'SIGHUP', 'SIGBREAK']) { try { process.on(sig, () => forward(sig === 'SIGBREAK' ? 'SIGTERM' : sig)); } catch { /* unsupported here */ } }

  const exited = new Promise((resolve) => child.on('exit', (code, signal) => resolve(code ?? (signal ? 0 : 1))));
  if (await waitHealthy(o.port, child, 30000, scheme)) {
    printShare(o.port, scheme, o.tls);
    if (o.open && !openBrowser(localUrl)) console.log(c.dim(`（未能自动打开浏览器，请手动访问 ${localUrl}）`));
  }
  return exited;
}

/** Start a private origin and put the HTTPS listener on the user's port. Never fall back to a direct proxy. */
export async function startWfpGame({ port, host = '127.0.0.1', game = {}, tlsOptions, bin,
  localDir = path.join(ROOT, '.sp-shield', 'local'), onFailure } = {}) {
  if (host === 'localhost') host = '127.0.0.1';
  if (!isIP(host)) throw new Error('WFP 网关 --host 需填写 IP 地址或 localhost');
  const { startServer } = await import('../server/index.js');
  const { displayHost } = await import('../server/http/boot.js');
  const { startEdge } = await import('./shield-edge.mjs');
  const origin = await startServer({ ...game, host: '127.0.0.1', ingressHost: host, port: 0, tls: false, seal: true });
  let edge, closing, failure;
  const close = () => closing ??= origin.close().finally(() => edge?.close());
  try {
    edge = await startEdge({ port, host, mode: 'wfp', target: `127.0.0.1:${origin.port}`, bin, localDir, tlsOptions,
      onFailure: err => {
        failure = err;
        if (edge && !closing) close().finally(() => onFailure?.(err));
      } });
    if (failure) throw failure;
    const { health, transport } = await probeTls(edge.port, localProbeHost(host), 10_000);
    if (transport !== 'https+wfp' || health.secure?.tls !== false || !health.secure?.seal?.enabled) {
      throw new Error('WFP 或 SP-Seal 未就绪');
    }
    return { port: edge.port, host, url: `https://${displayHost(host)}:${edge.port}`, secure: edge.secure,
      studio: origin.studio, close };
  } catch (err) {
    await close();
    throw err;
  }
}

// Same convention as tools/setup.mjs: the helpers above are importable, but only running this file starts anything.
// Without the guard, importing launch.mjs would fall through to main() in the background and bind a port.
function isMain() {
  try { return !!process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); } catch { return false; }
}

if (isMain()) {
  main().then((code) => { process.exitCode = code; }, (e) => { console.error(e?.stack || e); process.exitCode = 1; });
}
