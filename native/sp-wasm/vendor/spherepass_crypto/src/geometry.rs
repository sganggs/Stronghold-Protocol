//! Step 1–4: Virtual 2^32 Table Sampling, Coprime 3D Triples, Exact Rational Cramer's Rule,
//! and Domain-Safe Fixed-Point Logarithmic Key Source Extraction.

use crate::bigint::{BigInt, BigUint};
use crate::hash::hkdf_sha256;
use crate::rng::{zeroize_bytes, RandomSource};

/// Maximum attempts to sample 4 non-coplanar points for a sphere.
const MAX_SPHERE_ATTEMPTS: usize = 64;

/// A 3D point with unsigned coordinates sampled from the virtual [2, 2^32 - 1] space.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Point3D {
    pub a: u32,
    pub b: u32,
    pub c: u32,
}

/// Exact rational number `num / den` (`den > 0`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Rational {
    pub num: BigInt,
    pub den: BigUint,
}

impl Rational {
    pub fn from_signed_num_den(num: BigInt, den: BigInt) -> Result<Self, &'static str> {
        if den.is_zero() {
            return Err("zero denominator");
        }
        let (norm_num, norm_den) = if den.is_negative() {
            (num.neg(), den.abs())
        } else {
            (num, den.abs())
        };
        if norm_num.is_zero() {
            return Ok(Self {
                num: BigInt::zero(),
                den: BigUint::one(),
            });
        }
        let g = BigUint::gcd(&norm_num.abs(), &norm_den);
        let (q_num, _) = norm_num.abs().div_rem(&g);
        let (q_den, _) = norm_den.div_rem(&g);
        Ok(Self {
            num: BigInt {
                neg: norm_num.is_negative(),
                mag: q_num,
            },
            den: q_den,
        })
    }

    /// Map `(num / den)` to strictly positive domain `|x| + 2`, so result is > 1.
    pub fn abs_plus_two(&self) -> (BigUint, BigUint) {
        let abs_num = self.num.abs();
        let two_den = self.den.mul(&BigUint::from_u64(2));
        (abs_num.add(&two_den), self.den.clone())
    }

    /// Encode canonical reduced rational as length-prefixed big-endian bytes.
    pub fn to_canonical_bytes(&self) -> Vec<u8> {
        let mut out = Vec::new();
        out.push(if self.num.is_negative() { 1 } else { 0 });
        let nb = self.num.abs().to_be_bytes();
        let db = self.den.to_be_bytes();
        out.extend_from_slice(&(nb.len() as u32).to_be_bytes());
        out.extend_from_slice(&nb);
        out.extend_from_slice(&(db.len() as u32).to_be_bytes());
        out.extend_from_slice(&db);
        out
    }
}

/// Exact circumsphere center `(e, f, g)` computed via rational Cramer's rule.
#[derive(Clone, Debug)]
pub struct SphereCenter {
    pub e: Rational,
    pub f: Rational,
    pub g: Rational,
}

/// Pair of 32-byte key sources `[p_source, q_source]` derived from Step 4.
#[derive(Clone, Debug)]
pub struct KeySources {
    pub p_source: [u8; 32],
    pub q_source: [u8; 32],
}

impl Drop for KeySources {
    fn drop(&mut self) {
        zeroize_bytes(&mut self.p_source);
        zeroize_bytes(&mut self.q_source);
    }
}

#[inline]
fn gcd_u32(mut x: u32, mut y: u32) -> u32 {
    while y != 0 {
        let r = x % y;
        x = y;
        y = r;
    }
    x
}

/// Step 1: Uniform virtual sampler over `[2, 2^32 - 1]`.
/// Avoids storing a 32 GiB table while preserving uniform distribution over 2^32 - 2 values.
pub fn sample_virtual_table_u32<R: RandomSource>(rng: &mut R) -> Result<u32, &'static str> {
    loop {
        let v = rng.next_u32()?;
        if v >= 2 {
            return Ok(v);
        }
    }
}

