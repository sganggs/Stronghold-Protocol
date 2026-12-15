//! Pure-Rust constant-time Ristretto255 group implementation (RFC 9496 over Curve25519).
//! Uses 5x51-bit field arithmetic, branchless conditional selection, and fixed-window (w=4)
//! constant-time scalar multiplication.

use crate::bigint::{zeroize_limbs, BigUint};
use crate::rng::zeroize_bytes;

const MASK51: u64 = (1u64 << 51) - 1;

/// Element of `GF(2^255 - 19)` in 5x51-bit radix.
#[derive(Clone, Copy, Debug)]
pub struct Fe(pub(crate) [u64; 5]);

const FE_ZERO: Fe = Fe([0, 0, 0, 0, 0]);
const FE_ONE: Fe = Fe([1, 0, 0, 0, 0]);

const EDWARDS_D: Fe = Fe([
    929955233495203,
    466365720129213,
    1662059464998953,
    2033849074728123,
    1442794654840575,
]);
const EDWARDS_D2: Fe = Fe([
    1859910466990425,
    932731440258426,
    1072319116312658,
    1815898335770999,
    633789495995903,
]);
const SQRT_M1: Fe = Fe([
    1718705420411056,
    234908883556509,
    2233514472574048,
    2117202627021982,
    765476049583133,
]);
const INVSQRT_A_MINUS_D: Fe = Fe([
    278908739862762,
    821645201101625,
    8113234426968,
    1777959178193151,
    2118520810568447,
]);
const SQRT_AD_MINUS_ONE: Fe = Fe([
    10306688700882,
    1825811894652973,
    44770894383559,
    1031309182999399,
    1277000682391499,
]);
const ONE_MINUS_D_SQ: Fe = Fe([
    1136626929484150,
    1998550399581263,
    496427632559748,
    118527312129759,
    45110755273534,
]);
const D_MINUS_ONE_SQ: Fe = Fe([
    1507062230895904,
    1572317787530805,
    683053064812840,
    317374165784489,
    1572899562415810,
]);

#[inline(always)]
fn ct_mask_u8(flag: u8) -> u64 {
    0u64.wrapping_sub((flag & 1) as u64)
}

impl Fe {
    #[inline]
    pub fn ct_select(a: &Fe, b: &Fe, choice_a: u8) -> Fe {
        let mask_a = ct_mask_u8(choice_a);
        let mask_b = !mask_a;
        Fe([
            (a.0[0] & mask_a) | (b.0[0] & mask_b),
            (a.0[1] & mask_a) | (b.0[1] & mask_b),
            (a.0[2] & mask_a) | (b.0[2] & mask_b),
            (a.0[3] & mask_a) | (b.0[3] & mask_b),
            (a.0[4] & mask_a) | (b.0[4] & mask_b),
        ])
    }

    #[inline]
    pub fn ct_assign(&mut self, other: &Fe, choice: u8) {
        *self = Fe::ct_select(other, self, choice);
    }

    #[inline]
    fn reduce_weak(mut h: [u64; 5]) -> Fe {
        let mut c = h[0] >> 51;
        h[0] &= MASK51;
        h[1] += c;
        c = h[1] >> 51;
        h[1] &= MASK51;
        h[2] += c;
        c = h[2] >> 51;
        h[2] &= MASK51;
        h[3] += c;
        c = h[3] >> 51;
        h[3] &= MASK51;
        h[4] += c;
        c = h[4] >> 51;
        h[4] &= MASK51;
        h[0] += c * 19;
        Fe(h)
    }

    #[inline]
    pub fn add(&self, rhs: &Fe) -> Fe {
        Self::reduce_weak([
            self.0[0] + rhs.0[0],
            self.0[1] + rhs.0[1],
            self.0[2] + rhs.0[2],
            self.0[3] + rhs.0[3],
            self.0[4] + rhs.0[4],
        ])
    }

