//! C-ABI FFI surface for SpherePassCrypto (used by C, C++, C#, Python, Java, Kotlin).

use core::ffi::c_char;
use std::panic::{catch_unwind, AssertUnwindSafe};
use core::slice;

use crate::aead::{aead_open, aead_open_in_place, aead_seal, aead_seal_in_place};
use crate::gpu::{
    gpu_aead_decrypt_chunks, gpu_aead_encrypt_chunks, gpu_device_name, gpu_is_available,
    gpu_v2_batch_finish, gpu_v2_batch_respond,
};
use crate::protocol::{
    three_pass_finish, three_pass_init, three_pass_peel, three_pass_respond, transcript_mac,
    KeyPair, BLOCK_SIZE, MAX_THREE_PASS_MSG,
};
use crate::protocol_v2::{
    v2_three_pass_finish, v2_three_pass_init, v2_three_pass_peel, v2_three_pass_respond,
    v2_transcript_mac, KeyPairV2, V2_BLOCK_SIZE,
};
use crate::rng::os_random_bytes;

/// Opaque handle representing a participant's local v1 (2048-bit) SpherePass key pair.
pub struct SpKeyPair {
    inner: KeyPair,
}

/// Opaque handle representing a participant's local v2 (Ristretto255 <100us) SpherePass key pair.
pub struct SpKeyPairV2 {
    inner: KeyPairV2,
}

/// FFI status codes matching `SpStatus` in `spherepass_crypto.h`.
pub const SP_OK: i32 = 0;
pub const SP_ERR_NULL_PTR: i32 = -1;
pub const SP_ERR_INVALID_LEN: i32 = -2;
pub const SP_ERR_BUFFER_TOO_SMALL: i32 = -3;
pub const SP_ERR_INVALID_GROUP_ELEM: i32 = -4;
pub const SP_ERR_DECRYPT_FAILED: i32 = -5;
pub const SP_ERR_RNG_FAILED: i32 = -6;
pub const SP_ERR_GPU_FAILED: i32 = -7;
pub const SP_ERR_INTERNAL: i32 = -99;

const VERSION_CSTR: &[u8] = b"2.0.0\0";

#[no_mangle]
pub extern "C" fn sp_version() -> *const c_char {
    VERSION_CSTR.as_ptr() as *const c_char
}

#[no_mangle]
pub unsafe extern "C" fn sp_keypair_generate(out_kp: *mut *mut SpKeyPair) -> i32 {
    if out_kp.is_null() {
        return SP_ERR_NULL_PTR;
    }
    let res = catch_unwind(AssertUnwindSafe(|| {
        let kp = KeyPair::generate().map_err(|_| SP_ERR_RNG_FAILED)?;
        let boxed = Box::new(SpKeyPair { inner: kp });
        *out_kp = Box::into_raw(boxed);
        Ok::<(), i32>(())
    }));
    match res {
        Ok(Ok(())) => SP_OK,
        Ok(Err(code)) => code,
        Err(_) => SP_ERR_INTERNAL,
    }
}

#[no_mangle]
pub unsafe extern "C" fn sp_keypair_generate_seeded(
    seed32: *const u8,
    out_kp: *mut *mut SpKeyPair,
) -> i32 {
    if seed32.is_null() || out_kp.is_null() {
        return SP_ERR_NULL_PTR;
    }
    let res = catch_unwind(AssertUnwindSafe(|| {
        let seed_slice = slice::from_raw_parts(seed32, 32);
        let seed: [u8; 32] = seed_slice.try_into().unwrap();
        let kp = KeyPair::generate_from_seed(seed).map_err(|_| SP_ERR_INTERNAL)?;
        let boxed = Box::new(SpKeyPair { inner: kp });
        *out_kp = Box::into_raw(boxed);
        Ok::<(), i32>(())
    }));
    match res {
        Ok(Ok(())) => SP_OK,
        Ok(Err(code)) => code,
        Err(_) => SP_ERR_INTERNAL,
    }
}

#[no_mangle]
pub unsafe extern "C" fn sp_keypair_free(kp: *mut SpKeyPair) {
    if !kp.is_null() {
        let _ = catch_unwind(AssertUnwindSafe(|| {
            drop(Box::from_raw(kp));
        }));
    }
}

