/**
 * SP-Shield WASM core loader (browser + Node.js 22, zero dependencies).
 *
 * Wraps native/sp-wasm (SpherePassCrypto v2 Ristretto255 three-pass handshake
 * and transcript MAC) behind a small, allocation-safe JavaScript API.  AEAD is
 * intentionally absent: the transport layer uses AES-256-GCM from WebCrypto
 * with the 32-byte session keys produced here.
 *
 * Usage:
 *   import { loadSpCore } from './shared/secure/spCore.js';
 *   const core = await loadSpCore();                 // browser: /wasm/sp-core.wasm
 *                                                    // Node:   ../../public/wasm/sp-core.wasm
 *   const kp = core.newKeypair(seed32);
 *   const { c1, key } = kp.init(entropy32);          // initiator step 1
 *   const c2 = kp.respond(c1);                       // responder step 2
 *   const c3 = kp.peel(c2);                          // initiator step 3
 *   const key2 = kp.finish(c3);                      // responder step 4
 *   kp.free();
 *
 * Memory safety contract: every wasm pointer is used through a freshly created
 * view, and all views are created *after* the last allocation of a call.  This
 * keeps them valid across `memory.grow()` (which detaches old ArrayBuffers).
 */

/** ABI version implemented by native/sp-wasm. */
export const SP_CORE_ABI_VERSION = 1;

/** Human-readable core version (also exposed as `core.version`). */
export const SP_CORE_VERSION = '1.0.0';

/** Three-pass wire block size in bytes. */
export const SP_BLOCK_SIZE = 32;

/** Error thrown for loader, validation and wasm-call failures. */
export class SpCoreError extends Error {
  /**
   * @param {string} message
   * @param {number} [code] wasm status code, or 0 for loader/JS errors
   */
  constructor(message, code = 0) {
    super(message);
    this.name = 'SpCoreError';
    /** @type {number} */
    this.code = code;
  }
}

const DEFAULT_BROWSER_WASM_URL = '/wasm/sp-core.wasm';
const NODE_WASM_FILE_URL = new URL('../../public/wasm/sp-core.wasm', import.meta.url);

const REQUIRED_EXPORTS = [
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

const STATUS_NAMES = new Map([
  [0, 'OK'],
  [-1, 'NULL_POINTER'],
  [-2, 'INVALID_ARGUMENT'],
  [-3, 'CRYPTO_FAILURE'],
  [-4, 'SELF_TEST_FAILURE'],
]);

function statusText(code) {
  return `${code} (${STATUS_NAMES.get(code) ?? 'UNKNOWN'})`;
}

function isNodeRuntime() {
  return typeof process !== 'undefined' && Boolean(process.versions?.node);
}

/**
 * Normalise a byte source to a Uint8Array view without copying.
 * @param {unknown} value
 * @param {string} label
 * @returns {Uint8Array}
 */
function asBytes(value, label) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  throw new SpCoreError(`${label} must be a Uint8Array (or ArrayBuffer view)`);
}

/**
 * @param {unknown} value
 * @param {string} label
 * @returns {Uint8Array}
 */
function assertBlock32(value, label) {
  const bytes = asBytes(value, label);
  if (bytes.byteLength !== SP_BLOCK_SIZE) {
    throw new SpCoreError(
      `${label} must be exactly ${SP_BLOCK_SIZE} bytes, got ${bytes.byteLength}`,
    );
  }
  return bytes;
}

/** @typedef {{ memory: WebAssembly.Memory } & Record<`spw_${string}`, (...args: number[]) => number>} SpExports */
/** @param {WebAssembly.Exports} exports
 *  @returns {asserts exports is WebAssembly.Exports & SpExports} */
