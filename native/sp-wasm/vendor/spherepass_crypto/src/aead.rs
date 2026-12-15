//! ChaCha20-Poly1305 Authenticated Encryption with Associated Data (RFC 8439).

use crate::hash::ct_eq;
use crate::rng::zeroize_bytes;

#[inline]
fn quarter_round(state: &mut [u32; 16], a: usize, b: usize, c: usize, d: usize) {
    state[a] = state[a].wrapping_add(state[b]);
    state[d] ^= state[a];
    state[d] = state[d].rotate_left(16);

    state[c] = state[c].wrapping_add(state[d]);
    state[b] ^= state[c];
    state[b] = state[b].rotate_left(12);

    state[a] = state[a].wrapping_add(state[b]);
    state[d] ^= state[a];
    state[d] = state[d].rotate_left(8);

    state[c] = state[c].wrapping_add(state[d]);
    state[b] ^= state[c];
    state[b] = state[b].rotate_left(7);
}

/// Produce one 64-byte ChaCha20 keystream block.
pub fn chacha20_block(key: &[u8; 32], counter: u32, nonce: &[u8; 12]) -> [u8; 64] {
    let mut state = [0u32; 16];
    state[0] = 0x6170_7865;
    state[1] = 0x3320_646e;
    state[2] = 0x7962_2d32;
    state[3] = 0x6b20_6574;

    for i in 0..8 {
        state[4 + i] = u32::from_le_bytes([
            key[i * 4],
            key[i * 4 + 1],
            key[i * 4 + 2],
            key[i * 4 + 3],
        ]);
    }
    state[12] = counter;
    state[13] = u32::from_le_bytes([nonce[0], nonce[1], nonce[2], nonce[3]]);
    state[14] = u32::from_le_bytes([nonce[4], nonce[5], nonce[6], nonce[7]]);
    state[15] = u32::from_le_bytes([nonce[8], nonce[9], nonce[10], nonce[11]]);

    let mut working = state;
    for _ in 0..10 {
        quarter_round(&mut working, 0, 4, 8, 12);
        quarter_round(&mut working, 1, 5, 9, 13);
        quarter_round(&mut working, 2, 6, 10, 14);
        quarter_round(&mut working, 3, 7, 11, 15);
        quarter_round(&mut working, 0, 5, 10, 15);
        quarter_round(&mut working, 1, 6, 11, 12);
        quarter_round(&mut working, 2, 7, 8, 13);
        quarter_round(&mut working, 3, 4, 9, 14);
    }

    let mut out = [0u8; 64];
    for i in 0..16 {
        let word = working[i].wrapping_add(state[i]);
        out[i * 4..(i + 1) * 4].copy_from_slice(&word.to_le_bytes());
    }
    out
}

fn chacha20_xor(key: &[u8; 32], counter: u32, nonce: &[u8; 12], input: &[u8]) -> Vec<u8> {
    let mut out = input.to_vec();
    chacha20_xor_in_place(key, counter, nonce, &mut out);
    out
}

/// In-place ChaCha20 XOR with runtime AVX2 8-block SIMD dispatch on x86/x86_64.
pub fn chacha20_xor_in_place(key: &[u8; 32], counter: u32, nonce: &[u8; 12], buf: &mut [u8]) {
    let mut off = 0usize;
    let mut blk_ctr = counter;

    #[cfg(target_arch = "x86_64")]
    {
        if std::is_x86_feature_detected!("avx2") && buf.len() >= 512 {
            // SAFETY: CPUID confirmed AVX2 support above.
            let processed = unsafe { chacha20_xor_avx2(key, blk_ctr, nonce, buf) };
            off = processed;
            blk_ctr = blk_ctr.wrapping_add((processed / 64) as u32);
        }
    }

    while off < buf.len() {
        let mut ks = chacha20_block(key, blk_ctr, nonce);
        let take = (buf.len() - off).min(64);
        for i in 0..take {
            buf[off + i] ^= ks[i];
        }
        zeroize_bytes(&mut ks);
        off += take;
        blk_ctr = blk_ctr.wrapping_add(1);
    }
}

