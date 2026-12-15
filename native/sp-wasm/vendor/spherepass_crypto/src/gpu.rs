//! OpenCL GPU Batch Acceleration Engine with Zero-External-Crate Dynamic Runtime Loading
//! and Automatic Multi-Threaded CPU Fallback.
//!
//! Accelerates:
//! 1. Batch ChaCha20-Poly1305 chunked AEAD for large (>= 1 GB streaming) payloads.
//! 2. Batch Ristretto255 constant-time scalar multiplication (Respond & Blinded Finish).

use core::ffi::{c_char, c_void};
use core::ptr;
use std::sync::{Mutex, OnceLock};
use std::thread;

use crate::aead::{aead_open_in_place, aead_seal_in_place, derive_chunk_nonce};
use crate::hash::hkdf_sha256;
use crate::protocol_v2::{v2_three_pass_finish, v2_three_pass_respond, KeyPairV2};
use crate::rng::zeroize_bytes;

const CL_DEVICE_TYPE_GPU: u64 = 1 << 2;
const CL_DEVICE_NAME: u32 = 0x102B;
const CL_DEVICE_VENDOR: u32 = 0x102C;
const CL_PROGRAM_BUILD_LOG: u32 = 0x1183;
const CL_MEM_READ_WRITE: u64 = 1 << 0;
const CL_MEM_WRITE_ONLY: u64 = 1 << 1;
const CL_MEM_READ_ONLY: u64 = 1 << 2;
const CL_MEM_COPY_HOST_PTR: u64 = 1 << 5;
const CL_TRUE: u32 = 1;

const OPENCL_KERNELS: &str = r#"
inline uint rotl32(uint x, uint n) {
    return (x << n) | (x >> (32u - n));
}

inline void chacha_qr(uint* a, uint* b, uint* c, uint* d) {
    *a += *b; *d = rotl32(*d ^ *a, 16u);
    *c += *d; *b = rotl32(*b ^ *c, 12u);
    *a += *b; *d = rotl32(*d ^ *a, 8u);
    *c += *d; *b = rotl32(*b ^ *c, 7u);
}

inline void chacha_block_words(__global const uint* key_words, uint ctr, uint n0, uint n1, uint n2, uint out[16]) {
    uint x[16];
    x[0] = 0x61707865u; x[1] = 0x3320646eu; x[2] = 0x79622d32u; x[3] = 0x6b206574u;
    for (int i = 0; i < 8; ++i) x[4 + i] = key_words[i];
    x[12] = ctr; x[13] = n0; x[14] = n1; x[15] = n2;

    uint s[16];
    for (int i = 0; i < 16; ++i) s[i] = x[i];

    for (int r = 0; r < 10; ++r) {
        chacha_qr(&x[0], &x[4], &x[8],  &x[12]);
        chacha_qr(&x[1], &x[5], &x[9],  &x[13]);
        chacha_qr(&x[2], &x[6], &x[10], &x[14]);
        chacha_qr(&x[3], &x[7], &x[11], &x[15]);
        chacha_qr(&x[0], &x[5], &x[10], &x[15]);
        chacha_qr(&x[1], &x[6], &x[11], &x[12]);
        chacha_qr(&x[2], &x[7], &x[8],  &x[13]);
        chacha_qr(&x[3], &x[4], &x[9],  &x[14]);
    }
    for (int i = 0; i < 16; ++i) out[i] = x[i] + s[i];
}

__kernel void chacha20_chunks_kernel(
    __global const uint* key_words,
    __global const uint* base_nonce_words,
    __global const uchar* input,
    __global uchar* output,
    const uint total_len,
    const uint chunk_size,
    const uint blocks_per_chunk,
    const uint total_blocks
) {
    uint gid = (uint)get_global_id(0);
    if (gid >= total_blocks) return;

    uint chunk_idx = gid / blocks_per_chunk;
    uint blk_in_chunk = gid % blocks_per_chunk;
    ulong byte_off = (ulong)chunk_idx * (ulong)chunk_size + (ulong)blk_in_chunk * 64UL;
    if (byte_off >= (ulong)total_len) return;

    uint n0 = base_nonce_words[0];
    uint n1 = base_nonce_words[1] ^ chunk_idx;
    uint n2 = base_nonce_words[2];

    uint ks[16];
    chacha_block_words(key_words, 1u + blk_in_chunk, n0, n1, n2, ks);

    uint avail = total_len - (uint)byte_off;
    uint chunk_rem = chunk_size - blk_in_chunk * 64u;
    uint take = avail < chunk_rem ? avail : chunk_rem;
    if (take > 64u) take = 64u;

    __global const uchar* src = input + byte_off;
    __global uchar* dst = output + byte_off;
    for (uint i = 0u; i < take; ++i) {
        uchar kbyte = (uchar)((ks[i >> 2] >> ((i & 3u) * 8u)) & 0xffu);
        dst[i] = src[i] ^ kbyte;
    }
}

inline ulong load_le64_global(__global const uchar* p) {
    return ((ulong)p[0]) | ((ulong)p[1] << 8) | ((ulong)p[2] << 16) | ((ulong)p[3] << 24) |
           ((ulong)p[4] << 32) | ((ulong)p[5] << 40) | ((ulong)p[6] << 48) | ((ulong)p[7] << 56);
}

inline void poly1305_feed(ulong h[5], const ulong r[5], const ulong s_r[5], ulong lo, ulong hi) {
    h[0] += lo & 0x3ffffffUL;
    h[1] += (lo >> 26) & 0x3ffffffUL;
    h[2] += ((lo >> 52) | (hi << 12)) & 0x3ffffffUL;
    h[3] += (hi >> 14) & 0x3ffffffUL;
    h[4] += (hi >> 40) | (1UL << 24);

    ulong d0 = h[0]*r[0] + h[1]*s_r[4] + h[2]*s_r[3] + h[3]*s_r[2] + h[4]*s_r[1];
    ulong d1 = h[0]*r[1] + h[1]*r[0]   + h[2]*s_r[4] + h[3]*s_r[3] + h[4]*s_r[2];
    ulong d2 = h[0]*r[2] + h[1]*r[1]   + h[2]*r[0]   + h[3]*s_r[4] + h[4]*s_r[3];
    ulong d3 = h[0]*r[3] + h[1]*r[2]   + h[2]*r[1]   + h[3]*r[0]   + h[4]*s_r[4];
    ulong d4 = h[0]*r[4] + h[1]*r[3]   + h[2]*r[2]   + h[3]*r[1]   + h[4]*r[0];

    ulong c;
    c = d0 >> 26; h[0] = d0 & 0x3ffffffUL; d1 += c;
    c = d1 >> 26; h[1] = d1 & 0x3ffffffUL; d2 += c;
    c = d2 >> 26; h[2] = d2 & 0x3ffffffUL; d3 += c;
    c = d3 >> 26; h[3] = d3 & 0x3ffffffUL; d4 += c;
    c = d4 >> 26; h[4] = d4 & 0x3ffffffUL; h[0] += c * 5UL;
    c = h[0] >> 26; h[0] &= 0x3ffffffUL; h[1] += c;
}

__kernel void poly1305_chunks_kernel(
    __global const uint* key_words,
    __global const uint* base_nonce_words,
    __global const uchar* ct,
    __global uchar* out_tags,
    const uint total_len,
    const uint chunk_size,
    const uint num_chunks
) {
    uint chunk_idx = (uint)get_global_id(0);
    if (chunk_idx >= num_chunks) return;

    ulong start = (ulong)chunk_idx * (ulong)chunk_size;
    uint clen = (start + (ulong)chunk_size <= (ulong)total_len) ? chunk_size : (total_len - (uint)start);

    uint n0 = base_nonce_words[0];
    uint n1 = base_nonce_words[1] ^ chunk_idx;
    uint n2 = base_nonce_words[2];
    uint otk[16];
    chacha_block_words(key_words, 0u, n0, n1, n2, otk);

    // Clamp r (otk[0..3])
    otk[0] &= 0x0fffffffu;
    otk[1] &= 0x0ffffffcu;
    otk[2] &= 0x0ffffffcu;
    otk[3] &= 0x0ffffffcu;

    ulong t0 = ((ulong)otk[0]) | ((ulong)otk[1] << 32);
    ulong t1 = ((ulong)otk[2]) | ((ulong)otk[3] << 32);

    ulong r[5];
    r[0] = t0 & 0x3ffffffUL;
    r[1] = (t0 >> 26) & 0x3ffffffUL;
    r[2] = ((t0 >> 52) | (t1 << 12)) & 0x3ffffffUL;
    r[3] = (t1 >> 14) & 0x3ffffffUL;
    r[4] = (t1 >> 40) & 0x3ffffffUL;

    ulong s_r[5];
    for (int i = 0; i < 5; ++i) s_r[i] = r[i] * 5UL;

    ulong h[5] = {0, 0, 0, 0, 0};
    uint off = 0u;
    __global const uchar* p = ct + start;
    while (off + 16u <= clen) {
        ulong lo = load_le64_global(p + off);
        ulong hi = load_le64_global(p + off + 8u);
        poly1305_feed(h, r, s_r, lo, hi);
        off += 16u;
    }
    if (off < clen) {
        uchar blk[16];
        for (int i = 0; i < 16; ++i) blk[i] = 0;
        uint rem = clen - off;
        for (uint i = 0u; i < rem; ++i) blk[i] = p[off + i];
        ulong lo = ((ulong)blk[0]) | ((ulong)blk[1] << 8) | ((ulong)blk[2] << 16) | ((ulong)blk[3] << 24) |
                   ((ulong)blk[4] << 32) | ((ulong)blk[5] << 40) | ((ulong)blk[6] << 48) | ((ulong)blk[7] << 56);
        ulong hi = ((ulong)blk[8]) | ((ulong)blk[9] << 8) | ((ulong)blk[10] << 16) | ((ulong)blk[11] << 24) |
                   ((ulong)blk[12] << 32) | ((ulong)blk[13] << 40) | ((ulong)blk[14] << 48) | ((ulong)blk[15] << 56);
        poly1305_feed(h, r, s_r, lo, hi);
    }

    // Length block: (aad_len=0, ct_len=clen)
    poly1305_feed(h, r, s_r, 0UL, (ulong)clen);

    // Finalize
    ulong c = h[1] >> 26; h[1] &= 0x3ffffffUL; h[2] += c;
    c = h[2] >> 26; h[2] &= 0x3ffffffUL; h[3] += c;
    c = h[3] >> 26; h[3] &= 0x3ffffffUL; h[4] += c;
    c = h[4] >> 26; h[4] &= 0x3ffffffUL; h[0] += c * 5UL;
    c = h[0] >> 26; h[0] &= 0x3ffffffUL; h[1] += c;

    ulong g[5];
    g[0] = h[0] + 5UL; c = g[0] >> 26; g[0] &= 0x3ffffffUL;
    g[1] = h[1] + c;   c = g[1] >> 26; g[1] &= 0x3ffffffUL;
    g[2] = h[2] + c;   c = g[2] >> 26; g[2] &= 0x3ffffffUL;
    g[3] = h[3] + c;   c = g[3] >> 26; g[3] &= 0x3ffffffUL;
    g[4] = h[4] + c - (1UL << 26);

    ulong mask = (g[4] >> 63) - 1UL;
    for (int i = 0; i < 5; ++i) h[i] = (h[i] & ~mask) | (g[i] & mask);

    ulong f0 = (h[0] | (h[1] << 26)) + ((ulong)otk[4] | ((ulong)otk[5] << 32) & 0x000fffffUL);
    // Recombine h into 64-bit halves cleanly:
    ulong h_lo = h[0] | (h[1] << 26) | (h[2] << 52);
    ulong h_hi = (h[2] >> 12) | (h[3] << 14) | (h[4] << 40);
    ulong s_lo = ((ulong)otk[4]) | ((ulong)otk[5] << 32);
    ulong s_hi = ((ulong)otk[6]) | ((ulong)otk[7] << 32);

    ulong tag_lo = h_lo + s_lo;
    ulong carry = (tag_lo < h_lo) ? 1UL : 0UL;
    ulong tag_hi = h_hi + s_hi + carry;
    (void)f0;

    __global uchar* dst = out_tags + (ulong)chunk_idx * 16UL;
    for (int i = 0; i < 8; ++i) {
        dst[i] = (uchar)((tag_lo >> (i * 8)) & 0xffUL);
        dst[8 + i] = (uchar)((tag_hi >> (i * 8)) & 0xffUL);
    }
}