#[no_mangle]
pub unsafe extern "C" fn sp_keypair_fingerprint(kp: *const SpKeyPair, out32: *mut u8) -> i32 {
    if kp.is_null() || out32.is_null() {
        return SP_ERR_NULL_PTR;
    }
    let res = catch_unwind(AssertUnwindSafe(|| {
        let fp = (*kp).inner.fingerprint();
        slice::from_raw_parts_mut(out32, 32).copy_from_slice(&fp);
    }));
    if res.is_ok() {
        SP_OK
    } else {
        SP_ERR_INTERNAL
    }
}

#[no_mangle]
pub unsafe extern "C" fn sp_three_pass_init(
    sender_kp: *const SpKeyPair,
    msg: *const u8,
    msg_len: usize,
    out_c1_256: *mut u8,
) -> i32 {
    if sender_kp.is_null() || out_c1_256.is_null() || (msg_len > 0 && msg.is_null()) {
        return SP_ERR_NULL_PTR;
    }
    if msg_len > MAX_THREE_PASS_MSG {
        return SP_ERR_INVALID_LEN;
    }
    let res = catch_unwind(AssertUnwindSafe(|| {
        let msg_slice = if msg_len == 0 {
            &[]
        } else {
            slice::from_raw_parts(msg, msg_len)
        };
        let c1 = three_pass_init(&(*sender_kp).inner, msg_slice).map_err(|_| SP_ERR_RNG_FAILED)?;
        slice::from_raw_parts_mut(out_c1_256, BLOCK_SIZE).copy_from_slice(&c1);
        Ok::<(), i32>(())
    }));
    match res {
        Ok(Ok(())) => SP_OK,
        Ok(Err(code)) => code,
        Err(_) => SP_ERR_INTERNAL,
    }
}

#[no_mangle]
pub unsafe extern "C" fn sp_three_pass_respond(
    receiver_kp: *const SpKeyPair,
    c1_256: *const u8,
    out_c2_256: *mut u8,
) -> i32 {
    if receiver_kp.is_null() || c1_256.is_null() || out_c2_256.is_null() {
        return SP_ERR_NULL_PTR;
    }
    let res = catch_unwind(AssertUnwindSafe(|| {
        let c1: [u8; BLOCK_SIZE] = slice::from_raw_parts(c1_256, BLOCK_SIZE)
            .try_into()
            .unwrap();
        let c2 =
            three_pass_respond(&(*receiver_kp).inner, &c1).map_err(|_| SP_ERR_INVALID_GROUP_ELEM)?;
        slice::from_raw_parts_mut(out_c2_256, BLOCK_SIZE).copy_from_slice(&c2);
        Ok::<(), i32>(())
    }));
    match res {
        Ok(Ok(())) => SP_OK,
        Ok(Err(code)) => code,
        Err(_) => SP_ERR_INTERNAL,
    }
}

#[no_mangle]
pub unsafe extern "C" fn sp_three_pass_peel(
    sender_kp: *const SpKeyPair,
    c2_256: *const u8,
    out_c3_256: *mut u8,
) -> i32 {
    if sender_kp.is_null() || c2_256.is_null() || out_c3_256.is_null() {
        return SP_ERR_NULL_PTR;
    }
    let res = catch_unwind(AssertUnwindSafe(|| {
        let c2: [u8; BLOCK_SIZE] = slice::from_raw_parts(c2_256, BLOCK_SIZE)
            .try_into()
            .unwrap();
        let c3 =
            three_pass_peel(&(*sender_kp).inner, &c2).map_err(|_| SP_ERR_INVALID_GROUP_ELEM)?;
        slice::from_raw_parts_mut(out_c3_256, BLOCK_SIZE).copy_from_slice(&c3);
        Ok::<(), i32>(())
    }));
    match res {
        Ok(Ok(())) => SP_OK,
        Ok(Err(code)) => code,
        Err(_) => SP_ERR_INTERNAL,
    }
}

