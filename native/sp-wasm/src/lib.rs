//! `sp-wasm` - WASM C-ABI surface around SpherePassCrypto v2.
//!
//! This crate is the cryptographic core of the Stronghold-Protocol "SP-Shield"
//! transport.  It carries only the Ristretto255 three-pass handshake and the
//! transcript MAC; AEAD (AES-256-GCM) is performed in JavaScript so that the
//! same WASM module can be used from a browser and from Node.js over a
//! WebSocket end-to-end encrypted channel.
//!
//! Design constraints:
//! * `wasm32-unknown-unknown` has no usable OS entropy (`std::fs` is inert), so
//!   every entry point is deterministic-by-input: key pairs come from a 32-byte
//!   seed via [`KeyPairV2::generate_from_seed`] and step 1 takes explicit
//!   32-byte entropy fed to [`ChaChaDrbg`].  No function here calls `OsRng`.
//! * All pointers are raw wasm linear-memory offsets (`u32` under the hood).
//!   The caller (see `shared/secure/spCore.js`) allocates with [`spw_alloc`],
//!   copies bytes in, calls, copies bytes out and releases with [`spw_free`].
//! * Return convention: `0` = success, negative = error (see `SPW_ERR_*`).
//! * `#[no_mangle] extern "C"` functions are the WASM exports.  The module's
//!   `memory` is exported by the cdylib linker.
//!
//! The wrapper depends on `spherepass_crypto` by path and does not modify it.
//! Its non-`windows` GPU fallback compiles for wasm as a no-op, and the AVX2
//! path is `#[cfg(target_arch = "x86_64")]`, so the unchanged library builds
//! for `wasm32-unknown-unknown`.

#![allow(unsafe_op_in_unsafe_fn)]
#![allow(clippy::missing_safety_doc)]

use core::ffi::c_void;
use core::ptr;
use core::slice;
use std::alloc::{alloc, dealloc, Layout};

use spherepass_crypto::protocol_v2::{
    v2_three_pass_finish, v2_three_pass_init_with_rng, v2_three_pass_peel, v2_three_pass_respond,
    v2_transcript_mac, KeyPairV2,
};
use spherepass_crypto::rng::ChaChaDrbg;

/// ABI version reported to JS.  Bump on any layout/behaviour change.
pub const SPW_ABI_VERSION: u32 = 1;

/// Success.
pub const SPW_OK: i32 = 0;
/// A required pointer argument was null.
pub const SPW_ERR_NULL: i32 = -1;
/// An argument failed a validity check (allocation size, etc.).
pub const SPW_ERR_ARG: i32 = -2;
/// The underlying cryptographic operation failed (invalid point, RNG, ...).
pub const SPW_ERR_CRYPTO: i32 = -3;
/// Internal self-test failed.
pub const SPW_ERR_SELF_TEST: i32 = -4;

const SEED_LEN: usize = 32;
const BLOCK_LEN: usize = 32;
const ALLOC_ALIGN: usize = 8;

// ---------------------------------------------------------------------------
// Linear-memory helpers
// ---------------------------------------------------------------------------

/// Allocate `len` bytes inside the wasm linear memory.
///
/// Returns null for `len == 0` or on failure.  The allocation must be released
/// with [`spw_free`] using the exact same length.
#[no_mangle]
pub extern "C" fn spw_alloc(len: usize) -> *mut u8 {
    if len == 0 {
        return ptr::null_mut();
    }
    match Layout::from_size_align(len, ALLOC_ALIGN) {
        Ok(layout) => unsafe { alloc(layout) },
        Err(_) => ptr::null_mut(),
    }
}

/// Release a buffer previously returned by [`spw_alloc`].
#[no_mangle]
pub unsafe extern "C" fn spw_free(p: *mut u8, len: usize) {
    if p.is_null() || len == 0 {
        return;
    }
    if let Ok(layout) = Layout::from_size_align(len, ALLOC_ALIGN) {
        dealloc(p, layout);
    }
}

#[inline]
unsafe fn as_arr32<'a>(p: *const u8) -> Option<&'a [u8; BLOCK_LEN]> {
    if p.is_null() {
        None
    } else {
        Some(&*(p as *const [u8; BLOCK_LEN]))
    }
}

#[inline]
unsafe fn as_out32<'a>(p: *mut u8) -> Option<&'a mut [u8; BLOCK_LEN]> {
    if p.is_null() {
        None
    } else {
        Some(&mut *(p as *mut [u8; BLOCK_LEN]))
    }
}

// ---------------------------------------------------------------------------
// ABI metadata
// ---------------------------------------------------------------------------

/// Returns the ABI version (`1`).
#[no_mangle]
pub extern "C" fn spw_abi_version() -> u32 {
    SPW_ABI_VERSION
}