#[cfg(target_arch = "x86_64")]
#[target_feature(enable = "avx2")]
unsafe fn chacha20_xor_avx2(
    key: &[u8; 32],
    mut counter: u32,
    nonce: &[u8; 12],
    buf: &mut [u8],
) -> usize {
    use core::arch::x86_64::*;

    let k = [
        u32::from_le_bytes(key[0..4].try_into().unwrap()) as i32,
        u32::from_le_bytes(key[4..8].try_into().unwrap()) as i32,
        u32::from_le_bytes(key[8..12].try_into().unwrap()) as i32,
        u32::from_le_bytes(key[12..16].try_into().unwrap()) as i32,
        u32::from_le_bytes(key[16..20].try_into().unwrap()) as i32,
        u32::from_le_bytes(key[20..24].try_into().unwrap()) as i32,
        u32::from_le_bytes(key[24..28].try_into().unwrap()) as i32,
        u32::from_le_bytes(key[28..32].try_into().unwrap()) as i32,
    ];
    let n = [
        u32::from_le_bytes(nonce[0..4].try_into().unwrap()) as i32,
        u32::from_le_bytes(nonce[4..8].try_into().unwrap()) as i32,
        u32::from_le_bytes(nonce[8..12].try_into().unwrap()) as i32,
    ];

    let rot16 = _mm256_setr_epi8(
        2, 3, 0, 1, 6, 7, 4, 5, 10, 11, 8, 9, 14, 15, 12, 13,
        2, 3, 0, 1, 6, 7, 4, 5, 10, 11, 8, 9, 14, 15, 12, 13,
    );
    let rot8 = _mm256_setr_epi8(
        3, 0, 1, 2, 7, 4, 5, 6, 11, 8, 9, 10, 15, 12, 13, 14,
        3, 0, 1, 2, 7, 4, 5, 6, 11, 8, 9, 10, 15, 12, 13, 14,
    );
    let ctr_offsets = _mm256_setr_epi32(0, 1, 2, 3, 4, 5, 6, 7);

    let orig_base = [
        _mm256_set1_epi32(0x6170_7865u32 as i32),
        _mm256_set1_epi32(0x3320_646eu32 as i32),
        _mm256_set1_epi32(0x7962_2d32u32 as i32),
        _mm256_set1_epi32(0x6b20_6574u32 as i32),
        _mm256_set1_epi32(k[0]),
        _mm256_set1_epi32(k[1]),
        _mm256_set1_epi32(k[2]),
        _mm256_set1_epi32(k[3]),
        _mm256_set1_epi32(k[4]),
        _mm256_set1_epi32(k[5]),
        _mm256_set1_epi32(k[6]),
        _mm256_set1_epi32(k[7]),
        _mm256_setzero_si256(),
        _mm256_set1_epi32(n[0]),
        _mm256_set1_epi32(n[1]),
        _mm256_set1_epi32(n[2]),
    ];

    macro_rules! qr {
        ($v:expr, $a:expr, $b:expr, $c:expr, $d:expr) => {
            $v[$a] = _mm256_add_epi32($v[$a], $v[$b]);
            $v[$d] = _mm256_shuffle_epi8(_mm256_xor_si256($v[$d], $v[$a]), rot16);
            $v[$c] = _mm256_add_epi32($v[$c], $v[$d]);
            let t = _mm256_xor_si256($v[$b], $v[$c]);
            $v[$b] = _mm256_or_si256(_mm256_slli_epi32(t, 12), _mm256_srli_epi32(t, 20));
            $v[$a] = _mm256_add_epi32($v[$a], $v[$b]);
            $v[$d] = _mm256_shuffle_epi8(_mm256_xor_si256($v[$d], $v[$a]), rot8);
            $v[$c] = _mm256_add_epi32($v[$c], $v[$d]);
            let t = _mm256_xor_si256($v[$b], $v[$c]);
            $v[$b] = _mm256_or_si256(_mm256_slli_epi32(t, 7), _mm256_srli_epi32(t, 25));
        };
    }

    macro_rules! transpose_8x8 {
        ($r0:expr, $r1:expr, $r2:expr, $r3:expr, $r4:expr, $r5:expr, $r6:expr, $r7:expr) => {{
            let t0 = _mm256_unpacklo_epi32($r0, $r1);
            let t1 = _mm256_unpackhi_epi32($r0, $r1);
            let t2 = _mm256_unpacklo_epi32($r2, $r3);
            let t3 = _mm256_unpackhi_epi32($r2, $r3);
            let t4 = _mm256_unpacklo_epi32($r4, $r5);
            let t5 = _mm256_unpackhi_epi32($r4, $r5);
            let t6 = _mm256_unpacklo_epi32($r6, $r7);
            let t7 = _mm256_unpackhi_epi32($r6, $r7);

            let u0 = _mm256_unpacklo_epi64(t0, t2);
            let u1 = _mm256_unpackhi_epi64(t0, t2);
            let u2 = _mm256_unpacklo_epi64(t1, t3);
            let u3 = _mm256_unpackhi_epi64(t1, t3);
            let u4 = _mm256_unpacklo_epi64(t4, t6);
            let u5 = _mm256_unpackhi_epi64(t4, t6);
            let u6 = _mm256_unpacklo_epi64(t5, t7);
            let u7 = _mm256_unpackhi_epi64(t5, t7);

            [
                _mm256_permute2x128_si256(u0, u4, 0x20),
                _mm256_permute2x128_si256(u1, u5, 0x20),
                _mm256_permute2x128_si256(u2, u6, 0x20),
                _mm256_permute2x128_si256(u3, u7, 0x20),
                _mm256_permute2x128_si256(u0, u4, 0x31),
                _mm256_permute2x128_si256(u1, u5, 0x31),
                _mm256_permute2x128_si256(u2, u6, 0x31),
                _mm256_permute2x128_si256(u3, u7, 0x31),
            ]
        }};
    }

    let mut off = 0usize;
    while off + 512 <= buf.len() {
        let mut v = orig_base;
        let ctr_vec = _mm256_add_epi32(_mm256_set1_epi32(counter as i32), ctr_offsets);
        v[12] = ctr_vec;

        for _ in 0..10 {
            qr!(v, 0, 4, 8, 12);
            qr!(v, 1, 5, 9, 13);
            qr!(v, 2, 6, 10, 14);
            qr!(v, 3, 7, 11, 15);
            qr!(v, 0, 5, 10, 15);
            qr!(v, 1, 6, 11, 12);
            qr!(v, 2, 7, 8, 13);
            qr!(v, 3, 4, 9, 14);
        }

        for i in 0..16 {
            let orig_i = if i == 12 { ctr_vec } else { orig_base[i] };
            v[i] = _mm256_add_epi32(v[i], orig_i);
        }

        let lo = transpose_8x8!(v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7]);
        let hi = transpose_8x8!(v[8], v[9], v[10], v[11], v[12], v[13], v[14], v[15]);

        let ptr = buf.as_mut_ptr().add(off);
        for b in 0..8usize {
            let p_lo = ptr.add(b * 64) as *mut __m256i;
            let p_hi = ptr.add(b * 64 + 32) as *mut __m256i;
            _mm256_storeu_si256(p_lo, _mm256_xor_si256(_mm256_loadu_si256(p_lo), lo[b]));
            _mm256_storeu_si256(p_hi, _mm256_xor_si256(_mm256_loadu_si256(p_hi), hi[b]));
        }

        off += 512;
        counter = counter.wrapping_add(8);
    }

    off
}