__kernel void zeroize_u32_kernel(__global uint* buf, const uint count) {
    uint gid = (uint)get_global_id(0);
    if (gid < count) buf[gid] = 0u;
}

// ==================== Ristretto255 Batch Kernel ====================
#define MASK51 0x7ffffffffffffUL

typedef struct { ulong v[5]; } fe_t;
typedef struct { fe_t X, Y, Z, T; } ed_t;
typedef struct { ulong l; ulong h; } u128_t;

inline void u128_madd(u128_t* acc, ulong a, ulong b) {
    ulong lo = a * b;
    ulong hi = mul_hi(a, b);
    ulong old = acc->l;
    acc->l = old + lo;
    acc->h += hi + (acc->l < old ? 1UL : 0UL);
}

inline ulong u128_shr51(u128_t x) {
    return (x.l >> 51) | (x.h << 13);
}

inline fe_t fe_reduce_weak(fe_t a) {
    ulong c;
    c = a.v[0] >> 51; a.v[0] &= MASK51; a.v[1] += c;
    c = a.v[1] >> 51; a.v[1] &= MASK51; a.v[2] += c;
    c = a.v[2] >> 51; a.v[2] &= MASK51; a.v[3] += c;
    c = a.v[3] >> 51; a.v[3] &= MASK51; a.v[4] += c;
    c = a.v[4] >> 51; a.v[4] &= MASK51; a.v[0] += c * 19UL;
    return a;
}

inline fe_t fe_add(fe_t a, fe_t b) {
    fe_t r;
    for (int i = 0; i < 5; ++i) r.v[i] = a.v[i] + b.v[i];
    return fe_reduce_weak(r);
}

inline fe_t fe_sub(fe_t a, fe_t b) {
    fe_t rb = fe_reduce_weak(b);
    fe_t r;
    r.v[0] = (a.v[0] + 4UL * (MASK51 - 18UL)) - rb.v[0];
    for (int i = 1; i < 5; ++i) r.v[i] = (a.v[i] + 4UL * MASK51) - rb.v[i];
    return fe_reduce_weak(r);
}

inline fe_t fe_neg(fe_t a) {
    fe_t z = {{0, 0, 0, 0, 0}};
    return fe_sub(z, a);
}

inline fe_t fe_ct_select(fe_t a, fe_t b, ulong choice_a) {
    ulong ma = 0UL - (choice_a & 1UL);
    ulong mb = ~ma;
    fe_t r;
    for (int i = 0; i < 5; ++i) r.v[i] = (a.v[i] & ma) | (b.v[i] & mb);
    return r;
}

inline fe_t fe_mul(fe_t a, fe_t b) {
    ulong b1_19 = b.v[1] * 19UL;
    ulong b2_19 = b.v[2] * 19UL;
    ulong b3_19 = b.v[3] * 19UL;
    ulong b4_19 = b.v[4] * 19UL;

    u128_t t0 = {0, 0}, t1 = {0, 0}, t2 = {0, 0}, t3 = {0, 0}, t4 = {0, 0};
    u128_madd(&t0, a.v[0], b.v[0]); u128_madd(&t0, a.v[1], b4_19); u128_madd(&t0, a.v[2], b3_19); u128_madd(&t0, a.v[3], b2_19); u128_madd(&t0, a.v[4], b1_19);
    u128_madd(&t1, a.v[0], b.v[1]); u128_madd(&t1, a.v[1], b.v[0]); u128_madd(&t1, a.v[2], b4_19); u128_madd(&t1, a.v[3], b3_19); u128_madd(&t1, a.v[4], b2_19);
    u128_madd(&t2, a.v[0], b.v[2]); u128_madd(&t2, a.v[1], b.v[1]); u128_madd(&t2, a.v[2], b.v[0]); u128_madd(&t2, a.v[3], b4_19); u128_madd(&t2, a.v[4], b3_19);
    u128_madd(&t3, a.v[0], b.v[3]); u128_madd(&t3, a.v[1], b.v[2]); u128_madd(&t3, a.v[2], b.v[1]); u128_madd(&t3, a.v[3], b.v[0]); u128_madd(&t3, a.v[4], b4_19);
    u128_madd(&t4, a.v[0], b.v[4]); u128_madd(&t4, a.v[1], b.v[3]); u128_madd(&t4, a.v[2], b.v[2]); u128_madd(&t4, a.v[3], b.v[1]); u128_madd(&t4, a.v[4], b.v[0]);

    fe_t res;
    ulong c;
    res.v[0] = t0.l & MASK51; c = u128_shr51(t0);
    t1.l += c; if (t1.l < c) t1.h++;
    res.v[1] = t1.l & MASK51; c = u128_shr51(t1);
    t2.l += c; if (t2.l < c) t2.h++;
    res.v[2] = t2.l & MASK51; c = u128_shr51(t2);
    t3.l += c; if (t3.l < c) t3.h++;
    res.v[3] = t3.l & MASK51; c = u128_shr51(t3);
    t4.l += c; if (t4.l < c) t4.h++;
    res.v[4] = t4.l & MASK51; c = u128_shr51(t4);
    res.v[0] += c * 19UL;
    c = res.v[0] >> 51; res.v[0] &= MASK51; res.v[1] += c;
    return res;
}

inline fe_t fe_sq(fe_t a) { return fe_mul(a, a); }
fe_t fe_sqn(fe_t a, int n) { for (int i = 0; i < n; ++i) a = fe_sq(a); return a; }

fe_t fe_pow22523(fe_t z) {
    fe_t t0 = fe_sq(z);
    fe_t t1 = fe_sqn(t0, 2);
    fe_t t2 = fe_mul(z, t1);
    fe_t t3 = fe_mul(t0, t2);
    fe_t t4 = fe_sq(t3);
    fe_t t5 = fe_mul(t2, t4);
    fe_t t6 = fe_sqn(t5, 5);
    fe_t t7 = fe_mul(t6, t5);
    fe_t t8 = fe_sqn(t7, 10);
    fe_t t9 = fe_mul(t8, t7);
    fe_t t10 = fe_sqn(t9, 20);
    fe_t t11 = fe_mul(t10, t9);
    fe_t t12 = fe_sqn(t11, 10);
    fe_t t13 = fe_mul(t12, t7);
    fe_t t14 = fe_sqn(t13, 50);
    fe_t t15 = fe_mul(t14, t13);
    fe_t t16 = fe_sqn(t15, 100);
    fe_t t17 = fe_mul(t16, t15);
    fe_t t18 = fe_sqn(t17, 50);
    fe_t t19 = fe_mul(t18, t13);
    fe_t t20 = fe_sqn(t19, 2);
    return fe_mul(t20, z);
}

inline void fe_to_bytes(fe_t f, uchar out[32]) {
    fe_t h = fe_reduce_weak(fe_reduce_weak(f));
    ulong q = (h.v[0] + 19UL) >> 51;
    q = (h.v[1] + q) >> 51;
    q = (h.v[2] + q) >> 51;
    q = (h.v[3] + q) >> 51;
    q = (h.v[4] + q) >> 51;

    h.v[0] += 19UL * q;
    ulong c = h.v[0] >> 51; h.v[0] &= MASK51; h.v[1] += c;
    c = h.v[1] >> 51; h.v[1] &= MASK51; h.v[2] += c;
    c = h.v[2] >> 51; h.v[2] &= MASK51; h.v[3] += c;
    c = h.v[3] >> 51; h.v[3] &= MASK51; h.v[4] += c;
    h.v[4] &= MASK51;

    ulong w[4];
    w[0] = h.v[0] | (h.v[1] << 51);
    w[1] = (h.v[1] >> 13) | (h.v[2] << 38);
    w[2] = (h.v[2] >> 26) | (h.v[3] << 25);
    w[3] = (h.v[3] >> 39) | (h.v[4] << 12);
    for (int i = 0; i < 4; ++i) {
        for (int b = 0; b < 8; ++b) out[i * 8 + b] = (uchar)((w[i] >> (b * 8)) & 0xffUL);
    }
}