    #[inline]
    pub fn sub(&self, rhs: &Fe) -> Fe {
        // Ensure rhs is weakly reduced < 2^52 before subtracting from 4*p
        let r = Self::reduce_weak(rhs.0);
        let p0_4 = 4u64 * (MASK51 - 18);
        let pi_4 = 4u64 * MASK51;
        Self::reduce_weak([
            (self.0[0] + p0_4) - r.0[0],
            (self.0[1] + pi_4) - r.0[1],
            (self.0[2] + pi_4) - r.0[2],
            (self.0[3] + pi_4) - r.0[3],
            (self.0[4] + pi_4) - r.0[4],
        ])
    }

    #[inline]
    pub fn neg(&self) -> Fe {
        FE_ZERO.sub(self)
    }

    #[inline]
    pub fn mul(&self, rhs: &Fe) -> Fe {
        let a0 = self.0[0] as u128;
        let a1 = self.0[1] as u128;
        let a2 = self.0[2] as u128;
        let a3 = self.0[3] as u128;
        let a4 = self.0[4] as u128;

        let b0 = rhs.0[0] as u128;
        let b1 = rhs.0[1] as u128;
        let b2 = rhs.0[2] as u128;
        let b3 = rhs.0[3] as u128;
        let b4 = rhs.0[4] as u128;

        let b1_19 = b1 * 19;
        let b2_19 = b2 * 19;
        let b3_19 = b3 * 19;
        let b4_19 = b4 * 19;

        let mut t0 = a0 * b0 + a1 * b4_19 + a2 * b3_19 + a3 * b2_19 + a4 * b1_19;
        let mut t1 = a0 * b1 + a1 * b0 + a2 * b4_19 + a3 * b3_19 + a4 * b2_19;
        let mut t2 = a0 * b2 + a1 * b1 + a2 * b0 + a3 * b4_19 + a4 * b3_19;
        let mut t3 = a0 * b3 + a1 * b2 + a2 * b1 + a3 * b0 + a4 * b4_19;
        let mut t4 = a0 * b4 + a1 * b3 + a2 * b2 + a3 * b1 + a4 * b0;

        let m = MASK51 as u128;
        let mut c = t0 >> 51;
        t0 &= m;
        t1 += c;
        c = t1 >> 51;
        t1 &= m;
        t2 += c;
        c = t2 >> 51;
        t2 &= m;
        t3 += c;
        c = t3 >> 51;
        t3 &= m;
        t4 += c;
        c = t4 >> 51;
        t4 &= m;
        t0 += c * 19;
        c = t0 >> 51;
        t0 &= m;
        t1 += c;

        Fe([t0 as u64, t1 as u64, t2 as u64, t3 as u64, t4 as u64])
    }

    #[inline]
    pub fn square(&self) -> Fe {
        self.mul(self)
    }

    #[inline]
    pub fn square_n(&self, n: usize) -> Fe {
        let mut r = *self;
        for _ in 0..n {
            r = r.square();
        }
        r
    }

    /// Compute `self^((p - 5) / 8)` = `self^(2^252 - 3)` (RFC 9496 / Curve25519 addition chain).
    pub fn pow22523(&self) -> Fe {
        let t0 = self.square(); // 2^1
        let t1 = t0.square_n(2); // 2^3
        let t2 = self.mul(&t1); // 2^3 + 1 = 9
        let t3 = t0.mul(&t2); // 2^3 + 2 + 1 = 11
        let t4 = t3.square(); // 22
        let t5 = t2.mul(&t4); // 2^5 - 1 = 31
        let t6 = t5.square_n(5); // 2^10 - 2^5
        let t7 = t6.mul(&t5); // 2^10 - 1
        let t8 = t7.square_n(10);
        let t9 = t8.mul(&t7); // 2^20 - 1
        let t10 = t9.square_n(20);
        let t11 = t10.mul(&t9); // 2^40 - 1
        let t12 = t11.square_n(10);
        let t13 = t12.mul(&t7); // 2^50 - 1
        let t14 = t13.square_n(50);
        let t15 = t14.mul(&t13); // 2^100 - 1
        let t16 = t15.square_n(100);
        let t17 = t16.mul(&t15); // 2^200 - 1
        let t18 = t17.square_n(50);
        let t19 = t18.mul(&t13); // 2^250 - 1
        let t20 = t19.square_n(2); // 2^252 - 4
        t20.mul(self) // 2^252 - 3
    }