/// Streaming Poly1305 state (zero heap allocations).
struct Poly1305State {
    r0: u128,
    r1: u128,
    r2: u128,
    r1_20: u128,
    r2_20: u128,
    h0: u128,
    h1: u128,
    h2: u128,
    s: u128,
}

impl Poly1305State {
    fn new(key: &[u8; 32]) -> Self {
        let mut r_bytes = [0u8; 16];
        r_bytes.copy_from_slice(&key[..16]);
        r_bytes[3] &= 15;
        r_bytes[7] &= 15;
        r_bytes[11] &= 15;
        r_bytes[15] &= 15;
        r_bytes[4] &= 252;
        r_bytes[8] &= 252;
        r_bytes[12] &= 252;

        let t0 = u64::from_le_bytes(r_bytes[0..8].try_into().unwrap()) as u128;
        let t1 = u64::from_le_bytes(r_bytes[8..16].try_into().unwrap()) as u128;
        let r = t0 | (t1 << 64);

        let r0 = r & 0xfff_ffff_ffff;
        let r1 = (r >> 44) & 0xfff_ffff_ffff;
        let r2 = (r >> 88) & 0x3ff_ffff_ffff;

        let s_lo = u64::from_le_bytes(key[16..24].try_into().unwrap()) as u128;
        let s_hi = u64::from_le_bytes(key[24..32].try_into().unwrap()) as u128;

        Self {
            r0,
            r1,
            r2,
            r1_20: r1 * 20,
            r2_20: r2 * 20,
            h0: 0,
            h1: 0,
            h2: 0,
            s: s_lo | (s_hi << 64),
        }
    }

