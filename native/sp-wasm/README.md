# native/sp-wasm — SP-Shield WASM core

`cdylib` wrapper around the vendored [SpherePassCrypto v2](vendor/spherepass_crypto) crate
that exposes the Ristretto255 three-pass handshake and transcript MAC to JavaScript over a
stable C ABI. The same `sp-core.wasm` is loaded by the browser and by the Node.js server; AEAD
is done in JavaScript (AES-256-GCM), not here.

## Build (offline)

```bash
node native/sp-wasm/build.mjs            # build offline + publish public/wasm/sp-core.wasm
node native/sp-wasm/build.mjs --check    # verify published file, hash record and exports
```

The script needs only Node.js built-ins and the Rust toolchain with the
`wasm32-unknown-unknown` target:

```bash
rustup target add wasm32-unknown-unknown
```

The crate is completely self-contained and builds with `cargo build --release --target wasm32-unknown-unknown --offline`:
`spherepass_crypto` is vendored in-repo at `vendor/spherepass_crypto` with zero external crate
dependencies.

## ABI v1

All pointers are wasm linear-memory offsets; all 32-byte arguments are exactly 32 bytes.
Return values are `0` on success and negative on error (`-1` null pointer, `-3` crypto
failure). Inputs are untrusted; the JS loader validates lengths before calling.

| Export | Signature | Notes |
| --- | --- | --- |
| `spw_abi_version` | `() -> u32` | `1` |
| `spw_alloc` | `(len: usize) -> *mut u8` | 8-byte aligned; `0` for `len == 0`/failure |
| `spw_free` | `(ptr, len)` | must match the allocation length |
| `spw_keypair_seed` | `(seed32) -> *mut c_void` | `KeyPairV2::generate_from_seed`; null on failure |
| `spw_keypair_free` | `(kp)` | null-safe |
| `spw_fingerprint` | `(kp, out32) -> i32` | 32-byte key fingerprint |
| `spw_init` | `(kp, entropy32, out_c1_32, out_key_32) -> i32` | `ChaChaDrbg::from_seed(entropy)` + `v2_three_pass_init_with_rng` |
| `spw_respond` | `(kp, c1, out_c2) -> i32` | step 2 |
| `spw_peel` | `(kp, c2, out_c3) -> i32` | step 3 |
| `spw_finish` | `(kp, c3, out_key) -> i32` | step 4 |
| `spw_transcript_mac` | `(auth_key, auth_len, c1, c2, c3, out32) -> i32` | HMAC-SHA256 over `c1\|\|c2\|\|c3` |
| `spw_self_test` | `() -> i32` | `1` = pass, `0` = fail |

`memory` is exported by the cdylib linker; the JS loader re-creates `Uint8Array` views after
every allocation so `memory.grow()` cannot leave stale views.

## No OS entropy

`wasm32-unknown-unknown` has no usable `std::fs`/OS RNG, so nothing in the wrapper calls
`OsRng`: key pairs are derived from a caller-supplied 32-byte seed and step 1 from a
caller-supplied 32-byte entropy value via `ChaChaDrbg`. The unused SpherePassCrypto
`ffi`/`gpu` modules still compile (their non-Windows GPU path is a no-op and AVX2 is
`cfg(target_arch = "x86_64")`), so the vendored source stays unmodified.

## Reference vector

`examples/kat.rs` prints a deterministic handshake computed by the native host build.
`test/secure/sp-core.test.mjs` asserts the wasm module reproduces it bit-for-bit
(C1/C2/C3/session key/fingerprint/MAC), which proves the wasm32 arithmetic matches the
native library.

```bash
cd native/sp-wasm && cargo run --release --offline --example kat
```
