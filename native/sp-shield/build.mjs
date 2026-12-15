#!/usr/bin/env node
// sp-shield 构建脚本（零第三方依赖，完全脱机自包含）
//
//   node build.mjs             cargo build --release --offline，从 vendor/wfp-minimal 构建或复制共享库到 bin/
//   node build.mjs --check     只校验：不构建、不复制，核对产物与哈希、跑一次 --version
//   node build.mjs --dll <p>   显式指定 wfp 共享库源路径（也可通过环境变量 SP_WFP_DLL）
//
// 产物：native/sp-shield/bin/sp-shield[.exe] + bin/(wfp.dll|libwfp.so|libwfp.dylib)

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const BIN = path.join(ROOT, 'bin');
const VENDOR_WFP = path.join(ROOT, 'vendor', 'wfp-minimal');
const WFP_BUILD_DIR = path.join(ROOT, 'target', 'wfp-build');

const IS_WIN = process.platform === 'win32';
const IS_MAC = process.platform === 'darwin';
const EXE_NAME = IS_WIN ? 'sp-shield.exe' : 'sp-shield';
const LIB_NAME = IS_WIN ? 'wfp.dll' : IS_MAC ? 'libwfp.dylib' : 'libwfp.so';

const REL_EXE = path.join(ROOT, 'target', 'release', EXE_NAME);
const BIN_EXE = path.join(BIN, EXE_NAME);
const BIN_LIB = path.join(BIN, LIB_NAME);

const WFP_CPP_FILES = [
  'src/core/crypto.cpp',
  'src/core/wire.cpp',
  'src/core/session.cpp',
  'src/core/transport.cpp',
  'src/core/config.cpp',
  'src/core/c_api.cpp',
];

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

function findVsInstall() {
  if (!IS_WIN) return null;
  const vswhere = path.join(
    process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)',
    'Microsoft Visual Studio',
    'Installer',
    'vswhere.exe',
  );
  if (!fs.existsSync(vswhere)) return null;
  const r = spawnSync(vswhere, ['-latest', '-products', '*', '-property', 'installationPath'], {
    encoding: 'utf8',
    windowsHide: true,
  });
  const p = (r.stdout || '').trim().split(/\r?\n/)[0]?.trim();
  return p && fs.existsSync(p) ? p : null;
}