    #[inline(always)]
    fn feed_block(&mut self, n: u128, hibit: u128) {
        self.h0 += n & 0xfff_ffff_ffff;
        self.h1 += (n >> 44) & 0xfff_ffff_ffff;
        self.h2 += ((n >> 88) & 0x3ff_ffff_ffff) | (hibit << 40);

        let d0 = self.h0 * self.r0 + self.h1 * self.r2_20 + self.h2 * self.r1_20;
        let mut d1 = self.h0 * self.r1 + self.h1 * self.r0 + self.h2 * self.r2_20;
        let mut d2 = self.h0 * self.r2 + self.h1 * self.r1 + self.h2 * self.r0;

        let c0 = d0 >> 44;
        self.h0 = d0 & 0xfff_ffff_ffff;
        d1 += c0;
        let c1 = d1 >> 44;
        self.h1 = d1 & 0xfff_ffff_ffff;
        d2 += c1;
        let c2 = d2 >> 42;
        self.h2 = d2 & 0x3ff_ffff_ffff;
        self.h0 += c2 * 5;
        let c3 = self.h0 >> 44;
        self.h0 &= 0xfff_ffff_ffff;
        self.h1 += c3;
    }

    /// Feed a slice padded with zeros to a 16-byte boundary (as required for AAD and ciphertext).
    fn update_padded(&mut self, data: &[u8]) {
        let mut off = 0usize;
        while off + 16 <= data.len() {
            let b0 = u64::from_le_bytes(data[off..off + 8].try_into().unwrap()) as u128;
            let b1 = u64::from_le_bytes(data[off + 8..off + 16].try_into().unwrap()) as u128;
            self.feed_block(b0 | (b1 << 64), 1);
            off += 16;
        }
        if off < data.len() {
            let mut block = [0u8; 16];
            let rem = data.len() - off;
            block[..rem].copy_from_slice(&data[off..]);
            let b0 = u64::from_le_bytes(block[0..8].try_into().unwrap()) as u128;
            let b1 = u64::from_le_bytes(block[8..16].try_into().unwrap()) as u128;
            self.feed_block(b0 | (b1 << 64), 1);
        }
    }

    fn finalize(mut self) -> [u8; 16] {
        let c1 = self.h1 >> 44;
        self.h1 &= 0xfff_ffff_ffff;
        self.h2 += c1;
        let c2 = self.h2 >> 42;
        self.h2 &= 0x3ff_ffff_ffff;
        self.h0 += c2 * 5;
        let c0 = self.h0 >> 44;
        self.h0 &= 0xfff_ffff_ffff;
        self.h1 += c0;
        let c1 = self.h1 >> 44;
        self.h1 &= 0xfff_ffff_ffff;
        self.h2 += c1;
        let c2 = self.h2 >> 42;
        self.h2 &= 0x3ff_ffff_ffff;
        self.h0 += c2 * 5;
        let c0 = self.h0 >> 44;
        self.h0 &= 0xfff_ffff_ffff;
        self.h1 += c0;

        let mut g0 = self.h0 + 5;
        let cg0 = g0 >> 44;
        g0 &= 0xfff_ffff_ffff;
        let mut g1 = self.h1 + cg0;
        let cg1 = g1 >> 44;
        g1 &= 0xfff_ffff_ffff;
        let mut g2 = self.h2 + cg1;
        let mask = (g2 >> 42).wrapping_sub(1);
        g2 &= 0x3ff_ffff_ffff;

        self.h0 = (self.h0 & mask) | (g0 & !mask);
        self.h1 = (self.h1 & mask) | (g1 & !mask);
        self.h2 = (self.h2 & mask) | (g2 & !mask);

        let h_lo = self.h0 | (self.h1 << 44) | ((self.h2 & 0xff_ffff_ffff) << 88);
        h_lo.wrapping_add(self.s).to_le_bytes()
    }
}

