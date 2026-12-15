#!/usr/bin/env node
/**
 * Build the SP-Shield WASM core and publish it to public/wasm/sp-core.wasm.
 *
 * Zero third-party dependencies: only Node built-ins.
 *
 *   node native/sp-wasm/build.mjs            # check target, cargo build, publish
 *   node native/sp-wasm/build.mjs --check    # verify published artifact only
 *   node native/sp-wasm/build.mjs --help
 *
 * Published files:
 *   public/wasm/sp-core.wasm
 *   public/wasm/sp-core.wasm.sha256   (sha256sum-style record)
 */

import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '..', '..');
const OUT_DIR = join(REPO_ROOT, 'public', 'wasm');
const OUT_FILE = join(OUT_DIR, 'sp-core.wasm');
const HASH_FILE = join(OUT_FILE + '.sha256');
const ARTIFACT = join(HERE, 'target', 'wasm32-unknown-unknown', 'release', 'sp_wasm.wasm');
const TARGET = 'wasm32-unknown-unknown';
const CARGO_ARGS = ['build', '--release', '--target', TARGET];

const argv = new Set(process.argv.slice(2));

if (argv.has('--help') || argv.has('-h')) {
  console.log(`Usage: node native/sp-wasm/build.mjs [--check] [--no-install-target]

  (no flags)          Build the crate and publish public/wasm/sp-core.wasm
  --check             Only verify the published artifact (existence, hash, exports)
  --no-install-target Do not auto-run \`rustup target add ${TARGET}\``);
  process.exit(0);
}

const CHECK_ONLY = argv.has('--check');
const NO_INSTALL = argv.has('--no-install-target');

function log(msg) {
  console.log(`[sp-wasm] ${msg}`);
}

function fail(msg) {
  console.error(`[sp-wasm] ERROR: ${msg}`);
  process.exit(1);
}

function run(cmd, args, opts = {}) {
  return spawnSync(cmd, args, {
    encoding: 'utf8',
    stdio: opts.inherit ? 'inherit' : 'pipe',
    ...opts,
  });
}

/** Locate cargo, preferring PATH and falling back to the rustup default dir. */
function findCargo() {
  const exe = process.platform === 'win32' ? 'cargo.exe' : 'cargo';
  const candidates = [];
  if (process.env.CARGO) candidates.push(process.env.CARGO);
  candidates.push(exe, join(homedir(), '.cargo', 'bin', exe));
  for (const candidate of candidates) {
    const probe = run(candidate, ['--version']);
    if (!probe.error && probe.status === 0) return candidate;
  }
  return null;
}

function findRustup() {
  const exe = process.platform === 'win32' ? 'rustup.exe' : 'rustup';
  const candidates = [];
  if (process.env.RUSTUP) candidates.push(process.env.RUSTUP);
  candidates.push(exe, join(homedir(), '.cargo', 'bin', exe));
  for (const candidate of candidates) {
    const probe = run(candidate, ['--version']);
    if (!probe.error && probe.status === 0) return candidate;
  }
  return null;
}

function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function humanSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

/**
 * Parse the wasm export section without instantiating it.  `WebAssembly.Module`
 * is synchronous, so this also serves as a cheap structural validation.
 */
function wasmExports(file) {
  const bytes = readFileSync(file);
  if (bytes.length < 8 || bytes.readUInt32LE(0) !== 0x6d736100) {
    throw new Error('not a WebAssembly module (bad magic)');
  }
  const module = new WebAssembly.Module(bytes);
  return WebAssembly.Module.exports(module).map((entry) => `${entry.kind}:${entry.name}`);
}

function ensureTarget(cargo, rustup) {
  if (!rustup) {
    log('rustup not found; assuming the toolchain already provides the target');
    return;
  }
  const installed = run(rustup, ['target', 'list', '--installed']);
  if (installed.error || installed.status !== 0) {
    fail(`\`rustup target list --installed\` failed: ${installed.stderr?.trim() || installed.error}`);
  }
  if (installed.stdout.split(/\r?\n/).map((s) => s.trim()).includes(TARGET)) {
    log(`rustup target present: ${TARGET}`);
    return;
  }
  if (NO_INSTALL) {
    fail(
      `missing Rust target "${TARGET}".\n` +
        `        Install it with:  rustup target add ${TARGET}\n` +
        `        then re-run:      node native/sp-wasm/build.mjs`,
    );
  }
  log(`missing Rust target "${TARGET}", running: rustup target add ${TARGET}`);
  const add = run(rustup, ['target', 'add', TARGET], { inherit: true });
  if (add.error || add.status !== 0) {
    fail(
      `\`rustup target add ${TARGET}\` failed. Install it manually and re-run.\n` +
        `        Hint: check network/proxy access to static.rust-lang.org`,
    );
  }
  log(`installed ${TARGET}`);
}