    /// Canonicalize to `[0, 2^255 - 19)` and encode as 32 little-endian bytes.
    pub fn to_bytes(&self) -> [u8; 32] {
        let mut h = Self::reduce_weak(self.0).0;
        h = Self::reduce_weak(h).0;

        // Compute q = floor((h + 19) / 2^255)
        let mut q = (h[0] + 19) >> 51;
        q = (h[1] + q) >> 51;
        q = (h[2] + q) >> 51;
        q = (h[3] + q) >> 51;
        q = (h[4] + q) >> 51;

        // Add 19 * q and reduce mod 2^255
        h[0] += 19 * q;
        let mut c = h[0] >> 51;
        h[0] &= MASK51;
        h[1] += c;
        c = h[1] >> 51;
        h[1] &= MASK51;
        h[2] += c;
        c = h[2] >> 51;
        h[2] &= MASK51;
        h[3] += c;
        c = h[3] >> 51;
        h[3] &= MASK51;
        h[4] += c;
        h[4] &= MASK51;

        // Pack 5x51-bit limbs into 255-bit little-endian bytes
        let mut out = [0u8; 32];
        // 51*0..51 -> bits 0..51
        // limb 0: bits 0..51 (bytes 0..6 + low 3 bits of byte 6)
        // limb 1: bits 51..102
        // limb 2: bits 102..153
        // limb 3: bits 153..204
        // limb 4: bits 204..255
        let w0 = h[0] | (h[1] << 51);
        let w1 = (h[1] >> 13) | (h[2] << 38);
        let w2 = (h[2] >> 26) | (h[3] << 25);
        let w3 = (h[3] >> 39) | (h[4] << 12);

        out[0..8].copy_from_slice(&w0.to_le_bytes());
        out[8..16].copy_from_slice(&w1.to_le_bytes());
        out[16..24].copy_from_slice(&w2.to_le_bytes());
        out[24..32].copy_from_slice(&w3.to_le_bytes());
        out
    }

    pub fn from_bytes_unchecked(bytes: &[u8; 32]) -> Fe {
        let w0 = u64::from_le_bytes(bytes[0..8].try_into().unwrap());
        let w1 = u64::from_le_bytes(bytes[8..16].try_into().unwrap());
        let w2 = u64::from_le_bytes(bytes[16..24].try_into().unwrap());
        let w3 = u64::from_le_bytes(bytes[24..32].try_into().unwrap());

        let h0 = w0 & MASK51;
        let h1 = ((w0 >> 51) | (w1 << 13)) & MASK51;
        let h2 = ((w1 >> 38) | (w2 << 26)) & MASK51;
        let h3 = ((w2 >> 25) | (w3 << 39)) & MASK51;
        let h4 = (w3 >> 12) & MASK51;
        Fe([h0, h1, h2, h3, h4])
    }

    pub fn ct_eq(&self, rhs: &Fe) -> u8 {
        let a = self.to_bytes();
        let b = rhs.to_bytes();
        let mut diff: u8 = 0;
        for i in 0..32 {
            diff |= a[i] ^ b[i];
        }
        let nz = ((diff as u16).wrapping_neg() >> 8) as u8;
        1 ^ (nz & 1)
    }

    pub fn is_zero(&self) -> u8 {
        self.ct_eq(&FE_ZERO)
    }

    /// RFC 9496 Section 4.1: `IS_NEGATIVE(e)` is 1 iff canonical little-endian LSB is 1.
    pub fn is_negative(&self) -> u8 {
        self.to_bytes()[0] & 1
    }

    pub fn abs(&self) -> Fe {
        let neg = self.neg();
        Fe::ct_select(&neg, self, self.is_negative())
    }