#[no_mangle]
pub unsafe extern "C" fn sp_three_pass_finish(
    receiver_kp: *const SpKeyPair,
    c3_256: *const u8,
    out_msg: *mut u8,
    out_cap: usize,
    out_len: *mut usize,
) -> i32 {
    if receiver_kp.is_null() || c3_256.is_null() || out_len.is_null() {
        return SP_ERR_NULL_PTR;
    }
    let res = catch_unwind(AssertUnwindSafe(|| {
        let c3: [u8; BLOCK_SIZE] = slice::from_raw_parts(c3_256, BLOCK_SIZE)
            .try_into()
            .unwrap();
        let pt =
            three_pass_finish(&(*receiver_kp).inner, &c3).map_err(|_| SP_ERR_DECRYPT_FAILED)?;
        *out_len = pt.len();
        if pt.len() > out_cap {
            return Err(SP_ERR_BUFFER_TOO_SMALL);
        }
        if !pt.is_empty() {
            if out_msg.is_null() {
                return Err(SP_ERR_NULL_PTR);
            }
            slice::from_raw_parts_mut(out_msg, pt.len()).copy_from_slice(&pt);
        }
        Ok::<(), i32>(())
    }));
    match res {
        Ok(Ok(())) => SP_OK,
        Ok(Err(code)) => code,
        Err(_) => SP_ERR_INTERNAL,
    }
}

#[no_mangle]
pub unsafe extern "C" fn sp_aead_encrypt(
    key32: *const u8,
    nonce12: *const u8,
    aad: *const u8,
    aad_len: usize,
    pt: *const u8,
    pt_len: usize,
    out_ct: *mut u8,
    out_tag16: *mut u8,
) -> i32 {
    if key32.is_null()
        || nonce12.is_null()
        || out_tag16.is_null()
        || (aad_len > 0 && aad.is_null())
        || (pt_len > 0 && (pt.is_null() || out_ct.is_null()))
    {
        return SP_ERR_NULL_PTR;
    }
    let res = catch_unwind(AssertUnwindSafe(|| {
        let key: [u8; 32] = slice::from_raw_parts(key32, 32).try_into().unwrap();
        let nonce: [u8; 12] = slice::from_raw_parts(nonce12, 12).try_into().unwrap();
        let aad_slice = if aad_len == 0 {
            &[]
        } else {
            slice::from_raw_parts(aad, aad_len)
        };
        let pt_slice = if pt_len == 0 {
            &[]
        } else {
            slice::from_raw_parts(pt, pt_len)
        };
        let (ct, tag) = aead_seal(&key, &nonce, aad_slice, pt_slice);
        if !ct.is_empty() {
            slice::from_raw_parts_mut(out_ct, ct.len()).copy_from_slice(&ct);
        }
        slice::from_raw_parts_mut(out_tag16, 16).copy_from_slice(&tag);
    }));
    if res.is_ok() {
        SP_OK
    } else {
        SP_ERR_INTERNAL
    }
}

#[no_mangle]
pub unsafe extern "C" fn sp_aead_decrypt(
    key32: *const u8,
    nonce12: *const u8,
    aad: *const u8,
    aad_len: usize,
    ct: *const u8,
    ct_len: usize,
    tag16: *const u8,
    out_pt: *mut u8,
) -> i32 {
    if key32.is_null()
        || nonce12.is_null()
        || tag16.is_null()
        || (aad_len > 0 && aad.is_null())
        || (ct_len > 0 && (ct.is_null() || out_pt.is_null()))
    {
        return SP_ERR_NULL_PTR;
    }
    let res = catch_unwind(AssertUnwindSafe(|| {
        let key: [u8; 32] = slice::from_raw_parts(key32, 32).try_into().unwrap();
        let nonce: [u8; 12] = slice::from_raw_parts(nonce12, 12).try_into().unwrap();
        let tag: [u8; 16] = slice::from_raw_parts(tag16, 16).try_into().unwrap();
        let aad_slice = if aad_len == 0 {
            &[]
        } else {
            slice::from_raw_parts(aad, aad_len)
        };
        let ct_slice = if ct_len == 0 {
            &[]
        } else {
            slice::from_raw_parts(ct, ct_len)
        };
        let pt = aead_open(&key, &nonce, aad_slice, ct_slice, &tag)
            .map_err(|_| SP_ERR_DECRYPT_FAILED)?;
        if !pt.is_empty() {
            slice::from_raw_parts_mut(out_pt, pt.len()).copy_from_slice(&pt);
        }
        Ok::<(), i32>(())
    }));
    match res {
        Ok(Ok(())) => SP_OK,
        Ok(Err(code)) => code,
        Err(_) => SP_ERR_INTERNAL,
    }
}