// ---------------------------------------------------------------------------
// Key pairs
// ---------------------------------------------------------------------------

/// Create a key pair deterministically from a 32-byte seed.
///
/// Returns an opaque `Box<KeyPairV2>` pointer, or null on failure.  The caller
/// owns the pointer and must release it with [`spw_keypair_free`].
#[no_mangle]
pub unsafe extern "C" fn spw_keypair_seed(seed32: *const u8) -> *mut c_void {
    let Some(seed) = as_arr32(seed32) else {
        return ptr::null_mut();
    };
    match KeyPairV2::generate_from_seed(*seed) {
        Ok(kp) => Box::into_raw(Box::new(kp)) as *mut c_void,
        Err(_) => ptr::null_mut(),
    }
}

/// Destroy a key pair created by [`spw_keypair_seed`].  Null is a no-op.
#[no_mangle]
pub unsafe extern "C" fn spw_keypair_free(kp: *mut c_void) {
    if kp.is_null() {
        return;
    }
    drop(Box::from_raw(kp as *mut KeyPairV2));
}

/// Write the 32-byte key-pair fingerprint into `out32`.
#[no_mangle]
pub unsafe extern "C" fn spw_fingerprint(kp: *const c_void, out32: *mut u8) -> i32 {
    if kp.is_null() {
        return SPW_ERR_NULL;
    }
    let Some(out) = as_out32(out32) else {
        return SPW_ERR_NULL;
    };
    let kp = &*(kp as *const KeyPairV2);
    *out = kp.fingerprint();
    SPW_OK
}

// ---------------------------------------------------------------------------
// Three-pass handshake (v2, 32-byte blocks)
// ---------------------------------------------------------------------------

/// Step 1 (initiator): `(entropy32) -> (C1, session_key)`.
///
/// Uses `ChaChaDrbg::from_seed(entropy)` + `v2_three_pass_init_with_rng`, never
/// the OS RNG.
#[no_mangle]
pub unsafe extern "C" fn spw_init(
    kp: *const c_void,
    entropy32: *const u8,
    out_c1_32: *mut u8,
    out_key_32: *mut u8,
) -> i32 {
    if kp.is_null() {
        return SPW_ERR_NULL;
    }
    let (Some(entropy), Some(out_c1), Some(out_key)) = (
        as_arr32(entropy32),
        as_out32(out_c1_32),
        as_out32(out_key_32),
    ) else {
        return SPW_ERR_NULL;
    };
    let kp = &*(kp as *const KeyPairV2);
    let mut drbg = ChaChaDrbg::from_seed(*entropy);
    match v2_three_pass_init_with_rng(kp, &mut drbg) {
        Ok((c1, key)) => {
            *out_c1 = c1;
            *out_key = key;
            SPW_OK
        }
        Err(_) => SPW_ERR_CRYPTO,
    }
}

/// Step 2 (responder): `C2 = enc_receiver * C1`.
#[no_mangle]
pub unsafe extern "C" fn spw_respond(kp: *const c_void, c1: *const u8, out_c2: *mut u8) -> i32 {
    if kp.is_null() {
        return SPW_ERR_NULL;
    }
    let (Some(c1), Some(out)) = (as_arr32(c1), as_out32(out_c2)) else {
        return SPW_ERR_NULL;
    };
    let kp = &*(kp as *const KeyPairV2);
    match v2_three_pass_respond(kp, c1) {
        Ok(c2) => {
            *out = c2;
            SPW_OK
        }
        Err(_) => SPW_ERR_CRYPTO,
    }
}

/// Step 3 (initiator): `C3 = dec_sender * C2` (with additive point blinding).
#[no_mangle]
pub unsafe extern "C" fn spw_peel(kp: *const c_void, c2: *const u8, out_c3: *mut u8) -> i32 {
    if kp.is_null() {
        return SPW_ERR_NULL;
    }
    let (Some(c2), Some(out)) = (as_arr32(c2), as_out32(out_c3)) else {
        return SPW_ERR_NULL;
    };
    let kp = &*(kp as *const KeyPairV2);
    match v2_three_pass_peel(kp, c2) {
        Ok(c3) => {
            *out = c3;
            SPW_OK
        }
        Err(_) => SPW_ERR_CRYPTO,
    }
}

/// Step 4 (responder): recover the session key from `C3`.
#[no_mangle]
pub unsafe extern "C" fn spw_finish(kp: *const c_void, c3: *const u8, out_key: *mut u8) -> i32 {
    if kp.is_null() {
        return SPW_ERR_NULL;
    }
    let (Some(c3), Some(out)) = (as_arr32(c3), as_out32(out_key)) else {
        return SPW_ERR_NULL;
    };
    let kp = &*(kp as *const KeyPairV2);
    match v2_three_pass_finish(kp, c3) {
        Ok(key) => {
            *out = key;
            SPW_OK
        }
        Err(_) => SPW_ERR_CRYPTO,
    }
}