/// Step 2: Sample one coprime 3-element triple `[a, b, c]` with `gcd(gcd(a, b), c) == 1`.
pub fn sample_coprime_triple<R: RandomSource>(rng: &mut R) -> Result<Point3D, &'static str> {
    loop {
        let a = sample_virtual_table_u32(rng)?;
        let b = sample_virtual_table_u32(rng)?;
        let c = sample_virtual_table_u32(rng)?;
        if gcd_u32(gcd_u32(a, b), c) == 1 {
            return Ok(Point3D { a, b, c });
        }
    }
}

/// Exact 3x3 determinant using `BigInt`.
fn det3x3(m: &[[BigInt; 3]; 3]) -> BigInt {
    let t0 = m[0][0].mul(&m[1][1].mul(&m[2][2]).sub(&m[1][2].mul(&m[2][1])));
    let t1 = m[0][1].mul(&m[1][0].mul(&m[2][2]).sub(&m[1][2].mul(&m[2][0])));
    let t2 = m[0][2].mul(&m[1][0].mul(&m[2][1]).sub(&m[1][1].mul(&m[2][0])));
    t0.sub(&t1).add(&t2)
}

/// Step 3: Solve circumsphere center of 4 points `(x_i, y_i, z_i)` via exact Cramer's rule.
/// Returns `Ok(None)` if the 4 points are coplanar (`det == 0`).
pub fn circumsphere_center(pts: &[Point3D; 4]) -> Result<Option<SphereCenter>, &'static str> {
    // Sphere equation: (x - e)^2 + (y - f)^2 + (z - g)^2 = R^2
    // Subtracting point 0 from points 1, 2, 3 gives linear system:
    //   2(x_i - x_0)*e + 2(y_i - y_0)*f + 2(z_i - z_0)*g = ||P_i||^2 - ||P_0||^2
    let p0x = pts[0].a as i128;
    let p0y = pts[0].b as i128;
    let p0z = pts[0].c as i128;
    let norm0 = p0x * p0x + p0y * p0y + p0z * p0z;

    let zero_row = [BigInt::zero(), BigInt::zero(), BigInt::zero()];
    let mut a_mat = [zero_row.clone(), zero_row.clone(), zero_row];
    let mut b_vec = [BigInt::zero(), BigInt::zero(), BigInt::zero()];

    for i in 0..3 {
        let px = pts[i + 1].a as i128;
        let py = pts[i + 1].b as i128;
        let pz = pts[i + 1].c as i128;
        let norm_i = px * px + py * py + pz * pz;

        a_mat[i][0] = BigInt::from_i128(2 * (px - p0x));
        a_mat[i][1] = BigInt::from_i128(2 * (py - p0y));
        a_mat[i][2] = BigInt::from_i128(2 * (pz - p0z));
        b_vec[i] = BigInt::from_i128(norm_i - norm0);
    }

    let det = det3x3(&a_mat);
    if det.is_zero() {
        return Ok(None);
    }

    let mut ax = a_mat.clone();
    let mut ay = a_mat.clone();
    let mut az = a_mat;
    for i in 0..3 {
        ax[i][0] = b_vec[i].clone();
        ay[i][1] = b_vec[i].clone();
        az[i][2] = b_vec[i].clone();
    }

    let det_x = det3x3(&ax);
    let det_y = det3x3(&ay);
    let det_z = det3x3(&az);

    Ok(Some(SphereCenter {
        e: Rational::from_signed_num_den(det_x, det.clone())?,
        f: Rational::from_signed_num_den(det_y, det.clone())?,
        g: Rational::from_signed_num_den(det_z, det)?,
    }))
}

