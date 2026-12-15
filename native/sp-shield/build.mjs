#!/usr/bin/env node
// sp-shield 构建脚本（无第三方依赖）
//
//   node build.mjs             cargo build --release，复制 exe + wfp.dll 到 bin/，打印版本与 SHA-256
//   node build.mjs --check     只校验：不构建、不复制，核对产物与哈希、跑一次 --version
//   node build.mjs --dll <p>   指定 wfp.dll 源路径（默认 SP_WFP_DLL 或内置路径）
//
// 产物：native/sp-shield/bin/sp-shield.exe + bin/wfp.dll（同目录，运行时优先加载）

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const BIN = path.join(ROOT, 'bin');
const EXE_NAME = process.platform === 'win32' ? 'sp-shield.exe' : 'sp-shield';
const REL_EXE = path.join(ROOT, 'target', 'release', EXE_NAME);
const BIN_EXE = path.join(BIN, EXE_NAME);
const BIN_DLL = path.join(BIN, 'wfp.dll');
const DEFAULT_DLL = path.resolve(ROOT, '../../../wfp-minimal/dist/dynamic/lib/windows-x64/wfp.dll');

const argv = process.argv.slice(2);
const CHECK = argv.includes('--check');
const KEEP = argv.includes('--keep');
let dllOverride = null;
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--dll') dllOverride = argv[++i];
  else if (a.startsWith('--dll=')) dllOverride = a.slice(6);
}

function fail(msg) {
  console.error(`build: ERROR ${msg}`);
  process.exit(1);
}

function sha256(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function fmtSize(n) {
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(2)} MiB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KiB`;
  return `${n} B`;
}

function resolveDll() {
  const candidates = [];
  if (dllOverride) candidates.push({ p: path.resolve(dllOverride), src: '--dll 参数', hard: true });
  if (process.env.SP_WFP_DLL) {
    candidates.push({ p: path.resolve(process.env.SP_WFP_DLL), src: '环境变量 SP_WFP_DLL', hard: true });
  }
  // 权威来源是 wfp-minimal 的 dist 产物；bin 里只是上次的副本，放最后兜底。
  candidates.push({ p: path.resolve(DEFAULT_DLL), src: '内置默认路径', hard: false });
  candidates.push({ p: BIN_DLL, src: 'bin 目录已有副本', hard: false });
  const tried = [];
  for (const c of candidates) {
    if (fs.existsSync(c.p) && fs.statSync(c.p).isFile()) return c;
    tried.push(`${c.p} (${c.src})`);
    if (c.hard) break;
  }
  fail(`找不到 wfp.dll，已尝试：\n  ${tried.join('\n  ')}`);
}

function cargoBin() {
  if (process.env.CARGO) return process.env.CARGO;
  const candidate = path.join(os.homedir(), '.cargo', 'bin', process.platform === 'win32' ? 'cargo.exe' : 'cargo');
  if (fs.existsSync(candidate)) return candidate;
  return 'cargo';
}

function printVersion(exe) {
  const r = spawnSync(exe, ['--version'], { encoding: 'utf8' });
  if (r.status !== 0) {
    fail(`运行 ${exe} --version 失败（exit=${r.status}）\n${r.stdout || ''}${r.stderr || ''}`);
  }
  const out = (r.stdout || '').trim();
  console.log('--- 版本 ---');
  console.log(out);
  if (!/ABI 0x00010000/.test(out)) {
    fail(`版本输出中未发现 ABI 0x00010000:\n${out}`);
  }
  return out;
}

if (CHECK) {
  console.log('build: --check 只校验，不构建、不复制');
  if (!fs.existsSync(BIN_EXE)) fail(`缺少构建产物 ${BIN_EXE}（先运行 node build.mjs）`);
  if (!fs.existsSync(REL_EXE)) fail(`缺少 cargo 产物 ${REL_EXE}`);
  if (!fs.existsSync(BIN_DLL)) fail(`缺少 ${BIN_DLL}`);
  const hRel = sha256(REL_EXE);
  const hBin = sha256(BIN_EXE);
  if (hRel !== hBin) fail(`bin 中 exe 与 target/release 不一致:\n  ${hBin}\n  ${hRel}`);
  const dll = resolveDll();
  const hSrc = sha256(dll.p);
  const hDst = sha256(BIN_DLL);
  if (hSrc !== hDst) fail(`bin/wfp.dll 与源 DLL 不一致:\n  ${hDst}\n  ${hSrc}`);
  console.log(`OK exe  ${BIN_EXE} (${fmtSize(fs.statSync(BIN_EXE).size)}) sha256=${hBin}`);
  console.log(`OK dll  ${BIN_DLL} sha256=${hDst} (源: ${dll.p})`);
  printVersion(BIN_EXE);
  console.log('build: CHECK PASS');
  process.exit(0);
}

// --- 构建 ---
const cargo = cargoBin();
console.log(`build: 使用 cargo = ${cargo}`);
const build = spawnSync(cargo, ['build', '--release'], { cwd: ROOT, stdio: 'inherit' });
if (build.error) fail(`无法运行 cargo: ${build.error.message}`);
if (build.status !== 0) fail(`cargo build --release 失败（exit=${build.status}）`);

if (!fs.existsSync(REL_EXE)) fail(`构建成功但找不到 ${REL_EXE}`);

fs.mkdirSync(BIN, { recursive: true });
fs.copyFileSync(REL_EXE, BIN_EXE);

const dll = resolveDll();
fs.copyFileSync(dll.p, BIN_DLL);

console.log('--- 产物 ---');
const rows = [
  ['sp-shield.exe (target/release)', REL_EXE],
  ['sp-shield.exe (bin)', BIN_EXE],
  ['wfp.dll (bin)', BIN_DLL],
];
for (const [label, file] of rows) {
  const st = fs.statSync(file);
  console.log(`${label}\n  path   ${file}\n  size   ${fmtSize(st.size)} (${st.size} bytes)\n  sha256 ${sha256(file)}`);
}
console.log(`wfp.dll 来源: ${dll.src} -> ${dll.p}`);
printVersion(BIN_EXE);
if (!KEEP) {
  // 无额外临时文件需要清理；--keep 仅为对称参数保留
}
console.log('build: OK，可直接运行 bin/sp-shield.exe');