inline fe_t fe_from_bytes(const uchar in[32]) {
    ulong w[4] = {0, 0, 0, 0};
    for (int i = 0; i < 4; ++i) {
        for (int b = 0; b < 8; ++b) w[i] |= ((ulong)in[i * 8 + b]) << (b * 8);
    }
    fe_t f;
    f.v[0] = w[0] & MASK51;
    f.v[1] = ((w[0] >> 51) | (w[1] << 13)) & MASK51;
    f.v[2] = ((w[1] >> 38) | (w[2] << 26)) & MASK51;
    f.v[3] = ((w[2] >> 25) | (w[3] << 39)) & MASK51;
    f.v[4] = (w[3] >> 12) & MASK51;
    return f;
}

inline ulong fe_ct_eq(fe_t a, fe_t b) {
    uchar ba[32], bb[32];
    fe_to_bytes(a, ba); fe_to_bytes(b, bb);
    uint d = 0u;
    for (int i = 0; i < 32; ++i) d |= (uint)(ba[i] ^ bb[i]);
    return (ulong)(1u ^ (((uint)(0u - d) >> 31) & 1u));
}

inline ulong fe_is_neg(fe_t a) {
    uchar ba[32]; fe_to_bytes(a, ba);
    return (ulong)(ba[0] & 1u);
}

inline fe_t fe_abs(fe_t a) {
    return fe_ct_select(fe_neg(a), a, fe_is_neg(a));
}

ulong fe_sqrt_ratio_m1(fe_t u, fe_t v, fe_t* out_r) {
    fe_t SQRT_M1 = {{1718705420411056UL, 234908883556509UL, 2233514472574048UL, 2117202627021982UL, 765476049583133UL}};
    fe_t v3 = fe_mul(fe_sq(v), v);
    fe_t v7 = fe_mul(fe_sq(v3), v);
    fe_t r_init = fe_mul(fe_mul(u, v3), fe_pow22523(fe_mul(u, v7)));
    fe_t check = fe_mul(v, fe_sq(r_init));
    fe_t u_neg = fe_neg(u);
    fe_t u_neg_i = fe_mul(u_neg, SQRT_M1);

    ulong ok1 = fe_ct_eq(check, u);
    ulong ok2 = fe_ct_eq(check, u_neg);
    ulong ok3 = fe_ct_eq(check, u_neg_i);

    fe_t r_prime = fe_mul(SQRT_M1, r_init);
    fe_t r = fe_ct_select(r_prime, r_init, ok2 | ok3);
    *out_r = fe_abs(r);
    return ok1 | ok2;
}

inline ed_t ed_identity() {
    ed_t id = {{{0,0,0,0,0}}, {{1,0,0,0,0}}, {{1,0,0,0,0}}, {{0,0,0,0,0}}};
    return id;
}

inline ed_t ed_ct_select(ed_t a, ed_t b, ulong choice_a) {
    ed_t r;
    r.X = fe_ct_select(a.X, b.X, choice_a);
    r.Y = fe_ct_select(a.Y, b.Y, choice_a);
    r.Z = fe_ct_select(a.Z, b.Z, choice_a);
    r.T = fe_ct_select(a.T, b.T, choice_a);
    return r;
}

ed_t ed_add(ed_t p, ed_t q) {
    fe_t D2 = {{1859910466990425UL, 932731440258426UL, 1072319116312658UL, 1815898335770999UL, 633789495995903UL}};
    fe_t A = fe_mul(fe_sub(p.Y, p.X), fe_sub(q.Y, q.X));
    fe_t B = fe_mul(fe_add(p.Y, p.X), fe_add(q.Y, q.X));
    fe_t C = fe_mul(fe_mul(p.T, D2), q.T);
    fe_t D = fe_mul(p.Z, q.Z);
    fe_t D_2 = fe_add(D, D);
    fe_t E = fe_sub(B, A);
    fe_t F = fe_sub(D_2, C);
    fe_t G = fe_add(D_2, C);
    fe_t H = fe_add(B, A);
    ed_t res;
    res.X = fe_mul(E, F);
    res.Y = fe_mul(G, H);
    res.Z = fe_mul(F, G);
    res.T = fe_mul(E, H);
    return res;
}

ed_t ed_double(ed_t p) {
    fe_t A = fe_sq(p.X);
    fe_t B = fe_sq(p.Y);
    fe_t C = fe_sq(p.Z);
    fe_t C2 = fe_add(C, C);
    fe_t D = fe_neg(A);
    fe_t E = fe_sub(fe_sub(fe_sq(fe_add(p.X, p.Y)), A), B);
    fe_t G = fe_add(D, B);
    fe_t F = fe_sub(G, C2);
    fe_t H = fe_sub(D, B);
    ed_t res;
    res.X = fe_mul(E, F);
    res.Y = fe_mul(G, H);
    res.Z = fe_mul(F, G);
    res.T = fe_mul(E, H);
    return res;
}

ed_t ed_mul_ct(ed_t p, const uchar scalar[32]) {
    ed_t table[16];
    table[0] = ed_identity();
    table[1] = p;
    for (int j = 2; j < 16; ++j) {
        table[j] = (j % 2 == 0) ? ed_double(table[j / 2]) : ed_add(table[j - 1], p);
    }
    ed_t acc = ed_identity();
    for (int bi = 31; bi >= 0; --bi) {
        uchar byte = scalar[bi];
        uint hi = (byte >> 4) & 0x0fu;
        if (bi != 31) {
            acc = ed_double(ed_double(ed_double(ed_double(acc))));
        }
        ed_t win_hi = table[0];
        for (uint j = 1u; j < 16u; ++j) {
            ulong eq = (ulong)(1u ^ (((uint)(0u - (j ^ hi)) >> 31) & 1u));
            win_hi = ed_ct_select(table[j], win_hi, eq);
        }
        acc = ed_add(acc, win_hi);

        uint lo = byte & 0x0fu;
        acc = ed_double(ed_double(ed_double(ed_double(acc))));
        ed_t win_lo = table[0];
        for (uint j = 1u; j < 16u; ++j) {
            ulong eq = (ulong)(1u ^ (((uint)(0u - (j ^ lo)) >> 31) & 1u));
            win_lo = ed_ct_select(table[j], win_lo, eq);
        }
        acc = ed_add(acc, win_lo);
    }
    return acc;
}

