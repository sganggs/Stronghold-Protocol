//! Arbitrary-precision unsigned (`BigUint`) and signed (`BigInt`) integer arithmetic
//! with Montgomery modular exponentiation for fast 2048-bit arithmetic.

use core::cmp::Ordering;
use core::ptr;
use core::sync::atomic::{compiler_fence, Ordering as AtomicOrdering};

/// Zeroize `u64` limbs cleanly.
pub fn zeroize_limbs(limbs: &mut Vec<u64>) {
    for l in limbs.iter_mut() {
        unsafe {
            ptr::write_volatile(l, 0);
        }
    }
    compiler_fence(AtomicOrdering::SeqCst);
    limbs.clear();
}

/// Arbitrary-precision unsigned integer stored in little-endian 64-bit limbs.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BigUint {
    /// Little-endian limbs: `limbs[0]` is least significant. No trailing zeros.
    pub(crate) limbs: Vec<u64>,
}

impl Drop for BigUint {
    fn drop(&mut self) {
        zeroize_limbs(&mut self.limbs);
    }
}

impl Ord for BigUint {
    fn cmp(&self, other: &Self) -> Ordering {
        if self.limbs.len() != other.limbs.len() {
            return self.limbs.len().cmp(&other.limbs.len());
        }
        for i in (0..self.limbs.len()).rev() {
            if self.limbs[i] != other.limbs[i] {
                return self.limbs[i].cmp(&other.limbs[i]);
            }
        }
        Ordering::Equal
    }
}

impl PartialOrd for BigUint {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl BigUint {
    pub fn zero() -> Self {
        Self { limbs: Vec::new() }
    }

    pub fn one() -> Self {
        Self { limbs: vec![1] }
    }

    pub fn from_u64(v: u64) -> Self {
        if v == 0 {
            Self::zero()
        } else {
            Self { limbs: vec![v] }
        }
    }

    pub fn from_u128(v: u128) -> Self {
        if v == 0 {
            Self::zero()
        } else if (v >> 64) == 0 {
            Self { limbs: vec![v as u64] }
        } else {
            Self {
                limbs: vec![v as u64, (v >> 64) as u64],
            }
        }
    }

    pub fn from_be_bytes(bytes: &[u8]) -> Self {
        let first_nz = bytes.iter().position(|&b| b != 0);
        let Some(start) = first_nz else {
            return Self::zero();
        };
        let slice = &bytes[start..];
        let num_limbs = (slice.len() + 7) / 8;
        let mut limbs = Vec::with_capacity(num_limbs);
        let mut end = slice.len();
        while end > 0 {
            let begin = end.saturating_sub(8);
            let mut buf = [0u8; 8];
            let chunk_len = end - begin;
            buf[8 - chunk_len..].copy_from_slice(&slice[begin..end]);
            limbs.push(u64::from_be_bytes(buf));
            end = begin;
        }
        let mut out = Self { limbs };
        out.trim();
        out
    }

    pub fn to_be_bytes(&self) -> Vec<u8> {
        if self.is_zero() {
            return vec![0];
        }
        let mut out = Vec::with_capacity(self.limbs.len() * 8);
        let top = *self.limbs.last().unwrap();
        let top_bytes = top.to_be_bytes();
        let skip = top_bytes.iter().position(|&b| b != 0).unwrap_or(7);
        out.extend_from_slice(&top_bytes[skip..]);
        for &limb in self.limbs[..self.limbs.len() - 1].iter().rev() {
            out.extend_from_slice(&limb.to_be_bytes());
        }
        out
    }

    pub fn to_be_bytes_padded(&self, len: usize) -> Result<Vec<u8>, &'static str> {
        let raw = self.to_be_bytes();
        if raw.len() > len {
            return Err("BigUint exceeds target padded length");
        }
        let mut out = vec![0u8; len];
        out[len - raw.len()..].copy_from_slice(&raw);
        Ok(out)
    }

    pub fn is_zero(&self) -> bool {
        self.limbs.is_empty()
    }

    pub fn is_one(&self) -> bool {
        self.limbs.len() == 1 && self.limbs[0] == 1
    }

    pub fn is_odd(&self) -> bool {
        !self.limbs.is_empty() && (self.limbs[0] & 1) == 1
    }

    pub fn bit_len(&self) -> usize {
        if self.limbs.is_empty() {
            return 0;
        }
        let top = *self.limbs.last().unwrap();
        (self.limbs.len() - 1) * 64 + (64 - top.leading_zeros() as usize)
    }