    /// RFC 9496 Section 4.2: `SQRT_RATIO_M1(u, v) -> (was_square, r)`.
    pub fn sqrt_ratio_m1(u: &Fe, v: &Fe) -> (u8, Fe) {
        let v3 = v.square().mul(v);
        let v7 = v3.square().mul(v);
        let r_init = u.mul(&v3).mul(&u.mul(&v7).pow22523());

        let check = v.mul(&r_init.square());
        let u_neg = u.neg();
        let u_neg_i = u_neg.mul(&SQRT_M1);

        let correct_sign_sqrt = check.ct_eq(u);
        let flipped_sign_sqrt = check.ct_eq(&u_neg);
        let flipped_sign_sqrt_i = check.ct_eq(&u_neg_i);

        let r_prime = SQRT_M1.mul(&r_init);
        let mut r = Fe::ct_select(&r_prime, &r_init, flipped_sign_sqrt | flipped_sign_sqrt_i);
        r = r.abs();
        let was_square = correct_sign_sqrt | flipped_sign_sqrt;
        (was_square, r)
    }
}

/// Group order `L = 2^252 + 27742317777372353535851937790883648493` in little-endian bytes:
/// 0x1000000000000000000000000000000014def9dea2f79cd65812631a5cf5d3ed
const ORDER_L_BE: [u8; 32] = [
    0x10, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x14, 0xde, 0xf9, 0xde, 0xa2, 0xf7, 0x9c, 0xd6, 0x58, 0x12, 0x63, 0x1a, 0x5c, 0xf5, 0xd3, 0xed,
];

fn order_l_biguint() -> BigUint {
    BigUint::from_be_bytes(&ORDER_L_BE)
}

/// Scalar modulo `L` (little-endian 32 bytes).
#[derive(Clone)]
pub struct Scalar {
    pub(crate) bytes: [u8; 32],
}

impl Drop for Scalar {
    fn drop(&mut self) {
        zeroize_bytes(&mut self.bytes);
    }
}

impl Scalar {
    /// Reduce a 64-byte little-endian integer modulo `L`.
    pub fn from_bytes_mod_order_wide(wide_le: &[u8; 64]) -> Self {
        let mut be = *wide_le;
        be.reverse();
        let mut n = BigUint::from_be_bytes(&be);
        zeroize_bytes(&mut be);
        let l = order_l_biguint();
        let mut r = n.rem(&l);
        zeroize_limbs(&mut n.limbs);
        let mut r_be = r.to_be_bytes_padded(32).unwrap();
        zeroize_limbs(&mut r.limbs);
        r_be.reverse();
        let bytes: [u8; 32] = r_be.as_slice().try_into().unwrap();
        zeroize_bytes(&mut r_be);
        Self { bytes }
    }

    pub fn from_u64(v: u64) -> Self {
        let mut bytes = [0u8; 32];
        bytes[..8].copy_from_slice(&v.to_le_bytes());
        Self { bytes }
    }

    pub fn is_zero(&self) -> bool {
        let mut acc = 0u8;
        for &b in &self.bytes {
            acc |= b;
        }
        acc == 0
    }

    /// Modular inverse `self^-1 mod L`, or `None` if zero.
    pub fn invert(&self) -> Option<Self> {
        let mut be = self.bytes;
        be.reverse();
        let mut a = BigUint::from_be_bytes(&be);
        zeroize_bytes(&mut be);
        let l = order_l_biguint();
        let mut inv = BigUint::mod_inv(&a, &l)?;
        zeroize_limbs(&mut a.limbs);
        let mut inv_be = inv.to_be_bytes_padded(32).unwrap();
        zeroize_limbs(&mut inv.limbs);
        inv_be.reverse();
        let bytes: [u8; 32] = inv_be.as_slice().try_into().unwrap();
        zeroize_bytes(&mut inv_be);
        Some(Self { bytes })
    }