__kernel void ristretto_batch_scalarmul_kernel(
    __global const uchar* in_points,
    __global uchar* out_points,
    __global uint* out_status,
    __global const uchar* scalar_bytes,
    __global const uchar* blind_add_bytes,
    __global const uchar* blind_sub_bytes,
    const uint do_blind,
    const uint count
) {
    uint gid = (uint)get_global_id(0);
    if (gid >= count) return;

    fe_t ONE = {{1,0,0,0,0}};
    fe_t ZERO = {{0,0,0,0,0}};
    fe_t D = {{929955233495203UL, 466365720129213UL, 1662059464998953UL, 2033849074728123UL, 1442794654840575UL}};
    fe_t SQRT_M1 = {{1718705420411056UL, 234908883556509UL, 2233514472574048UL, 2117202627021982UL, 765476049583133UL}};
    fe_t INVSQRT_AMD = {{278908739862762UL, 821645201101625UL, 8113234426968UL, 1777959178193151UL, 2118520810568447UL}};

    uchar in_b[32];
    uint nz_in = 0u;
    for (int i = 0; i < 32; ++i) {
        in_b[i] = in_points[gid * 32u + (uint)i];
        nz_in |= (uint)in_b[i];
    }
    if (nz_in == 0u) {
        out_status[gid] = 1u;
        return;
    }

    // Decode Ristretto255 input
    fe_t s = fe_from_bytes(in_b);
    uchar s_canon[32];
    fe_to_bytes(s, s_canon);
    uint bad_canon = 0u;
    for (int i = 0; i < 32; ++i) bad_canon |= (uint)(s_canon[i] ^ in_b[i]);
    if (bad_canon != 0u || fe_is_neg(s) != 0UL) {
        out_status[gid] = 1u;
        return;
    }

    fe_t ss = fe_sq(s);
    fe_t u1 = fe_sub(ONE, ss);
    fe_t u2 = fe_add(ONE, ss);
    fe_t u2_sqr = fe_sq(u2);
    fe_t v = fe_sub(fe_neg(fe_mul(D, fe_sq(u1))), u2_sqr);
    fe_t invsqrt;
    ulong was_sq = fe_sqrt_ratio_m1(ONE, fe_mul(v, u2_sqr), &invsqrt);
    fe_t den_x = fe_mul(invsqrt, u2);
    fe_t den_y = fe_mul(fe_mul(invsqrt, den_x), v);
    fe_t px = fe_abs(fe_mul(fe_add(s, s), den_x));
    fe_t py = fe_mul(u1, den_y);
    fe_t pt = fe_mul(px, py);

    if (was_sq == 0UL || fe_is_neg(pt) != 0UL || fe_ct_eq(py, ZERO) != 0UL) {
        out_status[gid] = 1u;
        return;
    }

    ed_t P = {px, py, ONE, pt};

    if (do_blind != 0u) {
        uchar ba_b[32];
        for (int i = 0; i < 32; ++i) ba_b[i] = blind_add_bytes[i];
        fe_t bs = fe_from_bytes(ba_b);
        fe_t bss = fe_sq(bs);
        fe_t bu1 = fe_sub(ONE, bss);
        fe_t bu2 = fe_add(ONE, bss);
        fe_t bu2_sqr = fe_sq(bu2);
        fe_t bv = fe_sub(fe_neg(fe_mul(D, fe_sq(bu1))), bu2_sqr);
        fe_t binvsqrt;
        fe_sqrt_ratio_m1(ONE, fe_mul(bv, bu2_sqr), &binvsqrt);
        fe_t bdx = fe_mul(binvsqrt, bu2);
        fe_t bdy = fe_mul(fe_mul(binvsqrt, bdx), bv);
        fe_t bpx = fe_abs(fe_mul(fe_add(bs, bs), bdx));
        fe_t bpy = fe_mul(bu1, bdy);
        ed_t BA = {bpx, bpy, ONE, fe_mul(bpx, bpy)};
        P = ed_add(P, BA);
    }

    uchar sc[32];
    for (int i = 0; i < 32; ++i) sc[i] = scalar_bytes[i];
    ed_t Q = ed_mul_ct(P, sc);

    if (do_blind != 0u) {
        uchar bs_b[32];
        for (int i = 0; i < 32; ++i) bs_b[i] = blind_sub_bytes[i];
        fe_t bs = fe_from_bytes(bs_b);
        fe_t bss = fe_sq(bs);
        fe_t bu1 = fe_sub(ONE, bss);
        fe_t bu2 = fe_add(ONE, bss);
        fe_t bu2_sqr = fe_sq(bu2);
        fe_t bv = fe_sub(fe_neg(fe_mul(D, fe_sq(bu1))), bu2_sqr);
        fe_t binvsqrt;
        fe_sqrt_ratio_m1(ONE, fe_mul(bv, bu2_sqr), &binvsqrt);
        fe_t bdx = fe_mul(binvsqrt, bu2);
        fe_t bdy = fe_mul(fe_mul(binvsqrt, bdx), bv);
        fe_t bpx = fe_abs(fe_mul(fe_add(bs, bs), bdx));
        fe_t bpy = fe_mul(bu1, bdy);
        ed_t BS = {bpx, bpy, ONE, fe_mul(bpx, bpy)};
        Q = ed_add(Q, BS);
    }

    // Encode Q back to canonical Ristretto255
    fe_t eu1 = fe_mul(fe_add(Q.Z, Q.Y), fe_sub(Q.Z, Q.Y));
    fe_t eu2 = fe_mul(Q.X, Q.Y);
    fe_t einv;
    fe_sqrt_ratio_m1(ONE, fe_mul(eu1, fe_sq(eu2)), &einv);
    fe_t eden1 = fe_mul(einv, eu1);
    fe_t eden2 = fe_mul(einv, eu2);
    fe_t ezinv = fe_mul(fe_mul(eden1, eden2), Q.T);

    fe_t ix = fe_mul(Q.X, SQRT_M1);
    fe_t iy = fe_mul(Q.Y, SQRT_M1);
    fe_t ench = fe_mul(eden1, INVSQRT_AMD);
    ulong rot = fe_is_neg(fe_mul(Q.T, ezinv));

    fe_t ex = fe_ct_select(iy, Q.X, rot);
    fe_t ey = fe_ct_select(ix, Q.Y, rot);
    fe_t ez_final = fe_ct_select(ench, eden2, rot);
    ulong flip_y = fe_is_neg(fe_mul(ex, ezinv));
    ey = fe_ct_select(fe_neg(ey), ey, flip_y);
    fe_t es = fe_abs(fe_mul(fe_sub(Q.Z, ey), ez_final));

    uchar out_b[32];
    fe_to_bytes(es, out_b);
    for (int i = 0; i < 32; ++i) out_points[gid * 32u + (uint)i] = out_b[i];
    out_status[gid] = 0u;
}
"#;

#[cfg(windows)]
mod cl_runtime {
    use super::*;

    #[link(name = "kernel32")]
    extern "system" {
        fn LoadLibraryA(lpLibFileName: *const u8) -> *mut c_void;
        fn GetProcAddress(hModule: *mut c_void, lpProcName: *const u8) -> *const c_void;
    }

    pub type ClGetPlatformIDs = unsafe extern "system" fn(u32, *mut *mut c_void, *mut u32) -> i32;
    pub type ClGetDeviceIDs =
        unsafe extern "system" fn(*mut c_void, u64, u32, *mut *mut c_void, *mut u32) -> i32;
    pub type ClGetDeviceInfo =
        unsafe extern "system" fn(*mut c_void, u32, usize, *mut c_void, *mut usize) -> i32;
    pub type ClCreateContext = unsafe extern "system" fn(
        *const isize,
        u32,
        *const *mut c_void,
        *const c_void,
        *mut c_void,
        *mut i32,
    ) -> *mut c_void;
    pub type ClCreateCommandQueue =
        unsafe extern "system" fn(*mut c_void, *mut c_void, u64, *mut i32) -> *mut c_void;
    pub type ClCreateProgramWithSource = unsafe extern "system" fn(
        *mut c_void,
        u32,
        *const *const c_char,
        *const usize,
        *mut i32,
    ) -> *mut c_void;
    pub type ClBuildProgram = unsafe extern "system" fn(
        *mut c_void,
        u32,
        *const *mut c_void,
        *const c_char,
        *const c_void,
        *mut c_void,
    ) -> i32;
    pub type ClGetProgramBuildInfo = unsafe extern "system" fn(
        *mut c_void,
        *mut c_void,
        u32,
        usize,
        *mut c_void,
        *mut usize,
    ) -> i32;
    pub type ClCreateKernel =
        unsafe extern "system" fn(*mut c_void, *const c_char, *mut i32) -> *mut c_void;
    pub type ClCreateBuffer =
        unsafe extern "system" fn(*mut c_void, u64, usize, *mut c_void, *mut i32) -> *mut c_void;
    pub type ClSetKernelArg =
        unsafe extern "system" fn(*mut c_void, u32, usize, *const c_void) -> i32;
    pub type ClEnqueueNDRangeKernel = unsafe extern "system" fn(
        *mut c_void,
        *mut c_void,
        u32,
        *const usize,
        *const usize,
        *const usize,
        u32,
        *const *mut c_void,
        *mut *mut c_void,
    ) -> i32;
    pub type ClEnqueueReadBuffer = unsafe extern "system" fn(
        *mut c_void,
        *mut c_void,
        u32,
        usize,
        usize,
        *mut c_void,
        u32,
        *const *mut c_void,
        *mut *mut c_void,
    ) -> i32;
    pub type ClEnqueueWriteBuffer = unsafe extern "system" fn(
        *mut c_void,
        *mut c_void,
        u32,
        usize,
        usize,
        *const c_void,
        u32,
        *const *mut c_void,
        *mut *mut c_void,
    ) -> i32;
    pub type ClFinish = unsafe extern "system" fn(*mut c_void) -> i32;
    pub type ClReleaseMemObject = unsafe extern "system" fn(*mut c_void) -> i32;

    pub struct ClApi {
        pub cl_get_platform_ids: ClGetPlatformIDs,
        pub cl_get_device_ids: ClGetDeviceIDs,
        pub cl_get_device_info: ClGetDeviceInfo,
        pub cl_create_context: ClCreateContext,
        pub cl_create_command_queue: ClCreateCommandQueue,
        pub cl_create_program_with_source: ClCreateProgramWithSource,
        pub cl_build_program: ClBuildProgram,
        pub cl_get_program_build_info: ClGetProgramBuildInfo,
        pub cl_create_kernel: ClCreateKernel,
        pub cl_create_buffer: ClCreateBuffer,
        pub cl_set_kernel_arg: ClSetKernelArg,
        pub cl_enqueue_nd_range_kernel: ClEnqueueNDRangeKernel,
        pub cl_enqueue_read_buffer: ClEnqueueReadBuffer,
        #[allow(dead_code)]
        pub cl_enqueue_write_buffer: ClEnqueueWriteBuffer,
        pub cl_finish: ClFinish,
        pub cl_release_mem_object: ClReleaseMemObject,
    }

    unsafe fn sym<T: Copy>(lib: *mut c_void, name: &[u8]) -> Option<T> {
        let p = GetProcAddress(lib, name.as_ptr());
        if p.is_null() {
            None
        } else {
            Some(core::mem::transmute_copy(&p))
        }
    }

    impl ClApi {
        pub fn load() -> Option<Self> {
            unsafe {
                let mut lib = LoadLibraryA(b"OpenCL.dll\0".as_ptr());
                if lib.is_null() {
                    lib = LoadLibraryA(b"C:\\Windows\\System32\\OpenCL.dll\0".as_ptr());
                    if lib.is_null() {
                        return None;
                    }
                }
                let api = Self {
                    cl_get_platform_ids: sym(lib, b"clGetPlatformIDs\0")?,
                    cl_get_device_ids: sym(lib, b"clGetDeviceIDs\0")?,
                    cl_get_device_info: sym(lib, b"clGetDeviceInfo\0")?,
                    cl_create_context: sym(lib, b"clCreateContext\0")?,
                    cl_create_command_queue: sym(lib, b"clCreateCommandQueue\0")?,
                    cl_create_program_with_source: sym(lib, b"clCreateProgramWithSource\0")?,
                    cl_build_program: sym(lib, b"clBuildProgram\0")?,
                    cl_get_program_build_info: sym(lib, b"clGetProgramBuildInfo\0")?,
                    cl_create_kernel: sym(lib, b"clCreateKernel\0")?,
                    cl_create_buffer: sym(lib, b"clCreateBuffer\0")?,
                    cl_set_kernel_arg: sym(lib, b"clSetKernelArg\0")?,
                    cl_enqueue_nd_range_kernel: sym(lib, b"clEnqueueNDRangeKernel\0")?,
                    cl_enqueue_read_buffer: sym(lib, b"clEnqueueReadBuffer\0")?,
                    cl_enqueue_write_buffer: sym(lib, b"clEnqueueWriteBuffer\0")?,
                    cl_finish: sym(lib, b"clFinish\0")?,
                    cl_release_mem_object: sym(lib, b"clReleaseMemObject\0")?,
                };
                Some(api)
            }
        }
    }
}

#[cfg(windows)]
struct OpenClEngine {
    api: cl_runtime::ClApi,
    context: *mut c_void,
    queue: *mut c_void,
    chacha_kernel: *mut c_void,
    poly_kernel: *mut c_void,
    zero_kernel: *mut c_void,
    ristretto_kernel: *mut c_void,
    device_name: String,
    lock: Mutex<()>,
}