    pub fn get_bit(&self, bit: usize) -> bool {
        let limb_idx = bit / 64;
        if limb_idx >= self.limbs.len() {
            return false;
        }
        ((self.limbs[limb_idx] >> (bit % 64)) & 1) == 1
    }

    pub fn set_bit(&mut self, bit: usize) {
        let limb_idx = bit / 64;
        if limb_idx >= self.limbs.len() {
            self.limbs.resize(limb_idx + 1, 0);
        }
        self.limbs[limb_idx] |= 1u64 << (bit % 64);
    }

    fn trim(&mut self) {
        while matches!(self.limbs.last(), Some(&0)) {
            self.limbs.pop();
        }
    }

    pub fn add(&self, rhs: &Self) -> Self {
        let n = self.limbs.len().max(rhs.limbs.len());
        let mut out = Vec::with_capacity(n + 1);
        let mut carry: u128 = 0;
        for i in 0..n {
            let a = *self.limbs.get(i).unwrap_or(&0) as u128;
            let b = *rhs.limbs.get(i).unwrap_or(&0) as u128;
            let sum = a + b + carry;
            out.push(sum as u64);
            carry = sum >> 64;
        }
        if carry != 0 {
            out.push(carry as u64);
        }
        let mut res = Self { limbs: out };
        res.trim();
        res
    }

    /// Checked subtraction: assumes `self >= rhs`.
    pub fn sub_checked(&self, rhs: &Self) -> Option<Self> {
        if self < rhs {
            return None;
        }
        let mut out = Vec::with_capacity(self.limbs.len());
        let mut borrow: u128 = 0;
        for i in 0..self.limbs.len() {
            let a = self.limbs[i] as u128;
            let b = *rhs.limbs.get(i).unwrap_or(&0) as u128 + borrow;
            if a >= b {
                out.push((a - b) as u64);
                borrow = 0;
            } else {
                out.push(((1u128 << 64) + a - b) as u64);
                borrow = 1;
            }
        }
        let mut res = Self { limbs: out };
        res.trim();
        Some(res)
    }

    pub fn mul(&self, rhs: &Self) -> Self {
        if self.is_zero() || rhs.is_zero() {
            return Self::zero();
        }
        let mut out = vec![0u64; self.limbs.len() + rhs.limbs.len()];
        for i in 0..self.limbs.len() {
            let mut carry: u128 = 0;
            let a = self.limbs[i] as u128;
            for j in 0..rhs.limbs.len() {
                let prod = a * (rhs.limbs[j] as u128) + (out[i + j] as u128) + carry;
                out[i + j] = prod as u64;
                carry = prod >> 64;
            }
            out[i + rhs.limbs.len()] = carry as u64;
        }
        let mut res = Self { limbs: out };
        res.trim();
        res
    }

    pub fn shl_bits(&self, bits: usize) -> Self {
        if self.is_zero() || bits == 0 {
            return self.clone();
        }
        let word_shift = bits / 64;
        let bit_shift = bits % 64;
        let mut out = vec![0u64; word_shift + self.limbs.len() + 1];
        if bit_shift == 0 {
            out[word_shift..word_shift + self.limbs.len()].copy_from_slice(&self.limbs);
        } else {
            let mut carry = 0u64;
            for (i, &l) in self.limbs.iter().enumerate() {
                out[word_shift + i] = (l << bit_shift) | carry;
                carry = l >> (64 - bit_shift);
            }
            out[word_shift + self.limbs.len()] = carry;
        }
        let mut res = Self { limbs: out };
        res.trim();
        res
    }

    pub fn shr_bits(&self, bits: usize) -> Self {
        if self.is_zero() || bits == 0 {
            return self.clone();
        }
        let word_shift = bits / 64;
        if word_shift >= self.limbs.len() {
            return Self::zero();
        }
        let bit_shift = bits % 64;
        let mut out = vec![0u64; self.limbs.len() - word_shift];
        if bit_shift == 0 {
            out.copy_from_slice(&self.limbs[word_shift..]);
        } else {
            let mut carry = 0u64;
            for i in (word_shift..self.limbs.len()).rev() {
                let l = self.limbs[i];
                out[i - word_shift] = (l >> bit_shift) | carry;
                carry = l << (64 - bit_shift);
            }
        }
        let mut res = Self { limbs: out };
        res.trim();
        res
    }