#[no_mangle]
pub unsafe extern "C" fn sp_transcript_mac(
    auth_key: *const u8,
    auth_key_len: usize,
    c1_256: *const u8,
    c2_256: *const u8,
    c3_256: *const u8,
    out_mac32: *mut u8,
) -> i32 {
    if c1_256.is_null()
        || c2_256.is_null()
        || c3_256.is_null()
        || out_mac32.is_null()
        || (auth_key_len > 0 && auth_key.is_null())
    {
        return SP_ERR_NULL_PTR;
    }
    let res = catch_unwind(AssertUnwindSafe(|| {
        let key_slice = if auth_key_len == 0 {
            &[]
        } else {
            slice::from_raw_parts(auth_key, auth_key_len)
        };
        let c1: [u8; BLOCK_SIZE] = slice::from_raw_parts(c1_256, BLOCK_SIZE)
            .try_into()
            .unwrap();
        let c2: [u8; BLOCK_SIZE] = slice::from_raw_parts(c2_256, BLOCK_SIZE)
            .try_into()
            .unwrap();
        let c3: [u8; BLOCK_SIZE] = slice::from_raw_parts(c3_256, BLOCK_SIZE)
            .try_into()
            .unwrap();
        let mac = transcript_mac(key_slice, &c1, &c2, &c3);
        slice::from_raw_parts_mut(out_mac32, 32).copy_from_slice(&mac);
    }));
    if res.is_ok() {
        SP_OK
    } else {
        SP_ERR_INTERNAL
    }
}

#[no_mangle]
pub unsafe extern "C" fn sp_random_bytes(buf: *mut u8, len: usize) -> i32 {
    if len > 0 && buf.is_null() {
        return SP_ERR_NULL_PTR;
    }
    let res = catch_unwind(AssertUnwindSafe(|| {
        if len == 0 {
            return Ok(());
        }
        let slice = slice::from_raw_parts_mut(buf, len);
        os_random_bytes(slice).map_err(|_| SP_ERR_RNG_FAILED)
    }));
    match res {
        Ok(Ok(())) => SP_OK,
        Ok(Err(code)) => code,
        Err(_) => SP_ERR_INTERNAL,
    }
}

// ==================== v2.0 Ristretto255 (<100us) C ABI ====================

#[no_mangle]
pub unsafe extern "C" fn sp_v2_keypair_generate(out_kp: *mut *mut SpKeyPairV2) -> i32 {
    if out_kp.is_null() {
        return SP_ERR_NULL_PTR;
    }
    let res = catch_unwind(AssertUnwindSafe(|| {
        let kp = KeyPairV2::generate().map_err(|_| SP_ERR_RNG_FAILED)?;
        *out_kp = Box::into_raw(Box::new(SpKeyPairV2 { inner: kp }));
        Ok::<(), i32>(())
    }));
    match res {
        Ok(Ok(())) => SP_OK,
        Ok(Err(code)) => code,
        Err(_) => SP_ERR_INTERNAL,
    }
}

#[no_mangle]
pub unsafe extern "C" fn sp_v2_keypair_generate_seeded(
    seed32: *const u8,
    out_kp: *mut *mut SpKeyPairV2,
) -> i32 {
    if seed32.is_null() || out_kp.is_null() {
        return SP_ERR_NULL_PTR;
    }
    let res = catch_unwind(AssertUnwindSafe(|| {
        let seed: [u8; 32] = slice::from_raw_parts(seed32, 32).try_into().unwrap();
        let kp = KeyPairV2::generate_from_seed(seed).map_err(|_| SP_ERR_INTERNAL)?;
        *out_kp = Box::into_raw(Box::new(SpKeyPairV2 { inner: kp }));
        Ok::<(), i32>(())
    }));
    match res {
        Ok(Ok(())) => SP_OK,
        Ok(Err(code)) => code,
        Err(_) => SP_ERR_INTERNAL,
    }
}