#[cfg(windows)]
unsafe impl Send for OpenClEngine {}
#[cfg(windows)]
unsafe impl Sync for OpenClEngine {}

#[cfg(windows)]
impl OpenClEngine {
    fn init() -> Option<Self> {
        let api = cl_runtime::ClApi::load()?;
        unsafe {
            let mut num_platforms = 0u32;
            if (api.cl_get_platform_ids)(0, ptr::null_mut(), &mut num_platforms) != 0
                || num_platforms == 0
            {
                return None;
            }
            let mut platforms = vec![ptr::null_mut(); num_platforms as usize];
            if (api.cl_get_platform_ids)(num_platforms, platforms.as_mut_ptr(), &mut num_platforms)
                != 0
            {
                return None;
            }

            let mut best_score = -1i32;
            let mut best_platform: *mut c_void = ptr::null_mut();
            let mut best_device: *mut c_void = ptr::null_mut();
            let mut best_name = String::new();

            for &plat in &platforms {
                let mut num_devs = 0u32;
                if (api.cl_get_device_ids)(plat, CL_DEVICE_TYPE_GPU, 0, ptr::null_mut(), &mut num_devs)
                    != 0
                    || num_devs == 0
                {
                    continue;
                }
                let mut devs = vec![ptr::null_mut(); num_devs as usize];
                if (api.cl_get_device_ids)(
                    plat,
                    CL_DEVICE_TYPE_GPU,
                    num_devs,
                    devs.as_mut_ptr(),
                    &mut num_devs,
                ) != 0
                {
                    continue;
                }

                for &dev in &devs {
                    let mut name_buf = [0u8; 256];
                    let mut name_len = 0usize;
                    (api.cl_get_device_info)(
                        dev,
                        CL_DEVICE_NAME,
                        name_buf.len(),
                        name_buf.as_mut_ptr() as *mut c_void,
                        &mut name_len,
                    );
                    let name = String::from_utf8_lossy(&name_buf[..name_len.min(256)])
                        .trim_end_matches('\0')
                        .to_string();

                    let mut vendor_buf = [0u8; 256];
                    let mut vendor_len = 0usize;
                    (api.cl_get_device_info)(
                        dev,
                        CL_DEVICE_VENDOR,
                        vendor_buf.len(),
                        vendor_buf.as_mut_ptr() as *mut c_void,
                        &mut vendor_len,
                    );
                    let vendor = String::from_utf8_lossy(&vendor_buf[..vendor_len.min(256)])
                        .to_ascii_uppercase();

                    let score = if vendor.contains("NVIDIA") || name.to_ascii_uppercase().contains("RTX") {
                        100
                    } else if vendor.contains("AMD") || vendor.contains("ADVANCED MICRO") {
                        50
                    } else {
                        10
                    };

                    if score > best_score {
                        best_score = score;
                        best_platform = plat;
                        best_device = dev;
                        best_name = name;
                    }
                }
            }

            if best_device.is_null() {
                return None;
            }

            let mut err = 0i32;
            let props: [isize; 3] = [0x1084 /* CL_CONTEXT_PLATFORM */, best_platform as isize, 0];
            let context =
                (api.cl_create_context)(props.as_ptr(), 1, &best_device, ptr::null(), ptr::null_mut(), &mut err);
            if context.is_null() || err != 0 {
                eprintln!("[SpherePassGPU] clCreateContext failed: {}", err);
                return None;
            }

            let queue = (api.cl_create_command_queue)(context, best_device, 0, &mut err);
            if queue.is_null() || err != 0 {
                eprintln!("[SpherePassGPU] clCreateCommandQueue failed: {}", err);
                return None;
            }

            let src_ptr = OPENCL_KERNELS.as_ptr() as *const c_char;
            let src_len = OPENCL_KERNELS.len();
            let program =
                (api.cl_create_program_with_source)(context, 1, &src_ptr, &src_len, &mut err);
            if program.is_null() || err != 0 {
                eprintln!("[SpherePassGPU] clCreateProgramWithSource failed: {}", err);
                return None;
            }

            let build_rc = (api.cl_build_program)(
                program,
                1,
                &best_device,
                b"-cl-std=CL1.2\0".as_ptr() as *const c_char,
                ptr::null(),
                ptr::null_mut(),
            );
            if build_rc != 0 {
                let mut log_len = 0usize;
                let mut log_buf = vec![0u8; 8192];
                (api.cl_get_program_build_info)(
                    program,
                    best_device,
                    CL_PROGRAM_BUILD_LOG,
                    log_buf.len(),
                    log_buf.as_mut_ptr() as *mut c_void,
                    &mut log_len,
                );
                eprintln!(
                    "[SpherePassGPU] OpenCL build failed ({}): {}",
                    build_rc,
                    String::from_utf8_lossy(&log_buf[..log_len.min(log_buf.len())])
                );
                return None;
            }

            let chacha_kernel = (api.cl_create_kernel)(
                program,
                b"chacha20_chunks_kernel\0".as_ptr() as *const c_char,
                &mut err,
            );
            let poly_kernel = (api.cl_create_kernel)(
                program,
                b"poly1305_chunks_kernel\0".as_ptr() as *const c_char,
                &mut err,
            );
            let zero_kernel = (api.cl_create_kernel)(
                program,
                b"zeroize_u32_kernel\0".as_ptr() as *const c_char,
                &mut err,
            );
            let ristretto_kernel = (api.cl_create_kernel)(
                program,
                b"ristretto_batch_scalarmul_kernel\0".as_ptr() as *const c_char,
                &mut err,
            );

            if chacha_kernel.is_null()
                || poly_kernel.is_null()
                || zero_kernel.is_null()
                || ristretto_kernel.is_null()
            {
                return None;
            }

            Some(Self {
                api,
                context,
                queue,
                chacha_kernel,
                poly_kernel,
                zero_kernel,
                ristretto_kernel,
                device_name: best_name,
                lock: Mutex::new(()),
            })
        }
    }

    unsafe fn zeroize_and_release(&self, mem: *mut c_void, u32_count: usize) {
        if mem.is_null() {
            return;
        }
        if u32_count > 0 {
            let cnt = u32_count as u32;
            (self.api.cl_set_kernel_arg)(
                self.zero_kernel,
                0,
                core::mem::size_of::<*mut c_void>(),
                &mem as *const _ as *const c_void,
            );
            (self.api.cl_set_kernel_arg)(
                self.zero_kernel,
                1,
                core::mem::size_of::<u32>(),
                &cnt as *const _ as *const c_void,
            );
            let gws = ((u32_count + 255) / 256) * 256;
            (self.api.cl_enqueue_nd_range_kernel)(
                self.queue,
                self.zero_kernel,
                1,
                ptr::null(),
                &gws,
                ptr::null(),
                0,
                ptr::null(),
                ptr::null_mut(),
            );
            (self.api.cl_finish)(self.queue);
        }
        (self.api.cl_release_mem_object)(mem);
    }
}

#[cfg(windows)]
fn get_gpu() -> Option<&'static OpenClEngine> {
    static ENGINE: OnceLock<Option<OpenClEngine>> = OnceLock::new();
    ENGINE
        .get_or_init(|| {
            // NVIDIA/AMD OpenCL JIT compilers can exceed 1 MB default Windows stack during kernel build.
            thread::Builder::new()
                .stack_size(16 * 1024 * 1024)
                .spawn(OpenClEngine::init)
                .ok()
                .and_then(|h| h.join().ok())
                .flatten()
        })
        .as_ref()
}

#[cfg(not(windows))]
fn get_gpu() -> Option<&'static ()> {
    None
}

/// Returns `true` if a hardware OpenCL GPU accelerator is available at runtime.
pub fn gpu_is_available() -> bool {
    get_gpu().is_some()
}

/// Returns the active GPU device name, or `"CPU-Fallback"` if no GPU is available.
pub fn gpu_device_name() -> String {
    #[cfg(windows)]
    if let Some(eng) = get_gpu() {
        return eng.device_name.clone();
    }
    "CPU-Fallback".to_string()
}

/// Batch Ristretto255 Three-Pass Respond (`C2 = E * C1`) using GPU when available,
/// with automatic multi-threaded CPU fallback.
pub fn gpu_v2_batch_respond(
    receiver: &KeyPairV2,
    c1_batch: &[[u8; 32]],
) -> Result<Vec<[u8; 32]>, &'static str> {
    if c1_batch.is_empty() {
        return Ok(Vec::new());
    }
    #[cfg(windows)]
    if let Some(eng) = get_gpu() {
        if c1_batch.len() >= 16 {
            return gpu_ristretto_batch(eng, c1_batch, &receiver.enc_scalar.bytes, None);
        }
    }

    cpu_ristretto_batch_respond(receiver, c1_batch)
}

/// Batch Ristretto255 Three-Pass Finish (`K_i = HKDF(D * (C3 + E*R) - R)`) using GPU when available,
/// with automatic multi-threaded CPU fallback.
pub fn gpu_v2_batch_finish(
    receiver: &KeyPairV2,
    c3_batch: &[[u8; 32]],
) -> Result<Vec<[u8; 32]>, &'static str> {
    if c3_batch.is_empty() {
        return Ok(Vec::new());
    }
    #[cfg(windows)]
    if let Some(eng) = get_gpu() {
        if c3_batch.len() >= 16 {
            let mut blind_add = receiver.blind_add.encode();
            let mut blind_sub = receiver.blind_sub.encode();
            let points = gpu_ristretto_batch(
                eng,
                c3_batch,
                &receiver.dec_scalar.bytes,
                Some((&blind_add, &blind_sub)),
            );
            zeroize_bytes(&mut blind_add);
            zeroize_bytes(&mut blind_sub);
            let pts = points?;
            let mut keys = Vec::with_capacity(pts.len());
            for mut pt in pts {
                let mut k = [0u8; 32];
                hkdf_sha256(
                    b"spherepass-v2-session-salt",
                    &pt,
                    b"spherepass-v2-session-key",
                    &mut k,
                );
                zeroize_bytes(&mut pt);
                keys.push(k);
            }
            return Ok(keys);
        }
    }

    cpu_ristretto_batch_finish(receiver, c3_batch)
}