fn poly1305_aead_tag(otk: &[u8; 32], aad: &[u8], ciphertext: &[u8]) -> [u8; 16] {
    let mut st = Poly1305State::new(otk);
    st.update_padded(aad);
    st.update_padded(ciphertext);
    let len_block = (aad.len() as u128) | ((ciphertext.len() as u128) << 64);
    st.feed_block(len_block, 1);
    st.finalize()
}

/// Derive a unique per-chunk 12-byte nonce by XORing the little-endian 64-bit chunk index into the trailing 8 bytes.
#[inline]
pub fn derive_chunk_nonce(base_nonce: &[u8; 12], chunk_idx: u64) -> [u8; 12] {
    let mut out = *base_nonce;
    let idx_bytes = chunk_idx.to_le_bytes();
    for i in 0..8 {
        out[4 + i] ^= idx_bytes[i];
    }
    out
}

/// Zero-copy in-place ChaCha20-Poly1305 AEAD seal. Encrypts `buf` in place and returns the 16-byte tag.
pub fn aead_seal_in_place(key: &[u8; 32], nonce: &[u8; 12], aad: &[u8], buf: &mut [u8]) -> [u8; 16] {
    let mut otk_block = chacha20_block(key, 0, nonce);
    let mut otk = [0u8; 32];
    otk.copy_from_slice(&otk_block[..32]);
    zeroize_bytes(&mut otk_block);

    chacha20_xor_in_place(key, 1, nonce, buf);
    let tag = poly1305_aead_tag(&otk, aad, buf);
    zeroize_bytes(&mut otk);
    tag
}

/// Zero-copy in-place ChaCha20-Poly1305 AEAD open. Verifies `tag` in constant time before decrypting `buf`.
pub fn aead_open_in_place(
    key: &[u8; 32],
    nonce: &[u8; 12],
    aad: &[u8],
    buf: &mut [u8],
    tag: &[u8; 16],
) -> Result<(), &'static str> {
    let mut otk_block = chacha20_block(key, 0, nonce);
    let mut otk = [0u8; 32];
    otk.copy_from_slice(&otk_block[..32]);
    zeroize_bytes(&mut otk_block);

    let expected_tag = poly1305_aead_tag(&otk, aad, buf);
    zeroize_bytes(&mut otk);

    if !ct_eq(&expected_tag, tag) {
        return Err("AEAD authentication tag mismatch");
    }
    chacha20_xor_in_place(key, 1, nonce, buf);
    Ok(())
}

/// Encrypt and authenticate `plaintext` with ChaCha20-Poly1305.
/// Returns `(ciphertext, tag)`.
pub fn aead_seal(
    key: &[u8; 32],
    nonce: &[u8; 12],
    aad: &[u8],
    plaintext: &[u8],
) -> (Vec<u8>, [u8; 16]) {
    let mut buf = plaintext.to_vec();
    let tag = aead_seal_in_place(key, nonce, aad, &mut buf);
    (buf, tag)
}