function findCmake() {
  const probe = spawnSync('cmake', ['--version'], { encoding: 'utf8', windowsHide: true });
  if (!probe.error && probe.status === 0) return 'cmake';
  if (IS_WIN) {
    const vs = findVsInstall();
    if (vs) {
      const candidate = path.join(vs, 'Common7', 'IDE', 'CommonExtensions', 'Microsoft', 'CMake', 'CMake', 'bin', 'cmake.exe');
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return null;
}

function findBuiltVendorLib() {
  const candidates = IS_WIN
    ? [path.join(WFP_BUILD_DIR, 'Release', LIB_NAME), path.join(WFP_BUILD_DIR, LIB_NAME)]
    : [path.join(WFP_BUILD_DIR, LIB_NAME)];
  return candidates.find((p) => fs.existsSync(p) && fs.statSync(p).isFile()) || null;
}

function buildVendorLib() {
  if (!fs.existsSync(path.join(VENDOR_WFP, 'CMakeLists.txt'))) {
    fail(`找不到内嵌 WFP 源码: ${VENDOR_WFP}`);
  }
  fs.mkdirSync(WFP_BUILD_DIR, { recursive: true });

  const cmake = findCmake();
  if (cmake) {
    console.log(`build: 使用 cmake 从 vendor/wfp-minimal 构建 ${LIB_NAME}`);
    const cfgArgs = ['-S', VENDOR_WFP, '-B', WFP_BUILD_DIR, '-DCMAKE_BUILD_TYPE=Release'];
    const cfg = spawnSync(cmake, cfgArgs, { cwd: ROOT, stdio: 'inherit', windowsHide: true });
    if (cfg.error || cfg.status !== 0) {
      fail(`cmake configure 失败（exit=${cfg.status ?? 'spawn-error'}）`);
    }
    const bldArgs = ['--build', WFP_BUILD_DIR, '--target', 'wfp', '--config', 'Release'];
    const bld = spawnSync(cmake, bldArgs, { cwd: ROOT, stdio: 'inherit', windowsHide: true });
    if (bld.error || bld.status !== 0) {
      fail(`cmake build 失败（exit=${bld.status ?? 'spawn-error'}）`);
    }
    const built = findBuiltVendorLib();
    if (!built) fail(`cmake 构建成功但找不到 ${LIB_NAME}`);
    return built;
  }

  if (!IS_WIN) {
    const outLib = path.join(WFP_BUILD_DIR, LIB_NAME);
    const compilers = ['c++', 'g++', 'clang++'];
    const cxx = compilers.find((c) => {
      const r = spawnSync(c, ['--version'], { encoding: 'utf8' });
      return !r.error && r.status === 0;
    });
    if (!cxx) fail(`找不到 cmake 或 C++ 编译器（c++/g++/clang++），无法构建 ${LIB_NAME}`);
    console.log(`build: 使用 ${cxx} 从 vendor/wfp-minimal 构建 ${LIB_NAME}`);
    const args = [
      '-std=c++20', '-O3', '-fPIC', '-shared', '-fvisibility=hidden',
      '-DWFP_BUILD_SHARED',
      `-I${path.join(VENDOR_WFP, 'include')}`,
      ...WFP_CPP_FILES.map((f) => path.join(VENDOR_WFP, f)),
      ...(IS_MAC ? [] : ['-lpthread']),
      '-o', outLib,
    ];
    const r = spawnSync(cxx, args, { cwd: ROOT, stdio: 'inherit' });
    if (r.error || r.status !== 0) fail(`${cxx} 构建 ${LIB_NAME} 失败`);
    return outLib;
  }

  const vs = findVsInstall();
  const vcvars = vs ? path.join(vs, 'VC', 'Auxiliary', 'Build', 'vcvars64.bat') : null;
  if (!vcvars || !fs.existsSync(vcvars)) {
    fail(`找不到 cmake 或 Visual Studio 构建环境，无法构建 ${LIB_NAME}（也可通过 --dll 或 SP_WFP_DLL 指定）`);
  }
  const outDll = path.join(WFP_BUILD_DIR, LIB_NAME);
  console.log(`build: 使用 MSVC (vcvars64) 从 vendor/wfp-minimal 构建 ${LIB_NAME}`);
  const clCmd = [
    `call "${vcvars}" >nul`,
    'cl /nologo /std:c++20 /O2 /Oi /arch:AVX2 /MT /EHsc /utf-8 /LD /DWFP_BUILD_SHARED ' +
      `/DNOMINMAX /DWIN32_LEAN_AND_MEAN /D_CRT_SECURE_NO_WARNINGS /I"${path.join(VENDOR_WFP, 'include')}" ` +
      `${WFP_CPP_FILES.map((f) => `"${path.join(VENDOR_WFP, f)}"`).join(' ')} ` +
      `"${path.join(VENDOR_WFP, 'src/core/wfp.def')}" /Fe:"${outDll}" /Fo:"${WFP_BUILD_DIR}\\" ws2_32.lib bcrypt.lib`,
  ].join(' && ');
  const r = spawnSync('cmd.exe', ['/d', '/s', '/c', clCmd], { cwd: WFP_BUILD_DIR, stdio: 'inherit', windowsHide: true });
  if (r.error || r.status !== 0 || !fs.existsSync(outDll)) {
    fail(`MSVC 构建 ${LIB_NAME} 失败`);
  }
  return outDll;
}

function resolveLib(allowBuild) {
  if (dllOverride) {
    const p = path.resolve(dllOverride);
    if (!fs.existsSync(p) || !fs.statSync(p).isFile()) fail(`--dll 指定的文件不存在: ${p}`);
    return { p, src: '--dll 参数' };
  }
  if (process.env.SP_WFP_DLL) {
    const p = path.resolve(process.env.SP_WFP_DLL);
    if (!fs.existsSync(p) || !fs.statSync(p).isFile()) fail(`环境变量 SP_WFP_DLL 指向的文件不存在: ${p}`);
    return { p, src: '环境变量 SP_WFP_DLL' };
  }
  if (allowBuild) {
    return { p: buildVendorLib(), src: '内嵌 vendor/wfp-minimal 构建' };
  }
  const built = findBuiltVendorLib();
  if (built) return { p: built, src: '内嵌 vendor/wfp-minimal 构建产物' };
  if (fs.existsSync(BIN_LIB) && fs.statSync(BIN_LIB).isFile()) {
    return { p: BIN_LIB, src: 'bin 目录已有副本' };
  }
  fail(`找不到 ${LIB_NAME}，请先运行: node native/sp-shield/build.mjs`);
}

function cargoBin() {
  if (process.env.CARGO) return process.env.CARGO;
  const candidate = path.join(os.homedir(), '.cargo', 'bin', IS_WIN ? 'cargo.exe' : 'cargo');
  if (fs.existsSync(candidate)) return candidate;
  return 'cargo';
}

function printVersion(exe) {
  const r = spawnSync(exe, ['--version'], { encoding: 'utf8', windowsHide: true });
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
  if (!fs.existsSync(BIN_EXE)) fail(`缺少构建产物 ${BIN_EXE}（先运行 node native/sp-shield/build.mjs）`);
  if (!fs.existsSync(REL_EXE)) fail(`缺少 cargo 产物 ${REL_EXE}`);
  if (!fs.existsSync(BIN_LIB)) fail(`缺少 ${BIN_LIB}`);
  const hRel = sha256(REL_EXE);
  const hBin = sha256(BIN_EXE);
  if (hRel !== hBin) fail(`bin 中可执行文件与 target/release 不一致:\n  ${hBin}\n  ${hRel}`);
  const lib = resolveLib(false);
  const hSrc = sha256(lib.p);
  const hDst = sha256(BIN_LIB);
  if (hSrc !== hDst) fail(`bin/${LIB_NAME} 与源库不一致:\n  ${hDst}\n  ${hSrc}`);
  console.log(`OK exe  ${BIN_EXE} (${fmtSize(fs.statSync(BIN_EXE).size)}) sha256=${hBin}`);
  console.log(`OK lib  ${BIN_LIB} sha256=${hDst} (源: ${lib.p})`);
  printVersion(BIN_EXE);
  console.log('build: CHECK PASS');
  process.exit(0);
}

// --- 脱机构建 ---
const cargo = cargoBin();
console.log(`build: 使用 cargo = ${cargo}`);
const build = spawnSync(cargo, ['build', '--release', '--offline'], { cwd: ROOT, stdio: 'inherit' });
if (build.error) fail(`无法运行 cargo: ${build.error.message}`);
if (build.status !== 0) fail(`cargo build --release --offline 失败（exit=${build.status}）`);

if (!fs.existsSync(REL_EXE)) fail(`构建成功但找不到 ${REL_EXE}`);

fs.mkdirSync(BIN, { recursive: true });
fs.copyFileSync(REL_EXE, BIN_EXE);

const lib = resolveLib(true);
if (path.resolve(lib.p) !== path.resolve(BIN_LIB)) {
  fs.copyFileSync(lib.p, BIN_LIB);
}

console.log('--- 产物 ---');
const rows = [
  [`${EXE_NAME} (target/release)`, REL_EXE],
  [`${EXE_NAME} (bin)`, BIN_EXE],
  [`${LIB_NAME} (bin)`, BIN_LIB],
];
for (const [label, file] of rows) {
  const st = fs.statSync(file);
  console.log(`${label}\n  path   ${file}\n  size   ${fmtSize(st.size)} (${st.size} bytes)\n  sha256 ${sha256(file)}`);
}
console.log(`${LIB_NAME} 来源: ${lib.src} -> ${lib.p}`);
printVersion(BIN_EXE);
void KEEP;
console.log(`build: OK，可直接运行 bin/${EXE_NAME}`);