function checkExports(exports) {
  if (!exports || typeof exports !== 'object') {
    throw new SpCoreError('WebAssembly instance has no exports');
  }
  const missing = REQUIRED_EXPORTS.filter((name) => !(name in exports));
  if (missing.length > 0) {
    throw new SpCoreError(`wasm module is missing exports: ${missing.join(', ')}`);
  }
  if (!(exports.memory instanceof WebAssembly.Memory)) {
    throw new SpCoreError('wasm module export "memory" is not a WebAssembly.Memory');
  }
  if (REQUIRED_EXPORTS.some(name => name.startsWith('spw_') && typeof exports[name] !== 'function')) {
    throw new SpCoreError('invalid SP core function export');
  }
}

/**
 * @param {string} url
 * @returns {Promise<WebAssembly.Instance>}
 */
async function instantiateFromUrl(url) {
  if (typeof fetch !== 'function') {
    throw new SpCoreError(
      `fetch is unavailable, cannot load ${url}; pass { wasmBytes } instead`,
    );
  }

  if (typeof WebAssembly.instantiateStreaming === 'function') {
    try {
      const streamed = await WebAssembly.instantiateStreaming(fetch(url), {});
      return streamed.instance;
    } catch {
      // Wrong MIME type, proxy interference, truncated body, ... retry as bytes.
    }
  }

  const response = await fetch(url);
  if (!response.ok) {
    throw new SpCoreError(`failed to fetch ${url}: HTTP ${response.status}`);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  const { instance } = await WebAssembly.instantiate(bytes, {});
  return instance;
}

/**
 * @param {{ wasmBytes?: Uint8Array|ArrayBuffer, url?: string }} opts
 * @returns {Promise<WebAssembly.Instance>}
 */
async function instantiateSpCore(opts) {
  if (opts.wasmBytes !== undefined && opts.wasmBytes !== null) {
    const bytes = Uint8Array.from(asBytes(opts.wasmBytes, 'wasmBytes'));
    const { instance } = await WebAssembly.instantiate(bytes, {});
    return instance;
  }

  if (opts.url !== undefined && opts.url !== null) {
    return instantiateFromUrl(String(opts.url));
  }

  if (isNodeRuntime()) {
    let readFile;
    try {
      ({ readFile } = await import('node:fs/promises'));
    } catch (err) {
      throw new SpCoreError(`Node.js detected but node:fs/promises is unavailable: ${err?.message ?? err}`);
    }
    let bytes;
    try {
      bytes = await readFile(NODE_WASM_FILE_URL);
    } catch (err) {
      throw new SpCoreError(
        `failed to read ${NODE_WASM_FILE_URL.pathname}: ${err?.message ?? err}; ` +
          'build it with "node native/sp-wasm/build.mjs"',
      );
    }
    const { instance } = await WebAssembly.instantiate(bytes, {});
    return instance;
  }

  return instantiateFromUrl(DEFAULT_BROWSER_WASM_URL);
}

/**
 * A key pair handle.  All methods are synchronous and validate their inputs.
 * Call {@link Keypair#free} when done; every other method throws after free.
 *
 * @typedef {object} Keypair
 * @property {(entropy32: Uint8Array) => { c1: Uint8Array, key: Uint8Array }} init
 * @property {(c1: Uint8Array) => Uint8Array} respond
 * @property {(c2: Uint8Array) => Uint8Array} peel
 * @property {(c3: Uint8Array) => Uint8Array} finish
 * @property {() => Uint8Array} fingerprint
 * @property {() => void} free
 */

/**
 * Load and validate the SP core wasm module.
 *
 * @param {{ wasmBytes?: Uint8Array|ArrayBuffer, url?: string }} [opts]
 *   `wasmBytes` / `url` override the default location.  In a browser the
 *   default is `/wasm/sp-core.wasm`; in Node it is
 *   `<repo>/public/wasm/sp-core.wasm` resolved from this module's URL.
 * @returns {Promise<{
 *   abiVersion: number,
 *   version: string,
 *   memory: WebAssembly.Memory,
 *   newKeypair: (seed32: Uint8Array) => Keypair,
 *   transcriptMac: (authKey: Uint8Array, c1: Uint8Array, c2: Uint8Array, c3: Uint8Array) => Uint8Array,
 *   selfTest: () => boolean,
 * }>}
 */
export async function loadSpCore(opts = {}) {
  if (opts === null || typeof opts !== 'object') {
    throw new SpCoreError('loadSpCore(opts) expects an object');
  }

  let instance;
  try {
    instance = await instantiateSpCore(opts);
  } catch (err) {
    if (err instanceof SpCoreError) throw err;
    throw new SpCoreError(`failed to load SP core wasm: ${err?.message ?? err}`);
  }
  const exports = instance.exports;
  checkExports(exports);
  /** @type {SpExports} */
  const wasm = exports;

  const memory = wasm.memory;
  const abiVersion = wasm.spw_abi_version() >>> 0;
  if (abiVersion !== SP_CORE_ABI_VERSION) {
    throw new SpCoreError(
      `unsupported SP core ABI ${abiVersion}, expected ${SP_CORE_ABI_VERSION}; ` +
        'rebuild public/wasm/sp-core.wasm',
    );
  }

  // --- memory helpers -----------------------------------------------------

  /** Fresh view, valid for the current memory.buffer generation. */
  const view = () => new Uint8Array(memory.buffer);

  const readBytes = (ptr, len) => view().slice(ptr, ptr + len);
  const writeBytes = (ptr, bytes) => view().set(bytes, ptr);
  const zeroBytes = (ptr, len) => view().fill(0, ptr, ptr + len);

  /**
   * Tracks wasm allocations for one API call and releases them in `finally`.
   * Views are only created after this scope's final allocation, never before.
   */
  function withScratch(fn) {
    /** @type {Array<[number, number]>} */
    const allocations = [];
    const scratch = {
      alloc(len) {
        const ptr = wasm.spw_alloc(len) >>> 0;
        if (ptr === 0) {
          throw new SpCoreError(`wasm allocation of ${len} bytes failed`);
        }
        allocations.push([ptr, len]);
        return ptr;
      },
    };
    try {
      return fn(scratch);
    } finally {
      for (let i = allocations.length - 1; i >= 0; i -= 1) {
        const [ptr, len] = allocations[i];
        wasm.spw_free(ptr, len);
      }
      allocations.length = 0;
    }
  }

  function statusError(op, code) {
    return new SpCoreError(`${op} failed with status ${statusText(code)}`, code);
  }

  // --- public API ---------------------------------------------------------

  /**
   * @param {Uint8Array} seed32
   * @returns {Keypair}
   */
  function newKeypair(seed32) {
    const seed = assertBlock32(seed32, 'seed32');

    let handle = 0;
    withScratch((scratch) => {
      const seedPtr = scratch.alloc(SP_BLOCK_SIZE);
      writeBytes(seedPtr, seed);
      handle = wasm.spw_keypair_seed(seedPtr) >>> 0;
      zeroBytes(seedPtr, SP_BLOCK_SIZE);
    });

    if (handle === 0) {
      throw new SpCoreError('spw_keypair_seed failed (null handle)');
    }

    let freed = false;
    const requireLive = () => {
      if (freed) throw new SpCoreError('keypair has already been freed');
    };

    return {
      init(entropy32) {
        requireLive();
        const entropy = assertBlock32(entropy32, 'entropy32');
        return withScratch((scratch) => {
          const entropyPtr = scratch.alloc(SP_BLOCK_SIZE);
          const c1Ptr = scratch.alloc(SP_BLOCK_SIZE);
          const keyPtr = scratch.alloc(SP_BLOCK_SIZE);
          writeBytes(entropyPtr, entropy);
          const status = wasm.spw_init(handle, entropyPtr, c1Ptr, keyPtr);
          if (status !== 0) throw statusError('spw_init', status);
          const c1 = readBytes(c1Ptr, SP_BLOCK_SIZE);
          const key = readBytes(keyPtr, SP_BLOCK_SIZE);
          zeroBytes(entropyPtr, SP_BLOCK_SIZE);
          zeroBytes(keyPtr, SP_BLOCK_SIZE);
          return { c1, key };
        });
      },

      respond(c1) {
        requireLive();
        const input = assertBlock32(c1, 'c1');
        return withScratch((scratch) => {
          const inPtr = scratch.alloc(SP_BLOCK_SIZE);
          const outPtr = scratch.alloc(SP_BLOCK_SIZE);
          writeBytes(inPtr, input);
          const status = wasm.spw_respond(handle, inPtr, outPtr);
          if (status !== 0) throw statusError('spw_respond', status);
          return readBytes(outPtr, SP_BLOCK_SIZE);
        });
      },

      peel(c2) {
        requireLive();
        const input = assertBlock32(c2, 'c2');
        return withScratch((scratch) => {
          const inPtr = scratch.alloc(SP_BLOCK_SIZE);
          const outPtr = scratch.alloc(SP_BLOCK_SIZE);
          writeBytes(inPtr, input);
          const status = wasm.spw_peel(handle, inPtr, outPtr);
          if (status !== 0) throw statusError('spw_peel', status);
          return readBytes(outPtr, SP_BLOCK_SIZE);
        });
      },

      finish(c3) {
        requireLive();
        const input = assertBlock32(c3, 'c3');
        return withScratch((scratch) => {
          const inPtr = scratch.alloc(SP_BLOCK_SIZE);
          const outPtr = scratch.alloc(SP_BLOCK_SIZE);
          writeBytes(inPtr, input);
          const status = wasm.spw_finish(handle, inPtr, outPtr);
          if (status !== 0) throw statusError('spw_finish', status);
          const key = readBytes(outPtr, SP_BLOCK_SIZE);
          zeroBytes(outPtr, SP_BLOCK_SIZE);
          return key;
        });
      },

      fingerprint() {
        requireLive();
        return withScratch((scratch) => {
          const outPtr = scratch.alloc(SP_BLOCK_SIZE);
          const status = wasm.spw_fingerprint(handle, outPtr);
          if (status !== 0) throw statusError('spw_fingerprint', status);
          return readBytes(outPtr, SP_BLOCK_SIZE);
        });
      },

      free() {
        if (freed) return;
        freed = true;
        wasm.spw_keypair_free(handle);
        handle = 0;
      },
    };
  }

  /**
   * @param {Uint8Array} authKey
   * @param {Uint8Array} c1
   * @param {Uint8Array} c2
   * @param {Uint8Array} c3
   * @returns {Uint8Array}
   */
  function transcriptMac(authKey, c1, c2, c3) {
    const key = asBytes(authKey, 'authKey');
    assertBlock32(c1, 'c1');
    assertBlock32(c2, 'c2');
    assertBlock32(c3, 'c3');

    return withScratch((scratch) => {
      // spw_alloc(0) returns null by contract; pass a non-null dummy for the
      // empty-key case, which the ABI accepts when auth_len === 0.
      const authPtr = key.byteLength === 0 ? scratch.alloc(1) : scratch.alloc(key.byteLength);
      const c1Ptr = scratch.alloc(SP_BLOCK_SIZE);
      const c2Ptr = scratch.alloc(SP_BLOCK_SIZE);
      const c3Ptr = scratch.alloc(SP_BLOCK_SIZE);
      const outPtr = scratch.alloc(SP_BLOCK_SIZE);
      if (key.byteLength > 0) writeBytes(authPtr, key);
      writeBytes(c1Ptr, c1);
      writeBytes(c2Ptr, c2);
      writeBytes(c3Ptr, c3);
      const status = wasm.spw_transcript_mac(
        authPtr,
        key.byteLength,
        c1Ptr,
        c2Ptr,
        c3Ptr,
        outPtr,
      );
      if (status !== 0) throw statusError('spw_transcript_mac', status);
      return readBytes(outPtr, SP_BLOCK_SIZE);
    });
  }

  return {
    abiVersion,
    version: SP_CORE_VERSION,
    memory,
    newKeypair,
    transcriptMac,
    selfTest: () => wasm.spw_self_test() === 1,
  };
}

export default loadSpCore;