    pub fn mul(&self, rhs: &Self) -> Self {
        let mut a_be = self.bytes;
        let mut b_be = rhs.bytes;
        a_be.reverse();
        b_be.reverse();
        let mut a = BigUint::from_be_bytes(&a_be);
        let mut b = BigUint::from_be_bytes(&b_be);
        zeroize_bytes(&mut a_be);
        zeroize_bytes(&mut b_be);
        let l = order_l_biguint();
        let mut prod = a.mul(&b).rem(&l);
        zeroize_limbs(&mut a.limbs);
        zeroize_limbs(&mut b.limbs);
        let mut prod_be = prod.to_be_bytes_padded(32).unwrap();
        zeroize_limbs(&mut prod.limbs);
        prod_be.reverse();
        let bytes: [u8; 32] = prod_be.as_slice().try_into().unwrap();
        zeroize_bytes(&mut prod_be);
        Self { bytes }
    }
}

/// Extended twisted Edwards point `(X, Y, Z, T)` on `-x^2 + y^2 = 1 + d x^2 y^2`.
#[derive(Clone, Copy)]
pub struct EdwardsPoint {
    pub x: Fe,
    pub y: Fe,
    pub z: Fe,
    pub t: Fe,
}

impl EdwardsPoint {
    pub const fn identity() -> Self {
        Self {
            x: FE_ZERO,
            y: FE_ONE,
            z: FE_ONE,
            t: FE_ZERO,
        }
    }

    pub fn ct_select(a: &Self, b: &Self, choice_a: u8) -> Self {
        Self {
            x: Fe::ct_select(&a.x, &b.x, choice_a),
            y: Fe::ct_select(&a.y, &b.y, choice_a),
            z: Fe::ct_select(&a.z, &b.z, choice_a),
            t: Fe::ct_select(&a.t, &b.t, choice_a),
        }
    }

    pub fn neg(&self) -> Self {
        Self {
            x: self.x.neg(),
            y: self.y,
            z: self.z,
            t: self.t.neg(),
        }
    }

    /// Unified complete point addition (Hisil et al. 2008, works for `P == Q`, `P == -Q`, identity).
    pub fn add(&self, other: &Self) -> Self {
        let a = self.y.sub(&self.x).mul(&other.y.sub(&other.x));
        let b = self.y.add(&self.x).mul(&other.y.add(&other.x));
        let c = self.t.mul(&EDWARDS_D2).mul(&other.t);
        let d = self.z.mul(&other.z);
        let d2 = d.add(&d);

        let e = b.sub(&a);
        let f = d2.sub(&c);
        let g = d2.add(&c);
        let h = b.add(&a);

        Self {
            x: e.mul(&f),
            y: g.mul(&h),
            z: f.mul(&g),
            t: e.mul(&h),
        }
    }

    /// Dedicated point doubling (`add-2008-hwcd` / `dbl-2008-hwcd`).
    pub fn double(&self) -> Self {
        let a = self.x.square();
        let b = self.y.square();
        let c = self.z.square();
        let c2 = c.add(&c);
        let d = a.neg();
        let e = self.x.add(&self.y).square().sub(&a).sub(&b);
        let g = d.add(&b);
        let f = g.sub(&c2);
        let h = d.sub(&b);

        Self {
            x: e.mul(&f),
            y: g.mul(&h),
            z: f.mul(&g),
            t: e.mul(&h),
        }
    }

    /// Constant-time 4-bit fixed-window scalar multiplication `s * self`.
    /// Zero secret branches, zero heap allocations, fixed 64 windows over 256 bits.
    pub fn mul_ct(&self, s: &Scalar) -> Self {
        let mut table = [EdwardsPoint::identity(); 16];
        table[1] = *self;
        for j in 2..16 {
            table[j] = if j % 2 == 0 {
                table[j / 2].double()
            } else {
                table[j - 1].add(self)
            };
        }

        let mut acc = EdwardsPoint::identity();
        for byte_idx in (0..32).rev() {
            let byte = s.bytes[byte_idx];
            // High nibble
            let hi = (byte >> 4) & 0x0f;
            if byte_idx != 31 {
                acc = acc.double().double().double().double();
            }
            let mut win_hi = table[0];
            for j in 1..16u8 {
                let eq = ct_eq_u8_flag(j, hi);
                win_hi = EdwardsPoint::ct_select(&table[j as usize], &win_hi, eq);
            }
            acc = acc.add(&win_hi);

            // Low nibble
            let lo = byte & 0x0f;
            acc = acc.double().double().double().double();
            let mut win_lo = table[0];
            for j in 1..16u8 {
                let eq = ct_eq_u8_flag(j, lo);
                win_lo = EdwardsPoint::ct_select(&table[j as usize], &win_lo, eq);
            }
            acc = acc.add(&win_lo);
        }
        acc
    }
}