    /// Knuth / multi-limb division or bitwise long division (fast enough for KDF, GCD, Rational).
    /// Uses word-aligned trial division when divisor has > 1 limb, or fast u64 division for 1 limb.
    pub fn div_rem(&self, divisor: &Self) -> (Self, Self) {
        assert!(!divisor.is_zero(), "division by zero");
        if self < divisor {
            return (Self::zero(), self.clone());
        }
        if divisor.limbs.len() == 1 {
            return self.div_rem_u64(divisor.limbs[0]);
        }
        self.div_rem_knuth(divisor)
    }

    fn div_rem_u64(&self, d: u64) -> (Self, Self) {
        let mut q = vec![0u64; self.limbs.len()];
        let mut rem: u128 = 0;
        let d128 = d as u128;
        for i in (0..self.limbs.len()).rev() {
            let cur = (rem << 64) | (self.limbs[i] as u128);
            q[i] = (cur / d128) as u64;
            rem = cur % d128;
        }
        let mut quot = Self { limbs: q };
        quot.trim();
        (quot, Self::from_u64(rem as u64))
    }

    /// Knuth Algorithm D over 2^64 base limbs.
    fn div_rem_knuth(&self, v_in: &Self) -> (Self, Self) {
        let n = v_in.limbs.len();
        let m = self.limbs.len() - n;

        let shift = v_in.limbs[n - 1].leading_zeros() as usize;
        let u_shifted = self.shl_bits(shift);
        let mut u = u_shifted.limbs.clone();
        u.resize(m + n + 1, 0);
        let v_shifted = v_in.shl_bits(shift);
        let v = &v_shifted.limbs;

        let mut q = vec![0u64; m + 1];
        let v_top = v[n - 1] as u128;
        let v_next = v[n - 2] as u128;
        let base: u128 = 1u128 << 64;

        for j in (0..=m).rev() {
            let u_hi = ((u[j + n] as u128) << 64) | (u[j + n - 1] as u128);
            let mut qhat = u_hi / v_top;
            let mut rhat = u_hi % v_top;

            if qhat >= base {
                qhat = base - 1;
                rhat += v_top;
            }
            while rhat < base && qhat * v_next > (rhat << 64) + (u[j + n - 2] as u128) {
                qhat -= 1;
                rhat += v_top;
            }

            // Multiply and subtract qhat * v from u[j..=j+n]
            let mut borrow: i128 = 0;
            for i in 0..n {
                let p = qhat * (v[i] as u128);
                let p_lo = (p as u64) as i128;
                let p_hi = (p >> 64) as i128;
                let sub = (u[j + i] as i128) - p_lo - borrow;
                u[j + i] = sub.rem_euclid(base as i128) as u64;
                borrow = p_hi - sub.div_euclid(base as i128);
            }
            let sub_top = (u[j + n] as i128) - borrow;
            if sub_top < 0 {
                // qhat was 1 too large; add back v
                qhat -= 1;
                let mut carry: u128 = 0;
                for i in 0..n {
                    let sum = (u[j + i] as u128) + (v[i] as u128) + carry;
                    u[j + i] = sum as u64;
                    carry = sum >> 64;
                }
                u[j + n] = (sub_top + carry as i128) as u64;
            } else {
                u[j + n] = sub_top as u64;
            }
            q[j] = qhat as u64;
        }

        let mut quot = Self { limbs: q };
        quot.trim();
        let mut rem_norm = Self { limbs: u[..n].to_vec() };
        rem_norm.trim();
        let rem = rem_norm.shr_bits(shift);
        (quot, rem)
    }

    pub fn rem(&self, modulus: &Self) -> Self {
        self.div_rem(modulus).1
    }

    pub fn gcd(a: &Self, b: &Self) -> Self {
        let mut x = a.clone();
        let mut y = b.clone();
        while !y.is_zero() {
            let r = x.rem(&y);
            x = y;
            y = r;
        }
        x
    }