#[cfg(windows)]
fn gpu_ristretto_batch(
    eng: &OpenClEngine,
    in_pts: &[[u8; 32]],
    scalar: &[u8; 32],
    blinding: Option<(&[u8; 32], &[u8; 32])>,
) -> Result<Vec<[u8; 32]>, &'static str> {
    let count = in_pts.len();
    let in_flat: Vec<u8> = in_pts.iter().flat_map(|p| p.iter().copied()).collect();
    let mut out_flat = vec![0u8; count * 32];
    let mut status = vec![0u32; count];

    let (do_blind, ba, bs) = match blinding {
        Some((a, s)) => (1u32, *a, *s),
        None => (0u32, [0u8; 32], [0u8; 32]),
    };

    let _guard = eng.lock.lock().map_err(|_| "GPU lock poisoned")?;
    unsafe {
        let mut e = 0i32;
        let d_in = (eng.api.cl_create_buffer)(
            eng.context,
            CL_MEM_READ_ONLY | CL_MEM_COPY_HOST_PTR,
            in_flat.len(),
            in_flat.as_ptr() as *mut c_void,
            &mut e,
        );
        let d_out = (eng.api.cl_create_buffer)(
            eng.context,
            CL_MEM_WRITE_ONLY,
            out_flat.len(),
            ptr::null_mut(),
            &mut e,
        );
        let d_stat = (eng.api.cl_create_buffer)(
            eng.context,
            CL_MEM_WRITE_ONLY,
            count * 4,
            ptr::null_mut(),
            &mut e,
        );
        let d_sc = (eng.api.cl_create_buffer)(
            eng.context,
            CL_MEM_READ_ONLY | CL_MEM_COPY_HOST_PTR,
            32,
            scalar.as_ptr() as *mut c_void,
            &mut e,
        );
        let d_ba = (eng.api.cl_create_buffer)(
            eng.context,
            CL_MEM_READ_ONLY | CL_MEM_COPY_HOST_PTR,
            32,
            ba.as_ptr() as *mut c_void,
            &mut e,
        );
        let d_bs = (eng.api.cl_create_buffer)(
            eng.context,
            CL_MEM_READ_ONLY | CL_MEM_COPY_HOST_PTR,
            32,
            bs.as_ptr() as *mut c_void,
            &mut e,
        );

        let ptr_sz = core::mem::size_of::<*mut c_void>();
        let cnt_u32 = count as u32;
        (eng.api.cl_set_kernel_arg)(eng.ristretto_kernel, 0, ptr_sz, &d_in as *const _ as *const c_void);
        (eng.api.cl_set_kernel_arg)(eng.ristretto_kernel, 1, ptr_sz, &d_out as *const _ as *const c_void);
        (eng.api.cl_set_kernel_arg)(eng.ristretto_kernel, 2, ptr_sz, &d_stat as *const _ as *const c_void);
        (eng.api.cl_set_kernel_arg)(eng.ristretto_kernel, 3, ptr_sz, &d_sc as *const _ as *const c_void);
        (eng.api.cl_set_kernel_arg)(eng.ristretto_kernel, 4, ptr_sz, &d_ba as *const _ as *const c_void);
        (eng.api.cl_set_kernel_arg)(eng.ristretto_kernel, 5, ptr_sz, &d_bs as *const _ as *const c_void);
        (eng.api.cl_set_kernel_arg)(eng.ristretto_kernel, 6, 4, &do_blind as *const _ as *const c_void);
        (eng.api.cl_set_kernel_arg)(eng.ristretto_kernel, 7, 4, &cnt_u32 as *const _ as *const c_void);

        let gws = ((count + 63) / 64) * 64;
        let krc = (eng.api.cl_enqueue_nd_range_kernel)(
            eng.queue,
            eng.ristretto_kernel,
            1,
            ptr::null(),
            &gws,
            ptr::null(),
            0,
            ptr::null(),
            ptr::null_mut(),
        );
        (eng.api.cl_enqueue_read_buffer)(
            eng.queue,
            d_out,
            CL_TRUE,
            0,
            out_flat.len(),
            out_flat.as_mut_ptr() as *mut c_void,
            0,
            ptr::null(),
            ptr::null_mut(),
        );
        (eng.api.cl_enqueue_read_buffer)(
            eng.queue,
            d_stat,
            CL_TRUE,
            0,
            status.len() * 4,
            status.as_mut_ptr() as *mut c_void,
            0,
            ptr::null(),
            ptr::null_mut(),
        );

        eng.zeroize_and_release(d_sc, 8);
        eng.zeroize_and_release(d_ba, 8);
        eng.zeroize_and_release(d_bs, 8);
        (eng.api.cl_release_mem_object)(d_in);
        (eng.api.cl_release_mem_object)(d_out);
        (eng.api.cl_release_mem_object)(d_stat);

        if krc != 0 || status.iter().any(|&s| s != 0) {
            return Err("GPU Ristretto255 batch encountered invalid point or kernel error");
        }
    }

    Ok(out_flat
        .chunks_exact(32)
        .map(|c| c.try_into().unwrap())
        .collect())
}

fn cpu_ristretto_batch_respond(
    receiver: &KeyPairV2,
    c1_batch: &[[u8; 32]],
) -> Result<Vec<[u8; 32]>, &'static str> {
    let threads = thread::available_parallelism().map(|n| n.get()).unwrap_or(4).min(c1_batch.len());
    if threads <= 1 || c1_batch.len() < 8 {
        return c1_batch
            .iter()
            .map(|c1| v2_three_pass_respond(receiver, c1))
            .collect();
    }
    let chunk = (c1_batch.len() + threads - 1) / threads;
    thread::scope(|s| {
        let handles: Vec<_> = c1_batch
            .chunks(chunk)
            .map(|slice| {
                s.spawn(move || {
                    slice
                        .iter()
                        .map(|c1| v2_three_pass_respond(receiver, c1))
                        .collect::<Result<Vec<_>, _>>()
                })
            })
            .collect();
        let mut out = Vec::with_capacity(c1_batch.len());
        for h in handles {
            out.extend(h.join().map_err(|_| "worker panic")??);
        }
        Ok(out)
    })
}

fn cpu_ristretto_batch_finish(
    receiver: &KeyPairV2,
    c3_batch: &[[u8; 32]],
) -> Result<Vec<[u8; 32]>, &'static str> {
    let threads = thread::available_parallelism().map(|n| n.get()).unwrap_or(4).min(c3_batch.len());
    if threads <= 1 || c3_batch.len() < 8 {
        return c3_batch
            .iter()
            .map(|c3| v2_three_pass_finish(receiver, c3))
            .collect();
    }
    let chunk = (c3_batch.len() + threads - 1) / threads;
    thread::scope(|s| {
        let handles: Vec<_> = c3_batch
            .chunks(chunk)
            .map(|slice| {
                s.spawn(move || {
                    slice
                        .iter()
                        .map(|c3| v2_three_pass_finish(receiver, c3))
                        .collect::<Result<Vec<_>, _>>()
                })
            })
            .collect();
        let mut out = Vec::with_capacity(c3_batch.len());
        for h in handles {
            out.extend(h.join().map_err(|_| "worker panic")??);
        }
        Ok(out)
    })
}

/// Chunked ChaCha20-Poly1305 encryption for large payloads (>= 1 GB streaming in slices).
/// Uses GPU OpenCL when available, automatically falling back to multi-threaded AVX2 CPU.
/// Each chunk uses `nonce_i = derive_chunk_nonce(base_nonce, i)`.
pub fn gpu_aead_encrypt_chunks(
    key: &[u8; 32],
    base_nonce: &[u8; 12],
    chunk_size: usize,
    pt: &[u8],
) -> Result<(Vec<u8>, Vec<[u8; 16]>), &'static str> {
    if chunk_size == 0 || chunk_size % 64 != 0 {
        return Err("chunk_size must be a non-zero multiple of 64 bytes");
    }
    if pt.is_empty() {
        return Ok((Vec::new(), Vec::new()));
    }

    #[cfg(windows)]
    if let Some(eng) = get_gpu() {
        if pt.len() <= u32::MAX as usize && pt.len() >= 64 * 1024 {
            return gpu_aead_encrypt_opencl(eng, key, base_nonce, chunk_size, pt);
        }
    }

    cpu_aead_encrypt_chunks(key, base_nonce, chunk_size, pt)
}

/// Chunked ChaCha20-Poly1305 decryption with constant-time tag verification for every chunk.
pub fn gpu_aead_decrypt_chunks(
    key: &[u8; 32],
    base_nonce: &[u8; 12],
    chunk_size: usize,
    ct: &[u8],
    tags: &[[u8; 16]],
) -> Result<Vec<u8>, &'static str> {
    if chunk_size == 0 || chunk_size % 64 != 0 {
        return Err("chunk_size must be a non-zero multiple of 64 bytes");
    }
    if ct.is_empty() {
        return if tags.is_empty() {
            Ok(Vec::new())
        } else {
            Err("unexpected tags for empty ciphertext")
        };
    }
    let expected_chunks = (ct.len() + chunk_size - 1) / chunk_size;
    if tags.len() != expected_chunks {
        return Err("tag count mismatch");
    }

    #[cfg(windows)]
    if let Some(eng) = get_gpu() {
        if ct.len() <= u32::MAX as usize && ct.len() >= 64 * 1024 {
            return gpu_aead_decrypt_opencl(eng, key, base_nonce, chunk_size, ct, tags);
        }
    }

    cpu_aead_decrypt_chunks(key, base_nonce, chunk_size, ct, tags)
}

#[cfg(windows)]
fn to_u32_words_key(key: &[u8; 32]) -> [u32; 8] {
    let mut w = [0u32; 8];
    for i in 0..8 {
        w[i] = u32::from_le_bytes(key[i * 4..(i + 1) * 4].try_into().unwrap());
    }
    w
}