#[inline(always)]
fn ct_eq_u8_flag(a: u8, b: u8) -> u8 {
    let x = a ^ b;
    let nz = ((x as u16).wrapping_neg() >> 8) as u8;
    1 ^ (nz & 1)
}

/// A point in the prime-order Ristretto255 group.
#[derive(Clone, Copy)]
pub struct RistrettoPoint(pub EdwardsPoint);

impl RistrettoPoint {
    pub const fn identity() -> Self {
        Self(EdwardsPoint::identity())
    }

    pub fn is_identity(&self) -> bool {
        self.encode() == [0u8; 32]
    }

    pub fn add(&self, rhs: &Self) -> Self {
        Self(self.0.add(&rhs.0))
    }

    pub fn neg(&self) -> Self {
        Self(self.0.neg())
    }

    pub fn mul_ct(&self, s: &Scalar) -> Self {
        Self(self.0.mul_ct(s))
    }

    /// RFC 9496 Section 4.3.1: Decode 32-byte canonical Ristretto255 encoding.
    pub fn decode(bytes: &[u8; 32]) -> Option<Self> {
        let s = Fe::from_bytes_unchecked(bytes);
        // Check canonical: s.to_bytes() == bytes and !s.is_negative()
        if s.to_bytes() != *bytes || s.is_negative() == 1 {
            return None;
        }

        let ss = s.square();
        let u1 = FE_ONE.sub(&ss);
        let u2 = FE_ONE.add(&ss);
        let u2_sqr = u2.square();

        let v = EDWARDS_D.mul(&u1.square()).neg().sub(&u2_sqr);
        let (was_square, invsqrt) = Fe::sqrt_ratio_m1(&FE_ONE, &v.mul(&u2_sqr));

        let den_x = invsqrt.mul(&u2);
        let den_y = invsqrt.mul(&den_x).mul(&v);

        let x = s.add(&s).mul(&den_x).abs();
        let y = u1.mul(&den_y);
        let t = x.mul(&y);

        if was_square == 0 || t.is_negative() == 1 || y.is_zero() == 1 {
            return None;
        }

        Some(Self(EdwardsPoint {
            x,
            y,
            z: FE_ONE,
            t,
        }))
    }

    /// RFC 9496 Section 4.3.2: Encode Ristretto255 point to canonical 32 bytes.
    pub fn encode(&self) -> [u8; 32] {
        let p = &self.0;
        let u1 = p.z.add(&p.y).mul(&p.z.sub(&p.y));
        let u2 = p.x.mul(&p.y);

        let (_, invsqrt) = Fe::sqrt_ratio_m1(&FE_ONE, &u1.mul(&u2.square()));
        let den1 = invsqrt.mul(&u1);
        let den2 = invsqrt.mul(&u2);
        let z_inv = den1.mul(&den2).mul(&p.t);

        let ix = p.x.mul(&SQRT_M1);
        let iy = p.y.mul(&SQRT_M1);
        let enchanted_denominator = den1.mul(&INVSQRT_A_MINUS_D);

        let rotate = p.t.mul(&z_inv).is_negative();

        let x = Fe::ct_select(&iy, &p.x, rotate);
        let mut y = Fe::ct_select(&ix, &p.y, rotate);
        let z_inv_final = Fe::ct_select(&enchanted_denominator, &den2, rotate);

        let flip_y = x.mul(&z_inv).is_negative();
        y = Fe::ct_select(&y.neg(), &y, flip_y);

        let s = p.z.sub(&y).mul(&z_inv_final).abs();
        s.to_bytes()
    }