    /// Extended Euclidean algorithm: returns `a^-1 mod m`, or `None` if `gcd(a, m) != 1`.
    pub fn mod_inv(a: &Self, m: &Self) -> Option<Self> {
        if m.is_one() || m.is_zero() {
            return None;
        }
        let mut r0 = BigInt::from_biguint(m.clone());
        let mut r1 = BigInt::from_biguint(a.rem(m));
        let mut t0 = BigInt::zero();
        let mut t1 = BigInt::one();

        while !r1.is_zero() {
            let (q, rem) = r0.mag.div_rem(&r1.mag);
            let q_signed = BigInt::from_biguint(q);
            let new_t = t0.sub(&q_signed.mul(&t1));
            r0 = r1;
            r1 = BigInt::from_biguint(rem);
            t0 = t1;
            t1 = new_t;
        }

        if !r0.mag.is_one() || r0.neg {
            return None;
        }
        if t0.neg {
            let m_signed = BigInt::from_biguint(m.clone());
            let pos = t0.add(&m_signed);
            Some(pos.mag)
        } else {
            Some(t0.mag)
        }
    }

    /// Modular exponentiation `self^exp mod modulus`.
    /// Uses constant-time Montgomery CIOS multiplication when `modulus` is odd.
    pub fn mod_pow(&self, exp: &Self, modulus: &Self) -> Self {
        assert!(!modulus.is_zero(), "modulus cannot be zero");
        if modulus.is_one() {
            return Self::zero();
        }
        if exp.is_zero() {
            return Self::one();
        }
        if modulus.is_odd() {
            let ctx = MontgomeryCtx::new(modulus);
            return ctx.mod_pow_ct(self, exp, exp.bit_len().max(1));
        }
        // Fallback for even modulus
        let mut base = self.rem(modulus);
        let mut result = Self::one();
        let bits = exp.bit_len();
        for i in 0..bits {
            if exp.get_bit(i) {
                result = result.mul(&base).rem(modulus);
            }
            if i + 1 < bits {
                base = base.mul(&base).rem(modulus);
            }
        }
        result
    }
}

/// Precomputed Montgomery arithmetic context for an odd modulus `N`.
pub struct MontgomeryCtx {
    n: Vec<u64>,
    n0_inv: u64,
    r_sq: Vec<u64>,
    one_mont: Vec<u64>,
    k: usize,
}

impl Drop for MontgomeryCtx {
    fn drop(&mut self) {
        zeroize_limbs(&mut self.n);
        zeroize_limbs(&mut self.r_sq);
        zeroize_limbs(&mut self.one_mont);
        self.n0_inv = 0;
    }
}

impl MontgomeryCtx {
    /// Build a Montgomery context for odd `modulus > 1`.
    pub fn new(modulus: &BigUint) -> Self {
        assert!(modulus.is_odd() && !modulus.is_one(), "MontgomeryCtx requires odd modulus > 1");
        let k = modulus.limbs.len();
        let n = modulus.limbs.clone();
        let n0_inv = mont_inv_u64(n[0]);

        let mut r_sq_raw = BigUint::zero();
        r_sq_raw.set_bit(2 * 64 * k);
        let r_sq_big = r_sq_raw.rem(modulus);
        let mut r_sq = r_sq_big.limbs.clone();
        r_sq.resize(k, 0);

        let mut one_raw = vec![0u64; k];
        one_raw[0] = 1;
        let mut one_mont = vec![0u64; k];
        let mut t = vec![0u64; k + 2];
        let mut diff = vec![0u64; k];
        mont_mul_into(&one_raw, &r_sq, &n, n0_inv, &mut one_mont, &mut t, &mut diff);

        Self {
            n,
            n0_inv,
            r_sq,
            one_mont,
            k,
        }
    }

    fn modulus_biguint(&self) -> BigUint {
        BigUint {
            limbs: self.n.clone(),
        }
    }

    fn to_reduced_limbs(&self, x: &BigUint) -> Vec<u64> {
        let mut limbs = if x.limbs.len() > self.k {
            x.rem(&self.modulus_biguint()).limbs.clone()
        } else {
            let m = self.modulus_biguint();
            if x >= &m {
                x.rem(&m).limbs.clone()
            } else {
                x.limbs.clone()
            }
        };
        limbs.resize(self.k, 0);
        limbs
    }