#[cfg(windows)]
fn to_u32_words_nonce(nonce: &[u8; 12]) -> [u32; 3] {
    [
        u32::from_le_bytes(nonce[0..4].try_into().unwrap()),
        u32::from_le_bytes(nonce[4..8].try_into().unwrap()),
        u32::from_le_bytes(nonce[8..12].try_into().unwrap()),
    ]
}

#[cfg(windows)]
fn gpu_aead_encrypt_opencl(
    eng: &OpenClEngine,
    key: &[u8; 32],
    base_nonce: &[u8; 12],
    chunk_size: usize,
    pt: &[u8],
) -> Result<(Vec<u8>, Vec<[u8; 16]>), &'static str> {
    let total_len = pt.len() as u32;
    let num_chunks = (pt.len() + chunk_size - 1) / chunk_size;
    let blocks_per_chunk = chunk_size / 64;
    let total_blocks = num_chunks * blocks_per_chunk;

    let mut key_words = to_u32_words_key(key);
    let nonce_words = to_u32_words_nonce(base_nonce);
    let mut ct = vec![0u8; pt.len()];
    let mut tags_flat = vec![0u8; num_chunks * 16];

    let _guard = eng.lock.lock().map_err(|_| "GPU lock poisoned")?;
    unsafe {
        let mut e = 0i32;
        let d_key = (eng.api.cl_create_buffer)(
            eng.context,
            CL_MEM_READ_ONLY | CL_MEM_COPY_HOST_PTR,
            32,
            key_words.as_ptr() as *mut c_void,
            &mut e,
        );
        let d_nonce = (eng.api.cl_create_buffer)(
            eng.context,
            CL_MEM_READ_ONLY | CL_MEM_COPY_HOST_PTR,
            12,
            nonce_words.as_ptr() as *mut c_void,
            &mut e,
        );
        let d_in = (eng.api.cl_create_buffer)(
            eng.context,
            CL_MEM_READ_ONLY | CL_MEM_COPY_HOST_PTR,
            pt.len(),
            pt.as_ptr() as *mut c_void,
            &mut e,
        );
        let d_out = (eng.api.cl_create_buffer)(
            eng.context,
            CL_MEM_READ_WRITE,
            pt.len(),
            ptr::null_mut(),
            &mut e,
        );
        let d_tags = (eng.api.cl_create_buffer)(
            eng.context,
            CL_MEM_WRITE_ONLY,
            tags_flat.len(),
            ptr::null_mut(),
            &mut e,
        );

        let ptr_sz = core::mem::size_of::<*mut c_void>();
        let cs_u32 = chunk_size as u32;
        let bpc_u32 = blocks_per_chunk as u32;
        let tb_u32 = total_blocks as u32;
        let nc_u32 = num_chunks as u32;

        // 1. ChaCha20 encryption across all blocks
        (eng.api.cl_set_kernel_arg)(eng.chacha_kernel, 0, ptr_sz, &d_key as *const _ as *const c_void);
        (eng.api.cl_set_kernel_arg)(eng.chacha_kernel, 1, ptr_sz, &d_nonce as *const _ as *const c_void);
        (eng.api.cl_set_kernel_arg)(eng.chacha_kernel, 2, ptr_sz, &d_in as *const _ as *const c_void);
        (eng.api.cl_set_kernel_arg)(eng.chacha_kernel, 3, ptr_sz, &d_out as *const _ as *const c_void);
        (eng.api.cl_set_kernel_arg)(eng.chacha_kernel, 4, 4, &total_len as *const _ as *const c_void);
        (eng.api.cl_set_kernel_arg)(eng.chacha_kernel, 5, 4, &cs_u32 as *const _ as *const c_void);
        (eng.api.cl_set_kernel_arg)(eng.chacha_kernel, 6, 4, &bpc_u32 as *const _ as *const c_void);
        (eng.api.cl_set_kernel_arg)(eng.chacha_kernel, 7, 4, &tb_u32 as *const _ as *const c_void);

        let gws_cc = ((total_blocks + 255) / 256) * 256;
        (eng.api.cl_enqueue_nd_range_kernel)(
            eng.queue,
            eng.chacha_kernel,
            1,
            ptr::null(),
            &gws_cc,
            ptr::null(),
            0,
            ptr::null(),
            ptr::null_mut(),
        );

        // 2. Poly1305 per-chunk tags over d_out
        (eng.api.cl_set_kernel_arg)(eng.poly_kernel, 0, ptr_sz, &d_key as *const _ as *const c_void);
        (eng.api.cl_set_kernel_arg)(eng.poly_kernel, 1, ptr_sz, &d_nonce as *const _ as *const c_void);
        (eng.api.cl_set_kernel_arg)(eng.poly_kernel, 2, ptr_sz, &d_out as *const _ as *const c_void);
        (eng.api.cl_set_kernel_arg)(eng.poly_kernel, 3, ptr_sz, &d_tags as *const _ as *const c_void);
        (eng.api.cl_set_kernel_arg)(eng.poly_kernel, 4, 4, &total_len as *const _ as *const c_void);
        (eng.api.cl_set_kernel_arg)(eng.poly_kernel, 5, 4, &cs_u32 as *const _ as *const c_void);
        (eng.api.cl_set_kernel_arg)(eng.poly_kernel, 6, 4, &nc_u32 as *const _ as *const c_void);

        let gws_poly = ((num_chunks + 63) / 64) * 64;
        (eng.api.cl_enqueue_nd_range_kernel)(
            eng.queue,
            eng.poly_kernel,
            1,
            ptr::null(),
            &gws_poly,
            ptr::null(),
            0,
            ptr::null(),
            ptr::null_mut(),
        );

        (eng.api.cl_enqueue_read_buffer)(
            eng.queue,
            d_out,
            CL_TRUE,
            0,
            ct.len(),
            ct.as_mut_ptr() as *mut c_void,
            0,
            ptr::null(),
            ptr::null_mut(),
        );
        (eng.api.cl_enqueue_read_buffer)(
            eng.queue,
            d_tags,
            CL_TRUE,
            0,
            tags_flat.len(),
            tags_flat.as_mut_ptr() as *mut c_void,
            0,
            ptr::null(),
            ptr::null_mut(),
        );

        eng.zeroize_and_release(d_key, 8);
        (eng.api.cl_release_mem_object)(d_nonce);
        (eng.api.cl_release_mem_object)(d_in);
        (eng.api.cl_release_mem_object)(d_out);
        (eng.api.cl_release_mem_object)(d_tags);
    }

    for w in key_words.iter_mut() {
        *w = 0;
    }
    let tags = tags_flat
        .chunks_exact(16)
        .map(|t| t.try_into().unwrap())
        .collect();
    Ok((ct, tags))
}