    /// RFC 9496 Section 4.3.4: Elligator2 mapping from 32-byte field element to curve point.
    fn elligator_map(r0: &Fe) -> EdwardsPoint {
        let r = SQRT_M1.mul(&r0.square());
        let ns = r.add(&FE_ONE).mul(&ONE_MINUS_D_SQ);
        let c = FE_ONE.neg();
        let d_fe = c.sub(&EDWARDS_D.mul(&r)).mul(&r.add(&EDWARDS_D));
        let (sq, mut s) = Fe::sqrt_ratio_m1(&ns, &d_fe);

        let s_prime = s.mul(r0).abs().neg();
        s = Fe::ct_select(&s, &s_prime, sq);
        let c_final = Fe::ct_select(&c, &r, sq);

        let nt = c_final.mul(&r.sub(&FE_ONE)).mul(&D_MINUS_ONE_SQ).sub(&d_fe);

        let w0 = s.add(&s).mul(&d_fe);
        let w1 = nt.mul(&SQRT_AD_MINUS_ONE);
        let s_sq = s.square();
        let w2 = FE_ONE.sub(&s_sq);
        let w3 = FE_ONE.add(&s_sq);

        EdwardsPoint {
            x: w0.mul(&w3),
            y: w2.mul(&w1),
            z: w1.mul(&w3),
            t: w0.mul(&w2),
        }
    }

    /// RFC 9496 Section 4.3.4: Hash-to-group from 64 uniform random bytes.
    pub fn from_uniform_bytes(bytes: &[u8; 64]) -> Self {
        let mut b0 = [0u8; 32];
        let mut b1 = [0u8; 32];
        b0.copy_from_slice(&bytes[0..32]);
        b1.copy_from_slice(&bytes[32..64]);
        b0[31] &= 0x7f;
        b1[31] &= 0x7f;

        let p0 = Self::elligator_map(&Fe::from_bytes_unchecked(&b0));
        let p1 = Self::elligator_map(&Fe::from_bytes_unchecked(&b1));
        Self(p0.add(&p1))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn identity_and_roundtrip_encoding() {
        let id = RistrettoPoint::identity();
        assert_eq!(id.encode(), [0u8; 32]);
        assert!(RistrettoPoint::decode(&[0u8; 32]).unwrap().is_identity());

        let mut wide = [0u8; 64];
        for (i, b) in wide.iter_mut().enumerate() {
            *b = (i as u8).wrapping_mul(37).wrapping_add(11);
        }
        let p = RistrettoPoint::from_uniform_bytes(&wide);
        assert!(!p.is_identity());
        let enc = p.encode();
        let dec = RistrettoPoint::decode(&enc).unwrap();
        assert_eq!(dec.encode(), enc);
    }

    #[test]
    fn scalar_commutativity_and_inverse() {
        let mut wide_p = [0x42u8; 64];
        wide_p[0] = 0x19;
        let p = RistrettoPoint::from_uniform_bytes(&wide_p);

        let e_wide = [0xA5u8; 64];
        let s_wide = [0x5Cu8; 64];
        let e = Scalar::from_bytes_mod_order_wide(&e_wide);
        let s = Scalar::from_bytes_mod_order_wide(&s_wide);
        let e_inv = e.invert().unwrap();
        let s_inv = s.invert().unwrap();

        let c1 = p.mul_ct(&e);
        let c2 = c1.mul_ct(&s);
        let c2_alt = p.mul_ct(&s).mul_ct(&e);
        assert_eq!(c2.encode(), c2_alt.encode(), "commutativity failed");

        let c3 = c2.mul_ct(&e_inv);
        let recovered = c3.mul_ct(&s_inv);
        assert_eq!(recovered.encode(), p.encode(), "three-pass peel failed");
    }

    #[test]
    fn reject_non_canonical_encodings() {
        let mut bad = [0xffu8; 32];
        assert!(RistrettoPoint::decode(&bad).is_none());
        bad[0] = 0x01; // negative LSB
        bad[31] = 0x00;
        assert!(RistrettoPoint::decode(&bad).is_none());
    }
}