    /// Compute `(a * b) mod N` using two branchless Montgomery multiplications.
    pub fn mul(&self, a: &BigUint, b: &BigUint) -> BigUint {
        let k = self.k;
        let mut a_limbs = self.to_reduced_limbs(a);
        let mut b_limbs = self.to_reduced_limbs(b);
        let mut ab_mont = vec![0u64; k];
        let mut out = vec![0u64; k];
        let mut t = vec![0u64; k + 2];
        let mut diff = vec![0u64; k];

        mont_mul_into(&a_limbs, &b_limbs, &self.n, self.n0_inv, &mut ab_mont, &mut t, &mut diff);
        mont_mul_into(&ab_mont, &self.r_sq, &self.n, self.n0_inv, &mut out, &mut t, &mut diff);

        zeroize_limbs(&mut a_limbs);
        zeroize_limbs(&mut b_limbs);
        zeroize_limbs(&mut ab_mont);
        zeroize_limbs(&mut t);
        zeroize_limbs(&mut diff);

        let mut res = BigUint { limbs: out };
        res.trim();
        res
    }

    /// Constant-time fixed-window (w = 4) modular exponentiation `base^exp mod N`.
    /// `exp_bits` MUST be a public upper bound >= `exp.bit_len()` (e.g. 256 or 2048).
    /// Performs zero heap allocations inside the exponentiation loop and has no branches
    /// or memory accesses dependent on `exp` bits.
    pub fn mod_pow_ct(&self, base: &BigUint, exp: &BigUint, exp_bits: usize) -> BigUint {
        assert!(exp.bit_len() <= exp_bits, "exponent bit length exceeds public exp_bits bound");
        if exp_bits == 0 {
            return BigUint::one();
        }
        let k = self.k;
        let exp_words = (exp_bits + 63) / 64;
        let mut exp_limbs = vec![0u64; exp_words];
        let copy_words = exp.limbs.len().min(exp_words);
        exp_limbs[..copy_words].copy_from_slice(&exp.limbs[..copy_words]);

        let mut base_limbs = self.to_reduced_limbs(base);

        let mut table = vec![0u64; 16 * k];
        let mut t = vec![0u64; k + 2];
        let mut diff = vec![0u64; k];
        let mut acc = vec![0u64; k];
        let mut tmp = vec![0u64; k];
        let mut win_val = vec![0u64; k];

        // table[0] = 1 in Montgomery domain, table[1] = base in Montgomery domain
        table[..k].copy_from_slice(&self.one_mont);
        mont_mul_into(
            &base_limbs,
            &self.r_sq,
            &self.n,
            self.n0_inv,
            &mut table[k..2 * k],
            &mut t,
            &mut diff,
        );
        for j in 2..16usize {
            let (head, tail) = table.split_at_mut(j * k);
            let base_mont = &head[k..2 * k];
            let prev = &head[(j - 1) * k..j * k];
            let curr = &mut tail[..k];
            mont_mul_into(prev, base_mont, &self.n, self.n0_inv, curr, &mut t, &mut diff);
        }

        acc.copy_from_slice(&self.one_mont);
        let num_windows = (exp_bits + 3) / 4;

        for win_idx in (0..num_windows).rev() {
            if win_idx + 1 < num_windows {
                for _ in 0..4 {
                    mont_mul_into(&acc, &acc, &self.n, self.n0_inv, &mut tmp, &mut t, &mut diff);
                    acc.copy_from_slice(&tmp);
                }
            }

            let bit_base = win_idx * 4;
            let mut w = 0u64;
            for b in 0..4 {
                let bit_pos = bit_base + b;
                if bit_pos < exp_bits {
                    w |= ((exp_limbs[bit_pos / 64] >> (bit_pos % 64)) & 1) << b;
                }
            }

            // Constant-time scan over all 16 precomputed table entries
            for x in win_val.iter_mut() {
                *x = 0;
            }
            for j in 0..16usize {
                let mask = ct_eq_mask_u64(j as u64, w);
                let entry = &table[j * k..(j + 1) * k];
                for i in 0..k {
                    win_val[i] |= entry[i] & mask;
                }
            }

            mont_mul_into(&acc, &win_val, &self.n, self.n0_inv, &mut tmp, &mut t, &mut diff);
            acc.copy_from_slice(&tmp);
        }

        // Convert out of Montgomery domain: acc * 1 * R^-1 mod N
        let mut one_raw = vec![0u64; k];
        one_raw[0] = 1;
        mont_mul_into(&acc, &one_raw, &self.n, self.n0_inv, &mut tmp, &mut t, &mut diff);

        zeroize_limbs(&mut exp_limbs);
        zeroize_limbs(&mut base_limbs);
        zeroize_limbs(&mut table);
        zeroize_limbs(&mut t);
        zeroize_limbs(&mut diff);
        zeroize_limbs(&mut acc);
        zeroize_limbs(&mut win_val);

        let mut res = BigUint { limbs: tmp };
        res.trim();
        res
    }
}