#[no_mangle]
pub unsafe extern "C" fn sp_v2_keypair_free(kp: *mut SpKeyPairV2) {
    if !kp.is_null() {
        let _ = catch_unwind(AssertUnwindSafe(|| {
            drop(Box::from_raw(kp));
        }));
    }
}

#[no_mangle]
pub unsafe extern "C" fn sp_v2_keypair_fingerprint(kp: *const SpKeyPairV2, out32: *mut u8) -> i32 {
    if kp.is_null() || out32.is_null() {
        return SP_ERR_NULL_PTR;
    }
    let res = catch_unwind(AssertUnwindSafe(|| {
        let fp = (*kp).inner.fingerprint();
        slice::from_raw_parts_mut(out32, 32).copy_from_slice(&fp);
    }));
    if res.is_ok() { SP_OK } else { SP_ERR_INTERNAL }
}

#[no_mangle]
pub unsafe extern "C" fn sp_v2_three_pass_init(
    sender_kp: *const SpKeyPairV2,
    out_c1_32: *mut u8,
    out_session_key32: *mut u8,
) -> i32 {
    if sender_kp.is_null() || out_c1_32.is_null() || out_session_key32.is_null() {
        return SP_ERR_NULL_PTR;
    }
    let res = catch_unwind(AssertUnwindSafe(|| {
        let (c1, key) = v2_three_pass_init(&(*sender_kp).inner).map_err(|_| SP_ERR_RNG_FAILED)?;
        slice::from_raw_parts_mut(out_c1_32, V2_BLOCK_SIZE).copy_from_slice(&c1);
        slice::from_raw_parts_mut(out_session_key32, 32).copy_from_slice(&key);
        Ok::<(), i32>(())
    }));
    match res {
        Ok(Ok(())) => SP_OK,
        Ok(Err(code)) => code,
        Err(_) => SP_ERR_INTERNAL,
    }
}

#[no_mangle]
pub unsafe extern "C" fn sp_v2_three_pass_respond(
    receiver_kp: *const SpKeyPairV2,
    c1_32: *const u8,
    out_c2_32: *mut u8,
) -> i32 {
    if receiver_kp.is_null() || c1_32.is_null() || out_c2_32.is_null() {
        return SP_ERR_NULL_PTR;
    }
    let res = catch_unwind(AssertUnwindSafe(|| {
        let c1: [u8; 32] = slice::from_raw_parts(c1_32, 32).try_into().unwrap();
        let c2 = v2_three_pass_respond(&(*receiver_kp).inner, &c1)
            .map_err(|_| SP_ERR_INVALID_GROUP_ELEM)?;
        slice::from_raw_parts_mut(out_c2_32, 32).copy_from_slice(&c2);
        Ok::<(), i32>(())
    }));
    match res {
        Ok(Ok(())) => SP_OK,
        Ok(Err(code)) => code,
        Err(_) => SP_ERR_INTERNAL,
    }
}

#[no_mangle]
pub unsafe extern "C" fn sp_v2_three_pass_peel(
    sender_kp: *const SpKeyPairV2,
    c2_32: *const u8,
    out_c3_32: *mut u8,
) -> i32 {
    if sender_kp.is_null() || c2_32.is_null() || out_c3_32.is_null() {
        return SP_ERR_NULL_PTR;
    }
    let res = catch_unwind(AssertUnwindSafe(|| {
        let c2: [u8; 32] = slice::from_raw_parts(c2_32, 32).try_into().unwrap();
        let c3 = v2_three_pass_peel(&(*sender_kp).inner, &c2)
            .map_err(|_| SP_ERR_INVALID_GROUP_ELEM)?;
        slice::from_raw_parts_mut(out_c3_32, 32).copy_from_slice(&c3);
        Ok::<(), i32>(())
    }));
    match res {
        Ok(Ok(())) => SP_OK,
        Ok(Err(code)) => code,
        Err(_) => SP_ERR_INTERNAL,
    }
}