function checkPublished() {
  if (!existsSync(OUT_FILE)) {
    fail(`${OUT_FILE} does not exist. Run: node native/sp-wasm/build.mjs`);
  }
  const actual = sha256(OUT_FILE);
  const size = statSync(OUT_FILE).size;

  if (!existsSync(HASH_FILE)) {
    fail(`${HASH_FILE} is missing; cannot verify integrity. Re-run the build.`);
  }
  const recorded = readFileSync(HASH_FILE, 'utf8').trim().split(/\s+/)[0].toLowerCase();
  if (recorded !== actual) {
    fail(`published wasm hash mismatch:\n        recorded ${recorded}\n        actual   ${actual}`);
  }

  if (existsSync(ARTIFACT)) {
    const built = sha256(ARTIFACT);
    if (built !== actual) {
      fail(
        `public/wasm/sp-core.wasm is stale relative to the cargo artifact:\n` +
          `        artifact ${built}\n        published ${actual}\n` +
          `        Re-run: node native/sp-wasm/build.mjs`,
      );
    }
    log('published artifact matches the cargo build output');
  } else {
    log(`cargo artifact not present (${ARTIFACT}); skipped build-output comparison`);
  }

  let exports;
  try {
    exports = wasmExports(OUT_FILE);
  } catch (err) {
    fail(`published wasm is not a valid module: ${err.message}`);
  }
  const required = [
    'memory',
    'spw_abi_version',
    'spw_alloc',
    'spw_free',
    'spw_keypair_seed',
    'spw_keypair_free',
    'spw_fingerprint',
    'spw_init',
    'spw_respond',
    'spw_peel',
    'spw_finish',
    'spw_transcript_mac',
    'spw_self_test',
  ];
  const missing = required.filter((name) => !exports.includes(`function:${name}`) && !(name === 'memory' && exports.includes('memory:memory')));
  if (missing.length) {
    fail(`published wasm is missing exports: ${missing.join(', ')}\n        exports: ${exports.join(', ')}`);
  }

  log(`OK  ${OUT_FILE}`);
  log(`    size   ${size} bytes (${humanSize(size)})`);
  log(`    sha256 ${actual}`);
  log(`    exports ${exports.length} (memory + ${required.length - 1} functions)`);
  return 0;
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------

if (CHECK_ONLY) {
  process.exit(checkPublished());
}

const cargo = findCargo();
if (!cargo) {
  fail(
    'cargo not found. Install the Rust toolchain (https://rustup.rs) and ensure\n' +
      '        %USERPROFILE%\\.cargo\\bin is on PATH, then re-run.',
  );
}
log(`cargo: ${cargo}`);

const rustup = findRustup();
ensureTarget(cargo, rustup);

log(`building: ${cargo} ${CARGO_ARGS.join(' ')}`);
const build = run(cargo, CARGO_ARGS, { cwd: HERE, inherit: true });
if (build.error || build.status !== 0) {
  fail(`cargo build failed (exit ${build.status ?? 'spawn-error'}: ${build.error ?? 'see output above'})`);
}

if (!existsSync(ARTIFACT)) {
  fail(`cargo reported success but ${ARTIFACT} is missing`);
}

mkdirSync(OUT_DIR, { recursive: true });
copyFileSync(ARTIFACT, OUT_FILE);

const size = statSync(OUT_FILE).size;
const hash = sha256(OUT_FILE);
writeFileSync(HASH_FILE, `${hash}  sp-core.wasm\n`, 'utf8');

log(`published ${OUT_FILE}`);
log(`    size   ${size} bytes (${humanSize(size)})`);
log(`    sha256 ${hash}`);
log(`    record ${HASH_FILE}`);

const exports = wasmExports(OUT_FILE);
log(`    exports (${exports.length}): ${exports.join(', ')}`);