/// Fixed-point Q64.64 natural logarithm of rational `num / den` (> 1).
/// Uses pure integer arithmetic so results are 100% bit-identical across all CPUs/platforms.
/// `ln(x) = k * ln(2) + ln(m)`, where `m in [1, 2)` and `ln(m) = 2 * sum_{n=0..} u^{2n+1}/(2n+1)`,
/// with `u = (m - 1) / (m + 1) <= 1/3`.
pub fn ln_fixed_q64(num: &BigUint, den: &BigUint) -> u128 {
    assert!(*num > *den, "ln_fixed_q64 requires value > 1");
    // Q64.64 constant for ln(2): floor(ln(2) * 2^64) = 0xb17217f7d1cf79ab
    const LN2_Q64: u128 = 0x0000_0000_0000_0000_b172_17f7_d1cf_79ab;
    const ONE_Q64: u128 = 1u128 << 64;

    // Normalize num / den into [1, 2) by finding integer k >= 0 such that 2^k <= num/den < 2^(k+1)
    let mut k: u32 = 0;
    let mut scaled_den = den.clone();
    while scaled_den.shl_bits(1) <= *num {
        scaled_den = scaled_den.shl_bits(1);
        k += 1;
    }

    // Now m = num / scaled_den in [1, 2).
    // u = (num - scaled_den) / (num + scaled_den), in Q64.64:
    let diff = num.sub_checked(&scaled_den).unwrap();
    let sum = num.add(&scaled_den);
    let u_scaled = diff.shl_bits(64);
    let (u_big, _) = u_scaled.div_rem(&sum);
    let u_bytes = u_big.to_be_bytes_padded(16).unwrap_or_else(|_| vec![0; 16]);
    let u: u128 = u128::from_be_bytes(u_bytes.try_into().unwrap());

    // Compute u^2 in Q64.64 (always < 1/9, so u <= 2^64/3 fits safely in u128)
    let u2: u128 = (u * u) >> 64;

    // Series: 2 * sum_{j=0..22} u^{2j+1} / (2j+1). Since u^2 < 1/9, (1/9)^22 < 2^-70.
    let mut term = u;
    let mut series_sum = u;
    for j in 1..=24u128 {
        term = (term * u2) >> 64;
        if term == 0 {
            break;
        }
        series_sum += term / (2 * j + 1);
    }
    let ln_m = series_sum << 1;

    let k_ln2 = (k as u128).checked_mul(LN2_Q64).unwrap_or_else(|| {
        // Fallback cap if extraordinarily huge exponent (practically unreachable for 32-bit coords)
        u128::MAX - ONE_Q64
    });
    k_ln2.saturating_add(ln_m)
}

/// Step 4: Derive `[p_source, q_source]` from a circumsphere center `(e, f, g)`.
/// Maps coordinates to `( |x| + 2 ) > 1`, evaluates base-`f'` logarithms in deterministic Q64.64,
/// and binds both exact coordinates and fixed-point log ratios via HKDF-SHA256.
pub fn derive_key_sources_from_center(center: &SphereCenter) -> KeySources {
    let (e_num, e_den) = center.e.abs_plus_two();
    let (f_num, f_den) = center.f.abs_plus_two();
    let (g_num, g_den) = center.g.abs_plus_two();

    let ln_e = ln_fixed_q64(&e_num, &e_den);
    let ln_f = ln_fixed_q64(&f_num, &f_den);
    let ln_g = ln_fixed_q64(&g_num, &g_den);

    // Ratio in Q64.64: floor((ln_e << 64) / ln_f) using BigUint to prevent u128 overflow
    let ln_f_big = BigUint::from_u128(ln_f);
    let (p_log_big, _) = BigUint::from_u128(ln_e).shl_bits(64).div_rem(&ln_f_big);
    let (q_log_big, _) = BigUint::from_u128(ln_g).shl_bits(64).div_rem(&ln_f_big);

    let e_bytes = center.e.to_canonical_bytes();
    let f_bytes = center.f.to_canonical_bytes();
    let g_bytes = center.g.to_canonical_bytes();
    let p_log_bytes = p_log_big.to_be_bytes();
    let q_log_bytes = q_log_big.to_be_bytes();

    let mut ikm_p = Vec::with_capacity(p_log_bytes.len() + e_bytes.len() + f_bytes.len());
    ikm_p.extend_from_slice(&p_log_bytes);
    ikm_p.extend_from_slice(&e_bytes);
    ikm_p.extend_from_slice(&f_bytes);

    let mut ikm_q = Vec::with_capacity(q_log_bytes.len() + g_bytes.len() + f_bytes.len());
    ikm_q.extend_from_slice(&q_log_bytes);
    ikm_q.extend_from_slice(&g_bytes);
    ikm_q.extend_from_slice(&f_bytes);

    let mut p_source = [0u8; 32];
    let mut q_source = [0u8; 32];
    hkdf_sha256(b"spherepass-v1-salt-p", &ikm_p, b"spherepass-v1-key-source-p", &mut p_source);
    hkdf_sha256(b"spherepass-v1-salt-q", &ikm_q, b"spherepass-v1-key-source-q", &mut q_source);

    zeroize_bytes(&mut ikm_p);
    zeroize_bytes(&mut ikm_q);

    KeySources { p_source, q_source }
}