#[no_mangle]
pub unsafe extern "C" fn sp_v2_three_pass_finish(
    receiver_kp: *const SpKeyPairV2,
    c3_32: *const u8,
    out_session_key32: *mut u8,
) -> i32 {
    if receiver_kp.is_null() || c3_32.is_null() || out_session_key32.is_null() {
        return SP_ERR_NULL_PTR;
    }
    let res = catch_unwind(AssertUnwindSafe(|| {
        let c3: [u8; 32] = slice::from_raw_parts(c3_32, 32).try_into().unwrap();
        let key = v2_three_pass_finish(&(*receiver_kp).inner, &c3)
            .map_err(|_| SP_ERR_INVALID_GROUP_ELEM)?;
        slice::from_raw_parts_mut(out_session_key32, 32).copy_from_slice(&key);
        Ok::<(), i32>(())
    }));
    match res {
        Ok(Ok(())) => SP_OK,
        Ok(Err(code)) => code,
        Err(_) => SP_ERR_INTERNAL,
    }
}

#[no_mangle]
pub unsafe extern "C" fn sp_v2_transcript_mac(
    auth_key: *const u8,
    auth_key_len: usize,
    c1_32: *const u8,
    c2_32: *const u8,
    c3_32: *const u8,
    out_mac32: *mut u8,
) -> i32 {
    if c1_32.is_null()
        || c2_32.is_null()
        || c3_32.is_null()
        || out_mac32.is_null()
        || (auth_key_len > 0 && auth_key.is_null())
    {
        return SP_ERR_NULL_PTR;
    }
    let res = catch_unwind(AssertUnwindSafe(|| {
        let k = if auth_key_len == 0 {
            &[]
        } else {
            slice::from_raw_parts(auth_key, auth_key_len)
        };
        let c1: [u8; 32] = slice::from_raw_parts(c1_32, 32).try_into().unwrap();
        let c2: [u8; 32] = slice::from_raw_parts(c2_32, 32).try_into().unwrap();
        let c3: [u8; 32] = slice::from_raw_parts(c3_32, 32).try_into().unwrap();
        let mac = v2_transcript_mac(k, &c1, &c2, &c3);
        slice::from_raw_parts_mut(out_mac32, 32).copy_from_slice(&mac);
    }));
    if res.is_ok() { SP_OK } else { SP_ERR_INTERNAL }
}

// ==================== Zero-Copy In-Place AVX2 AEAD ====================

#[no_mangle]
pub unsafe extern "C" fn sp_aead_encrypt_in_place(
    key32: *const u8,
    nonce12: *const u8,
    aad: *const u8,
    aad_len: usize,
    buf: *mut u8,
    len: usize,
    out_tag16: *mut u8,
) -> i32 {
    if key32.is_null()
        || nonce12.is_null()
        || out_tag16.is_null()
        || (aad_len > 0 && aad.is_null())
        || (len > 0 && buf.is_null())
    {
        return SP_ERR_NULL_PTR;
    }
    let res = catch_unwind(AssertUnwindSafe(|| {
        let key: [u8; 32] = slice::from_raw_parts(key32, 32).try_into().unwrap();
        let nonce: [u8; 12] = slice::from_raw_parts(nonce12, 12).try_into().unwrap();
        let aad_s = if aad_len == 0 { &[] } else { slice::from_raw_parts(aad, aad_len) };
        let data = if len == 0 { &mut [] } else { slice::from_raw_parts_mut(buf, len) };
        let tag = aead_seal_in_place(&key, &nonce, aad_s, data);
        slice::from_raw_parts_mut(out_tag16, 16).copy_from_slice(&tag);
    }));
    if res.is_ok() { SP_OK } else { SP_ERR_INTERNAL }
}