/// Branchless equality mask: returns `u64::MAX` if `a == b`, else `0`.
#[inline(always)]
fn ct_eq_mask_u64(a: u64, b: u64) -> u64 {
    let x = a ^ b;
    let is_nz = (x | x.wrapping_neg()) >> 63;
    is_nz.wrapping_sub(1)
}

/// Compute `-n0^{-1} mod 2^64` for odd `n0` using Newton's method.
#[inline]
fn mont_inv_u64(n0: u64) -> u64 {
    let mut inv = 1u64;
    for _ in 0..6 {
        inv = inv.wrapping_mul(2u64.wrapping_sub(n0.wrapping_mul(inv)));
    }
    inv.wrapping_neg()
}

/// Branchless, zero-allocation Montgomery CIOS multiplication:
/// writes `a * b * R^{-1} mod n` into `out[0..k]`.
fn mont_mul_into(
    a: &[u64],
    b: &[u64],
    n: &[u64],
    n0_inv: u64,
    out: &mut [u64],
    t: &mut [u64],
    diff: &mut [u64],
) {
    let k = n.len();
    for x in t[..k + 2].iter_mut() {
        *x = 0;
    }

    for i in 0..k {
        let ai = a[i] as u128;
        let mut carry: u128 = 0;
        for j in 0..k {
            let bj = b[j] as u128;
            let prod = (t[j] as u128) + ai * bj + carry;
            t[j] = prod as u64;
            carry = prod >> 64;
        }
        let sum = (t[k] as u128) + carry;
        t[k] = sum as u64;
        t[k + 1] = (sum >> 64) as u64;

        let m = t[0].wrapping_mul(n0_inv) as u128;
        let p0 = (t[0] as u128) + m * (n[0] as u128);
        let mut c: u128 = p0 >> 64;

        for j in 1..k {
            let prod = (t[j] as u128) + m * (n[j] as u128) + c;
            t[j - 1] = prod as u64;
            c = prod >> 64;
        }
        let sum2 = (t[k] as u128) + c;
        t[k - 1] = sum2 as u64;
        t[k] = t[k + 1].wrapping_add((sum2 >> 64) as u64);
        t[k + 1] = 0;
    }

    // Branchless conditional subtraction: diff = t[0..k] - n[0..k]
    let mut borrow: u64 = 0;
    for i in 0..k {
        let (d1, b1) = t[i].overflowing_sub(n[i]);
        let (d2, b2) = d1.overflowing_sub(borrow);
        diff[i] = d2;
        borrow = (b1 as u64) | (b2 as u64);
    }
    let (_, underflow) = t[k].overflowing_sub(borrow);
    let keep_t_mask = 0u64.wrapping_sub(underflow as u64);
    let keep_diff_mask = !keep_t_mask;
    for i in 0..k {
        out[i] = (t[i] & keep_t_mask) | (diff[i] & keep_diff_mask);
    }
}

/// Arbitrary-precision signed integer.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BigInt {
    pub(crate) neg: bool,
    pub(crate) mag: BigUint,
}

impl BigInt {
    pub fn zero() -> Self {
        Self {
            neg: false,
            mag: BigUint::zero(),
        }
    }

    pub fn one() -> Self {
        Self {
            neg: false,
            mag: BigUint::one(),
        }
    }

    pub fn from_i64(v: i64) -> Self {
        if v == 0 {
            Self::zero()
        } else if v < 0 {
            Self {
                neg: true,
                mag: BigUint::from_u64(v.unsigned_abs()),
            }
        } else {
            Self {
                neg: false,
                mag: BigUint::from_u64(v as u64),
            }
        }
    }

    pub fn from_i128(v: i128) -> Self {
        if v == 0 {
            Self::zero()
        } else if v < 0 {
            Self {
                neg: true,
                mag: BigUint::from_u128(v.unsigned_abs()),
            }
        } else {
            Self {
                neg: false,
                mag: BigUint::from_u128(v as u128),
            }
        }
    }

    pub fn from_biguint(mag: BigUint) -> Self {
        if mag.is_zero() {
            Self::zero()
        } else {
            Self { neg: false, mag }
        }
    }

    pub fn is_zero(&self) -> bool {
        self.mag.is_zero()
    }