/// Decrypt and verify `ciphertext` + `tag` with ChaCha20-Poly1305.
pub fn aead_open(
    key: &[u8; 32],
    nonce: &[u8; 12],
    aad: &[u8],
    ciphertext: &[u8],
    tag: &[u8; 16],
) -> Result<Vec<u8>, &'static str> {
    let mut otk_block = chacha20_block(key, 0, nonce);
    let mut otk = [0u8; 32];
    otk.copy_from_slice(&otk_block[..32]);
    zeroize_bytes(&mut otk_block);

    let expected_tag = poly1305_aead_tag(&otk, aad, ciphertext);
    zeroize_bytes(&mut otk);

    if !ct_eq(&expected_tag, tag) {
        return Err("AEAD authentication tag mismatch");
    }
    Ok(chacha20_xor(key, 1, nonce, ciphertext))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rfc8439_section_2_8_2_vector() {
        let key: [u8; 32] = [
            0x80, 0x81, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87,
            0x88, 0x89, 0x8a, 0x8b, 0x8c, 0x8d, 0x8e, 0x8f,
            0x90, 0x91, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97,
            0x98, 0x99, 0x9a, 0x9b, 0x9c, 0x9d, 0x9e, 0x9f,
        ];
        let nonce: [u8; 12] = [
            0x07, 0x00, 0x00, 0x00, 0x40, 0x41, 0x42, 0x43, 0x44, 0x45, 0x46, 0x47,
        ];
        let aad = [
            0x50, 0x51, 0x52, 0x53, 0xc0, 0xc1, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7,
        ];
        let plaintext = b"Ladies and Gentlemen of the class of '99: If I could offer you only one tip for the future, sunscreen would be it.";

        let expected_ct = [
            0xd3, 0x1a, 0x8d, 0x34, 0x64, 0x8e, 0x60, 0xdb, 0x7b, 0x86, 0xaf, 0xbc, 0x53, 0xef, 0x7e, 0xc2,
            0xa4, 0xad, 0xed, 0x51, 0x29, 0x6e, 0x08, 0xfe, 0xa9, 0xe2, 0xb5, 0xa7, 0x36, 0xee, 0x62, 0xd6,
            0x3d, 0xbe, 0xa4, 0x5e, 0x8c, 0xa9, 0x67, 0x12, 0x82, 0xfa, 0xfb, 0x69, 0xda, 0x92, 0x72, 0x8b,
            0x1a, 0x71, 0xde, 0x0a, 0x9e, 0x06, 0x0b, 0x29, 0x05, 0xd6, 0xa5, 0xb6, 0x7e, 0xcd, 0x3b, 0x36,
            0x92, 0xdd, 0xbd, 0x7f, 0x2d, 0x77, 0x8b, 0x8c, 0x98, 0x03, 0xae, 0xe3, 0x28, 0x09, 0x1b, 0x58,
            0xfa, 0xb3, 0x24, 0xe4, 0xfa, 0xd6, 0x75, 0x94, 0x55, 0x85, 0x80, 0x8b, 0x48, 0x31, 0xd7, 0xbc,
            0x3f, 0xf4, 0xde, 0xf0, 0x8e, 0x4b, 0x7a, 0x9d, 0xe5, 0x76, 0xd2, 0x65, 0x86, 0xce, 0xc6, 0x4b,
            0x61, 0x16,
        ];
        let expected_tag = [
            0x1a, 0xe1, 0x0b, 0x59, 0x4f, 0x09, 0xe2, 0x6a,
            0x7e, 0x90, 0x2e, 0xcb, 0xd0, 0x60, 0x06, 0x91,
        ];

        let (ct, tag) = aead_seal(&key, &nonce, &aad, plaintext);
        assert_eq!(ct, expected_ct);
        assert_eq!(tag, expected_tag);

        let pt = aead_open(&key, &nonce, &aad, &ct, &tag).unwrap();
        assert_eq!(pt, plaintext);

        let mut bad_tag = tag;
        bad_tag[0] ^= 1;
        assert!(aead_open(&key, &nonce, &aad, &ct, &bad_tag).is_err());
    }

    #[test]
    fn avx2_in_place_matches_scalar_across_sizes() {
        let key = [0x33u8; 32];
        let nonce = [0x77u8; 12];
        let aad = b"avx2-equivalence-aad";

        for &len in &[0usize, 1, 63, 64, 511, 512, 513, 1025, 65536] {
            let pt: Vec<u8> = (0..len).map(|i| ((i * 131 + 17) & 0xff) as u8).collect();
            // Scalar reference via chacha20_block
            let mut expected_ct = pt.clone();
            let mut off = 0;
            let mut ctr = 1u32;
            while off < expected_ct.len() {
                let ks = chacha20_block(&key, ctr, &nonce);
                let take = (expected_ct.len() - off).min(64);
                for i in 0..take {
                    expected_ct[off + i] ^= ks[i];
                }
                off += take;
                ctr += 1;
            }

            let mut buf = pt.clone();
            let tag = aead_seal_in_place(&key, &nonce, aad, &mut buf);
            assert_eq!(buf, expected_ct, "ciphertext mismatch at len={}", len);
            aead_open_in_place(&key, &nonce, aad, &mut buf, &tag).unwrap();
            assert_eq!(buf, pt, "roundtrip mismatch at len={}", len);
        }
    }
}