#[no_mangle]
pub unsafe extern "C" fn sp_aead_decrypt_in_place(
    key32: *const u8,
    nonce12: *const u8,
    aad: *const u8,
    aad_len: usize,
    buf: *mut u8,
    len: usize,
    tag16: *const u8,
) -> i32 {
    if key32.is_null()
        || nonce12.is_null()
        || tag16.is_null()
        || (aad_len > 0 && aad.is_null())
        || (len > 0 && buf.is_null())
    {
        return SP_ERR_NULL_PTR;
    }
    let res = catch_unwind(AssertUnwindSafe(|| {
        let key: [u8; 32] = slice::from_raw_parts(key32, 32).try_into().unwrap();
        let nonce: [u8; 12] = slice::from_raw_parts(nonce12, 12).try_into().unwrap();
        let tag: [u8; 16] = slice::from_raw_parts(tag16, 16).try_into().unwrap();
        let aad_s = if aad_len == 0 { &[] } else { slice::from_raw_parts(aad, aad_len) };
        let data = if len == 0 { &mut [] } else { slice::from_raw_parts_mut(buf, len) };
        aead_open_in_place(&key, &nonce, aad_s, data, &tag).map_err(|_| SP_ERR_DECRYPT_FAILED)
    }));
    match res {
        Ok(Ok(())) => SP_OK,
        Ok(Err(code)) => code,
        Err(_) => SP_ERR_INTERNAL,
    }
}

// ==================== GPU Batch Acceleration C ABI ====================

#[no_mangle]
pub extern "C" fn sp_gpu_is_available() -> i32 {
    let res = catch_unwind(gpu_is_available);
    match res {
        Ok(true) => 1,
        _ => 0,
    }
}

#[no_mangle]
pub unsafe extern "C" fn sp_gpu_device_name(out_buf: *mut u8, out_cap: usize) -> i32 {
    if out_buf.is_null() || out_cap == 0 {
        return SP_ERR_NULL_PTR;
    }
    let res = catch_unwind(AssertUnwindSafe(|| {
        let name = gpu_device_name();
        let bytes = name.as_bytes();
        let copy_len = bytes.len().min(out_cap - 1);
        let dst = slice::from_raw_parts_mut(out_buf, out_cap);
        dst[..copy_len].copy_from_slice(&bytes[..copy_len]);
        dst[copy_len] = 0;
    }));
    if res.is_ok() { SP_OK } else { SP_ERR_INTERNAL }
}

#[no_mangle]
pub unsafe extern "C" fn sp_gpu_v2_batch_respond(
    receiver_kp: *const SpKeyPairV2,
    c1_batch: *const u8,
    count: usize,
    out_c2_batch: *mut u8,
) -> i32 {
    if receiver_kp.is_null() || (count > 0 && (c1_batch.is_null() || out_c2_batch.is_null())) {
        return SP_ERR_NULL_PTR;
    }
    let res = catch_unwind(AssertUnwindSafe(|| {
        if count == 0 {
            return Ok(());
        }
        let in_slice = slice::from_raw_parts(c1_batch, count * 32);
        let pts: Vec<[u8; 32]> = in_slice.chunks_exact(32).map(|c| c.try_into().unwrap()).collect();
        let out_pts = gpu_v2_batch_respond(&(*receiver_kp).inner, &pts)
            .map_err(|_| SP_ERR_GPU_FAILED)?;
        let out_slice = slice::from_raw_parts_mut(out_c2_batch, count * 32);
        for (i, p) in out_pts.iter().enumerate() {
            out_slice[i * 32..(i + 1) * 32].copy_from_slice(p);
        }
        Ok::<(), i32>(())
    }));
    match res {
        Ok(Ok(())) => SP_OK,
        Ok(Err(code)) => code,
        Err(_) => SP_ERR_INTERNAL,
    }
}

#[no_mangle]
pub unsafe extern "C" fn sp_gpu_v2_batch_finish(
    receiver_kp: *const SpKeyPairV2,
    c3_batch: *const u8,
    count: usize,
    out_keys_batch: *mut u8,
) -> i32 {
    if receiver_kp.is_null() || (count > 0 && (c3_batch.is_null() || out_keys_batch.is_null())) {
        return SP_ERR_NULL_PTR;
    }
    let res = catch_unwind(AssertUnwindSafe(|| {
        if count == 0 {
            return Ok(());
        }
        let in_slice = slice::from_raw_parts(c3_batch, count * 32);
        let pts: Vec<[u8; 32]> = in_slice.chunks_exact(32).map(|c| c.try_into().unwrap()).collect();
        let out_keys =
            gpu_v2_batch_finish(&(*receiver_kp).inner, &pts).map_err(|_| SP_ERR_GPU_FAILED)?;
        let out_slice = slice::from_raw_parts_mut(out_keys_batch, count * 32);
        for (i, k) in out_keys.iter().enumerate() {
            out_slice[i * 32..(i + 1) * 32].copy_from_slice(k);
        }
        Ok::<(), i32>(())
    }));
    match res {
        Ok(Ok(())) => SP_OK,
        Ok(Err(code)) => code,
        Err(_) => SP_ERR_INTERNAL,
    }
}