/// HMAC-SHA256 over `c1 || c2 || c3` with an arbitrary-length auth key.
#[no_mangle]
pub unsafe extern "C" fn spw_transcript_mac(
    auth_key: *const u8,
    auth_len: usize,
    c1: *const u8,
    c2: *const u8,
    c3: *const u8,
    out32: *mut u8,
) -> i32 {
    let auth: &[u8] = if auth_len == 0 {
        &[]
    } else if auth_key.is_null() {
        return SPW_ERR_NULL;
    } else {
        slice::from_raw_parts(auth_key, auth_len)
    };
    let (Some(c1), Some(c2), Some(c3), Some(out)) = (
        as_arr32(c1),
        as_arr32(c2),
        as_arr32(c3),
        as_out32(out32),
    ) else {
        return SPW_ERR_NULL;
    };
    *out = v2_transcript_mac(auth, c1, c2, c3);
    SPW_OK
}

// ---------------------------------------------------------------------------
// Self test
// ---------------------------------------------------------------------------

/// Run one deterministic in-module handshake (plus transcript MAC, identity
/// rejection and deterministic key generation checks).
///
/// Returns `1` on success, `0` on any failure.
#[no_mangle]
pub extern "C" fn spw_self_test() -> i32 {
    let client = match KeyPairV2::generate_from_seed([0x11u8; SEED_LEN]) {
        Ok(kp) => kp,
        Err(_) => return 0,
    };
    let server = match KeyPairV2::generate_from_seed([0x43u8; SEED_LEN]) {
        Ok(kp) => kp,
        Err(_) => return 0,
    };

    let mut drbg = ChaChaDrbg::from_seed([0x77u8; SEED_LEN]);
    let (c1, key_c) = match v2_three_pass_init_with_rng(&client, &mut drbg) {
        Ok(v) => v,
        Err(_) => return 0,
    };
    let c2 = match v2_three_pass_respond(&server, &c1) {
        Ok(v) => v,
        Err(_) => return 0,
    };
    let c3 = match v2_three_pass_peel(&client, &c2) {
        Ok(v) => v,
        Err(_) => return 0,
    };
    let key_s = match v2_three_pass_finish(&server, &c3) {
        Ok(v) => v,
        Err(_) => return 0,
    };

    if key_c != key_s {
        return 0;
    }

    let mac_c = v2_transcript_mac(&key_c, &c1, &c2, &c3);
    let mac_s = v2_transcript_mac(&key_s, &c1, &c2, &c3);
    if mac_c != mac_s {
        return 0;
    }

    // Invalid group elements must be rejected.
    if v2_three_pass_respond(&server, &[0u8; BLOCK_LEN]).is_ok() {
        return 0;
    }

    // Key generation from the same seed must be stable.
    match KeyPairV2::generate_from_seed([0x11u8; SEED_LEN]) {
        Ok(again) if again.fingerprint() == client.fingerprint() => 1,
        _ => 0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run_handshake() -> ([u8; 32], [u8; 32], [u8; 32], [u8; 32], [u8; 32]) {
        let client = KeyPairV2::generate_from_seed([0x21; 32]).unwrap();
        let server = KeyPairV2::generate_from_seed([0x43; 32]).unwrap();
        let mut drbg = ChaChaDrbg::from_seed([0x55; 32]);
        let (c1, key_c) = v2_three_pass_init_with_rng(&client, &mut drbg).unwrap();
        let c2 = v2_three_pass_respond(&server, &c1).unwrap();
        let c3 = v2_three_pass_peel(&client, &c2).unwrap();
        let key_s = v2_three_pass_finish(&server, &c3).unwrap();
        (c1, c2, c3, key_c, key_s)
    }

    #[test]
    fn handshake_agrees() {
        let (_, _, _, key_c, key_s) = run_handshake();
        assert_eq!(key_c, key_s);
    }

    #[test]
    fn self_test_passes() {
        assert_eq!(spw_self_test(), 1);
    }

    #[test]
    fn abi_alloc_roundtrip() {
        unsafe {
            let p = spw_alloc(32);
            assert!(!p.is_null());
            for i in 0..32 {
                *p.add(i) = i as u8;
            }
            let view = as_arr32(p).unwrap();
            assert_eq!(view[31], 31);
            spw_free(p, 32);
        }
    }

    #[test]
    fn transcript_mac_is_sensitive() {
        let (c1, c2, c3, key, _) = run_handshake();
        let base = v2_transcript_mac(&key, &c1, &c2, &c3);
        let mut tampered = c2;
        tampered[0] ^= 1;
        assert_ne!(base, v2_transcript_mac(&key, &c1, &tampered, &c3));
    }
}