#[cfg(windows)]
fn gpu_aead_decrypt_opencl(
    eng: &OpenClEngine,
    key: &[u8; 32],
    base_nonce: &[u8; 12],
    chunk_size: usize,
    ct: &[u8],
    tags: &[[u8; 16]],
) -> Result<Vec<u8>, &'static str> {
    let total_len = ct.len() as u32;
    let num_chunks = tags.len();
    let blocks_per_chunk = chunk_size / 64;
    let total_blocks = num_chunks * blocks_per_chunk;

    let mut key_words = to_u32_words_key(key);
    let nonce_words = to_u32_words_nonce(base_nonce);
    let mut pt = vec![0u8; ct.len()];
    let mut computed_tags_flat = vec![0u8; num_chunks * 16];

    let _guard = eng.lock.lock().map_err(|_| "GPU lock poisoned")?;
    unsafe {
        let mut e = 0i32;
        let d_key = (eng.api.cl_create_buffer)(
            eng.context,
            CL_MEM_READ_ONLY | CL_MEM_COPY_HOST_PTR,
            32,
            key_words.as_ptr() as *mut c_void,
            &mut e,
        );
        let d_nonce = (eng.api.cl_create_buffer)(
            eng.context,
            CL_MEM_READ_ONLY | CL_MEM_COPY_HOST_PTR,
            12,
            nonce_words.as_ptr() as *mut c_void,
            &mut e,
        );
        let d_in = (eng.api.cl_create_buffer)(
            eng.context,
            CL_MEM_READ_ONLY | CL_MEM_COPY_HOST_PTR,
            ct.len(),
            ct.as_ptr() as *mut c_void,
            &mut e,
        );
        let d_out = (eng.api.cl_create_buffer)(
            eng.context,
            CL_MEM_WRITE_ONLY,
            pt.len(),
            ptr::null_mut(),
            &mut e,
        );
        let d_tags = (eng.api.cl_create_buffer)(
            eng.context,
            CL_MEM_WRITE_ONLY,
            computed_tags_flat.len(),
            ptr::null_mut(),
            &mut e,
        );

        let ptr_sz = core::mem::size_of::<*mut c_void>();
        let cs_u32 = chunk_size as u32;
        let bpc_u32 = blocks_per_chunk as u32;
        let tb_u32 = total_blocks as u32;
        let nc_u32 = num_chunks as u32;

        // 1. Compute expected Poly1305 tags over d_in
        (eng.api.cl_set_kernel_arg)(eng.poly_kernel, 0, ptr_sz, &d_key as *const _ as *const c_void);
        (eng.api.cl_set_kernel_arg)(eng.poly_kernel, 1, ptr_sz, &d_nonce as *const _ as *const c_void);
        (eng.api.cl_set_kernel_arg)(eng.poly_kernel, 2, ptr_sz, &d_in as *const _ as *const c_void);
        (eng.api.cl_set_kernel_arg)(eng.poly_kernel, 3, ptr_sz, &d_tags as *const _ as *const c_void);
        (eng.api.cl_set_kernel_arg)(eng.poly_kernel, 4, 4, &total_len as *const _ as *const c_void);
        (eng.api.cl_set_kernel_arg)(eng.poly_kernel, 5, 4, &cs_u32 as *const _ as *const c_void);
        (eng.api.cl_set_kernel_arg)(eng.poly_kernel, 6, 4, &nc_u32 as *const _ as *const c_void);

        let gws_poly = ((num_chunks + 63) / 64) * 64;
        (eng.api.cl_enqueue_nd_range_kernel)(
            eng.queue,
            eng.poly_kernel,
            1,
            ptr::null(),
            &gws_poly,
            ptr::null(),
            0,
            ptr::null(),
            ptr::null_mut(),
        );
        (eng.api.cl_enqueue_read_buffer)(
            eng.queue,
            d_tags,
            CL_TRUE,
            0,
            computed_tags_flat.len(),
            computed_tags_flat.as_mut_ptr() as *mut c_void,
            0,
            ptr::null(),
            ptr::null_mut(),
        );

        let mut tag_diff: u8 = 0;
        for (idx, expected) in computed_tags_flat.chunks_exact(16).enumerate() {
            for j in 0..16 {
                tag_diff |= expected[j] ^ tags[idx][j];
            }
        }
        if tag_diff != 0 {
            eng.zeroize_and_release(d_key, 8);
            (eng.api.cl_release_mem_object)(d_nonce);
            (eng.api.cl_release_mem_object)(d_in);
            (eng.api.cl_release_mem_object)(d_out);
            (eng.api.cl_release_mem_object)(d_tags);
            for w in key_words.iter_mut() {
                *w = 0;
            }
            return Err("GPU AEAD chunk authentication tag mismatch");
        }

        // 2. Decrypt only after all chunk tags verified
        (eng.api.cl_set_kernel_arg)(eng.chacha_kernel, 0, ptr_sz, &d_key as *const _ as *const c_void);
        (eng.api.cl_set_kernel_arg)(eng.chacha_kernel, 1, ptr_sz, &d_nonce as *const _ as *const c_void);
        (eng.api.cl_set_kernel_arg)(eng.chacha_kernel, 2, ptr_sz, &d_in as *const _ as *const c_void);
        (eng.api.cl_set_kernel_arg)(eng.chacha_kernel, 3, ptr_sz, &d_out as *const _ as *const c_void);
        (eng.api.cl_set_kernel_arg)(eng.chacha_kernel, 4, 4, &total_len as *const _ as *const c_void);
        (eng.api.cl_set_kernel_arg)(eng.chacha_kernel, 5, 4, &cs_u32 as *const _ as *const c_void);
        (eng.api.cl_set_kernel_arg)(eng.chacha_kernel, 6, 4, &bpc_u32 as *const _ as *const c_void);
        (eng.api.cl_set_kernel_arg)(eng.chacha_kernel, 7, 4, &tb_u32 as *const _ as *const c_void);

        let gws_cc = ((total_blocks + 255) / 256) * 256;
        (eng.api.cl_enqueue_nd_range_kernel)(
            eng.queue,
            eng.chacha_kernel,
            1,
            ptr::null(),
            &gws_cc,
            ptr::null(),
            0,
            ptr::null(),
            ptr::null_mut(),
        );
        (eng.api.cl_enqueue_read_buffer)(
            eng.queue,
            d_out,
            CL_TRUE,
            0,
            pt.len(),
            pt.as_mut_ptr() as *mut c_void,
            0,
            ptr::null(),
            ptr::null_mut(),
        );

        eng.zeroize_and_release(d_key, 8);
        (eng.api.cl_release_mem_object)(d_nonce);
        (eng.api.cl_release_mem_object)(d_in);
        (eng.api.cl_release_mem_object)(d_out);
        (eng.api.cl_release_mem_object)(d_tags);
    }

    for w in key_words.iter_mut() {
        *w = 0;
    }
    Ok(pt)
}

pub fn cpu_aead_encrypt_chunks(
    key: &[u8; 32],
    base_nonce: &[u8; 12],
    chunk_size: usize,
    pt: &[u8],
) -> Result<(Vec<u8>, Vec<[u8; 16]>), &'static str> {
    let num_chunks = (pt.len() + chunk_size - 1) / chunk_size;
    let mut ct = pt.to_vec();
    let mut tags = vec![[0u8; 16]; num_chunks];

    let threads = thread::available_parallelism().map(|n| n.get()).unwrap_or(4).min(num_chunks);
    if threads <= 1 || num_chunks < 4 {
        for (idx, (chunk_buf, tag_out)) in ct.chunks_mut(chunk_size).zip(tags.iter_mut()).enumerate() {
            let n = derive_chunk_nonce(base_nonce, idx as u64);
            *tag_out = aead_seal_in_place(key, &n, &[], chunk_buf);
        }
        return Ok((ct, tags));
    }

    let chunks_per_thread = (num_chunks + threads - 1) / threads;
    let bytes_per_thread = chunks_per_thread * chunk_size;
    thread::scope(|s| {
        let mut base_idx = 0usize;
        let mut handles = Vec::new();
        for (ct_slice, tag_slice) in ct.chunks_mut(bytes_per_thread).zip(tags.chunks_mut(chunks_per_thread)) {
            let start_chunk_idx = base_idx;
            base_idx += tag_slice.len();
            handles.push(s.spawn(move || {
                for (local_i, (c_buf, t_out)) in
                    ct_slice.chunks_mut(chunk_size).zip(tag_slice.iter_mut()).enumerate()
                {
                    let n = derive_chunk_nonce(base_nonce, (start_chunk_idx + local_i) as u64);
                    *t_out = aead_seal_in_place(key, &n, &[], c_buf);
                }
            }));
        }
        for h in handles {
            h.join().map_err(|_| "worker panic")?;
        }
        Ok::<(), &'static str>(())
    })?;

    Ok((ct, tags))
}

pub fn cpu_aead_decrypt_chunks(
    key: &[u8; 32],
    base_nonce: &[u8; 12],
    chunk_size: usize,
    ct: &[u8],
    tags: &[[u8; 16]],
) -> Result<Vec<u8>, &'static str> {
    let num_chunks = tags.len();
    let mut pt = ct.to_vec();

    let threads = thread::available_parallelism().map(|n| n.get()).unwrap_or(4).min(num_chunks);
    if threads <= 1 || num_chunks < 4 {
        for (idx, (chunk_buf, tag)) in pt.chunks_mut(chunk_size).zip(tags.iter()).enumerate() {
            let n = derive_chunk_nonce(base_nonce, idx as u64);
            aead_open_in_place(key, &n, &[], chunk_buf, tag)?;
        }
        return Ok(pt);
    }

    let chunks_per_thread = (num_chunks + threads - 1) / threads;
    let bytes_per_thread = chunks_per_thread * chunk_size;
    thread::scope(|s| {
        let mut base_idx = 0usize;
        let mut handles = Vec::new();
        for (pt_slice, tag_slice) in pt.chunks_mut(bytes_per_thread).zip(tags.chunks(chunks_per_thread)) {
            let start_chunk_idx = base_idx;
            base_idx += tag_slice.len();
            handles.push(s.spawn(move || {
                for (local_i, (c_buf, t_in)) in
                    pt_slice.chunks_mut(chunk_size).zip(tag_slice.iter()).enumerate()
                {
                    let n = derive_chunk_nonce(base_nonce, (start_chunk_idx + local_i) as u64);
                    aead_open_in_place(key, &n, &[], c_buf, t_in)?;
                }
                Ok::<(), &'static str>(())
            }));
        }
        for h in handles {
            h.join().map_err(|_| "worker panic")??;
        }
        Ok::<(), &'static str>(())
    })?;

    Ok(pt)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::protocol_v2::v2_three_pass_init;

    #[test]
    fn gpu_v2_batch_matches_cpu_bit_for_bit() {
        let client = KeyPairV2::generate_from_seed([0x12; 32]).unwrap();
        let server = KeyPairV2::generate_from_seed([0x34; 32]).unwrap();

        let n = 64usize;
        let mut c1_batch = Vec::with_capacity(n);
        let mut expected_keys = Vec::with_capacity(n);
        for _ in 0..n {
            let (c1, k) = v2_three_pass_init(&client).unwrap();
            c1_batch.push(c1);
            expected_keys.push(k);
        }

        let c2_gpu = gpu_v2_batch_respond(&server, &c1_batch).unwrap();
        let c2_cpu = cpu_ristretto_batch_respond(&server, &c1_batch).unwrap();
        assert_eq!(c2_gpu, c2_cpu, "GPU vs CPU respond mismatch");

        let c3_batch: Vec<[u8; 32]> = c2_gpu
            .iter()
            .map(|c2| crate::protocol_v2::v2_three_pass_peel(&client, c2).unwrap())
            .collect();

        let keys_gpu = gpu_v2_batch_finish(&server, &c3_batch).unwrap();
        assert_eq!(keys_gpu, expected_keys, "GPU finish did not recover exact keys");
    }

    #[test]
    fn gpu_chunk_aead_matches_cpu_bit_for_bit() {
        let key = [0x88u8; 32];
        let nonce = [0x22u8; 12];
        let chunk_size = 64 * 1024;
        // 16 chunks + partial trailing chunk (1 MiB + 777 bytes)
        let pt: Vec<u8> = (0..(16 * chunk_size + 777))
            .map(|i| ((i * 29 + 3) & 0xff) as u8)
            .collect();

        let (ct_gpu, tags_gpu) = gpu_aead_encrypt_chunks(&key, &nonce, chunk_size, &pt).unwrap();
        let (ct_cpu, tags_cpu) = cpu_aead_encrypt_chunks(&key, &nonce, chunk_size, &pt).unwrap();
        assert_eq!(ct_gpu, ct_cpu, "GPU vs CPU AEAD ciphertext mismatch");
        assert_eq!(tags_gpu, tags_cpu, "GPU vs CPU AEAD tags mismatch");

        let dec = gpu_aead_decrypt_chunks(&key, &nonce, chunk_size, &ct_gpu, &tags_gpu).unwrap();
        assert_eq!(dec, pt);

        // Tamper one tag -> must reject
        let mut bad_tags = tags_gpu.clone();
        bad_tags[5][0] ^= 0x01;
        assert!(gpu_aead_decrypt_chunks(&key, &nonce, chunk_size, &ct_gpu, &bad_tags).is_err());
    }
}