#[no_mangle]
pub unsafe extern "C" fn sp_gpu_aead_encrypt_chunks(
    key32: *const u8,
    base_nonce12: *const u8,
    chunk_size: usize,
    pt: *const u8,
    pt_len: usize,
    out_ct: *mut u8,
    out_tags: *mut u8,
) -> i32 {
    if key32.is_null()
        || base_nonce12.is_null()
        || (pt_len > 0 && (pt.is_null() || out_ct.is_null() || out_tags.is_null()))
    {
        return SP_ERR_NULL_PTR;
    }
    if chunk_size == 0 || chunk_size % 64 != 0 {
        return SP_ERR_INVALID_LEN;
    }
    let res = catch_unwind(AssertUnwindSafe(|| {
        if pt_len == 0 {
            return Ok(());
        }
        let key: [u8; 32] = slice::from_raw_parts(key32, 32).try_into().unwrap();
        let nonce: [u8; 12] = slice::from_raw_parts(base_nonce12, 12).try_into().unwrap();
        let pt_s = slice::from_raw_parts(pt, pt_len);
        let (ct, tags) =
            gpu_aead_encrypt_chunks(&key, &nonce, chunk_size, pt_s).map_err(|_| SP_ERR_GPU_FAILED)?;
        slice::from_raw_parts_mut(out_ct, ct.len()).copy_from_slice(&ct);
        let tag_dst = slice::from_raw_parts_mut(out_tags, tags.len() * 16);
        for (i, t) in tags.iter().enumerate() {
            tag_dst[i * 16..(i + 1) * 16].copy_from_slice(t);
        }
        Ok::<(), i32>(())
    }));
    match res {
        Ok(Ok(())) => SP_OK,
        Ok(Err(code)) => code,
        Err(_) => SP_ERR_INTERNAL,
    }
}

#[no_mangle]
pub unsafe extern "C" fn sp_gpu_aead_decrypt_chunks(
    key32: *const u8,
    base_nonce12: *const u8,
    chunk_size: usize,
    ct: *const u8,
    ct_len: usize,
    tags: *const u8,
    num_chunks: usize,
    out_pt: *mut u8,
) -> i32 {
    if key32.is_null()
        || base_nonce12.is_null()
        || (ct_len > 0 && (ct.is_null() || tags.is_null() || out_pt.is_null()))
    {
        return SP_ERR_NULL_PTR;
    }
    if chunk_size == 0 || chunk_size % 64 != 0 {
        return SP_ERR_INVALID_LEN;
    }
    let res = catch_unwind(AssertUnwindSafe(|| {
        if ct_len == 0 {
            return Ok(());
        }
        let key: [u8; 32] = slice::from_raw_parts(key32, 32).try_into().unwrap();
        let nonce: [u8; 12] = slice::from_raw_parts(base_nonce12, 12).try_into().unwrap();
        let ct_s = slice::from_raw_parts(ct, ct_len);
        let tag_s = slice::from_raw_parts(tags, num_chunks * 16);
        let tag_vec: Vec<[u8; 16]> = tag_s.chunks_exact(16).map(|t| t.try_into().unwrap()).collect();
        let pt = gpu_aead_decrypt_chunks(&key, &nonce, chunk_size, ct_s, &tag_vec)
            .map_err(|_| SP_ERR_DECRYPT_FAILED)?;
        slice::from_raw_parts_mut(out_pt, pt.len()).copy_from_slice(&pt);
        Ok::<(), i32>(())
    }));
    match res {
        Ok(Ok(())) => SP_OK,
        Ok(Err(code)) => code,
        Err(_) => SP_ERR_INTERNAL,
    }
}