    pub fn is_negative(&self) -> bool {
        self.neg && !self.mag.is_zero()
    }

    pub fn abs(&self) -> BigUint {
        self.mag.clone()
    }

    pub fn neg(&self) -> Self {
        if self.is_zero() {
            Self::zero()
        } else {
            Self {
                neg: !self.neg,
                mag: self.mag.clone(),
            }
        }
    }

    pub fn add(&self, rhs: &Self) -> Self {
        if self.is_zero() {
            return rhs.clone();
        }
        if rhs.is_zero() {
            return self.clone();
        }
        if self.neg == rhs.neg {
            Self {
                neg: self.neg,
                mag: self.mag.add(&rhs.mag),
            }
        } else {
            match self.mag.cmp(&rhs.mag) {
                Ordering::Equal => Self::zero(),
                Ordering::Greater => Self {
                    neg: self.neg,
                    mag: self.mag.sub_checked(&rhs.mag).unwrap(),
                },
                Ordering::Less => Self {
                    neg: rhs.neg,
                    mag: rhs.mag.sub_checked(&self.mag).unwrap(),
                },
            }
        }
    }

    pub fn sub(&self, rhs: &Self) -> Self {
        self.add(&rhs.neg())
    }

    pub fn mul(&self, rhs: &Self) -> Self {
        if self.is_zero() || rhs.is_zero() {
            return Self::zero();
        }
        Self {
            neg: self.neg ^ rhs.neg,
            mag: self.mag.mul(&rhs.mag),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn biguint_div_and_inv() {
        let a = BigUint::from_u128(123456789012345678901234567890u128);
        let b = BigUint::from_u64(987654321);
        let (q, r) = a.div_rem(&b);
        assert_eq!(q.mul(&b).add(&r), a);
        assert!(r < b);

        let e = BigUint::from_u64(65537);
        let phi = BigUint::from_u64(3120); // (61-1)*(53-1)
        let d = BigUint::mod_inv(&e, &phi).unwrap();
        assert_eq!(e.mul(&d).rem(&phi), BigUint::one());
    }

    #[test]
    fn montgomery_mod_pow_matches_small_prime() {
        // Test against Fermat's little theorem and known value
        let p = BigUint::from_u64(0xffff_ffff_ffff_ffc5); // 2^64 - 59 (prime)
        let m = BigUint::from_u64(123456789012345);
        let e = BigUint::from_u64(65537);
        let d = BigUint::mod_inv(&e, &p.sub_checked(&BigUint::one()).unwrap()).unwrap();
        let c = m.mod_pow(&e, &p);
        let dec = c.mod_pow(&d, &p);
        assert_eq!(dec, m);
    }

    #[test]
    fn multi_limb_knuth_div_rem() {
        let a = BigUint::from_be_bytes(&[0xaa; 64]);
        let b = BigUint::from_be_bytes(&[0x13; 25]);
        let (q, r) = a.div_rem(&b);
        assert_eq!(q.mul(&b).add(&r), a);
        assert!(r < b);
    }

    #[test]
    fn mod_pow_ct_matches_naive_across_edge_exponents() {
        let p = BigUint::from_u64(0xffff_ffff_ffff_ffc5); // 2^64 - 59 (prime)
        let ctx = MontgomeryCtx::new(&p);
        let base = BigUint::from_u64(9876543210123);

        for &exp_u64 in &[0u64, 1, 2, 3, 15, 16, 17, 255, 65537, 0x0012_3456_789a_bcde] {
            let exp = BigUint::from_u64(exp_u64);
            // Reference binary mod_pow on small modulus
            let mut ref_res = BigUint::one();
            let mut b = base.rem(&p);
            let mut e = exp_u64;
            while e > 0 {
                if (e & 1) == 1 {
                    ref_res = ref_res.mul(&b).rem(&p);
                }
                e >>= 1;
                if e > 0 {
                    b = b.mul(&b).rem(&p);
                }
            }
            assert_eq!(ctx.mod_pow_ct(&base, &exp, 64), ref_res);
            assert_eq!(ctx.mod_pow_ct(&base, &exp, 256), ref_res);
        }

        // Verify MontgomeryCtx::mul matches (a * b) % p
        let a = BigUint::from_u64(0xdead_beef_cafe_babe);
        let b = BigUint::from_u64(0x0123_4567_89ab_cdef);
        assert_eq!(ctx.mul(&a, &b), a.mul(&b).rem(&p));
    }
}