/// Execute Step 1–4 for one participant (4 coprime points -> circumsphere -> `[p_source, q_source]`).
/// Automatically resamples if 4 points happen to be coplanar.
pub fn generate_sphere_key_sources<R: RandomSource>(rng: &mut R) -> Result<KeySources, &'static str> {
    for _ in 0..MAX_SPHERE_ATTEMPTS {
        let pts = [
            sample_coprime_triple(rng)?,
            sample_coprime_triple(rng)?,
            sample_coprime_triple(rng)?,
            sample_coprime_triple(rng)?,
        ];
        if let Some(center) = circumsphere_center(&pts)? {
            return Ok(derive_key_sources_from_center(&center));
        }
    }
    Err("failed to sample non-coplanar sphere points within attempt limit")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rng::ChaChaDrbg;

    #[test]
    fn coplanar_points_detected_safely() {
        // 4 points on plane z = 2
        let pts = [
            Point3D { a: 2, b: 3, c: 2 },
            Point3D { a: 5, b: 7, c: 2 },
            Point3D { a: 11, b: 13, c: 2 },
            Point3D { a: 17, b: 19, c: 2 },
        ];
        assert!(circumsphere_center(&pts).unwrap().is_none());
    }

    #[test]
    fn non_coplanar_sphere_exact_center() {
        // Regular tetrahedron-like points with known exact sphere:
        // (0,0,0), (2,0,0), (0,2,0), (0,0,2) shifted by (10, 20, 30) -> center = (11, 21, 31)
        let pts = [
            Point3D { a: 10, b: 20, c: 30 },
            Point3D { a: 12, b: 20, c: 30 },
            Point3D { a: 10, b: 22, c: 30 },
            Point3D { a: 10, b: 20, c: 32 },
        ];
        let center = circumsphere_center(&pts).unwrap().unwrap();
        assert_eq!(center.e.num, BigInt::from_i64(11));
        assert_eq!(center.e.den, BigUint::one());
        assert_eq!(center.f.num, BigInt::from_i64(21));
        assert_eq!(center.f.den, BigUint::one());
        assert_eq!(center.g.num, BigInt::from_i64(31));
        assert_eq!(center.g.den, BigUint::one());
    }

    #[test]
    fn ln_fixed_matches_known_values() {
        // ln(2) in Q64.64 ≈ 0xb17217f7d1cf79ab
        let val = ln_fixed_q64(&BigUint::from_u64(2), &BigUint::one());
        let expected: u128 = 0xb172_17f7_d1cf_79ab;
        let diff = val.abs_diff(expected);
        assert!(diff < 16, "ln(2) diff too high: {}", diff);

        // ln(e) ≈ 1.0 -> ln(2718281828 / 1000000000) ≈ 2^64
        let e_approx = ln_fixed_q64(&BigUint::from_u64(2718281828), &BigUint::from_u64(1000000000));
        let one_q64 = 1u128 << 64;
        assert!(e_approx.abs_diff(one_q64) < (one_q64 / 100_000_000));
    }

    #[test]
    fn seeded_key_sources_are_deterministic_and_distinct() {
        let mut r1 = ChaChaDrbg::from_seed([7u8; 32]);
        let mut r2 = ChaChaDrbg::from_seed([7u8; 32]);
        let ks1 = generate_sphere_key_sources(&mut r1).unwrap();
        let ks2 = generate_sphere_key_sources(&mut r2).unwrap();
        assert_eq!(ks1.p_source, ks2.p_source);
        assert_eq!(ks1.q_source, ks2.q_source);
        assert_ne!(ks1.p_source, ks1.q_source);
    }
}
