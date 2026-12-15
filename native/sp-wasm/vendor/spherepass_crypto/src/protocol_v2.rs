//! Step 5–6 (v2.0): Ultra-Low-Latency (<100 us/step) Ristretto255 Commutative Three-Pass Protocol.
//! Consumes `[p_source, q_source]` from Step 1–4 with 128-bit classic security and 32-byte wire blocks.

use crate::geometry::{generate_sphere_key_sources, KeySources};
use crate::hash::{hkdf_sha256, hmac_sha256};
use crate::ristretto255::{RistrettoPoint, Scalar};
use crate::rng::{zeroize_bytes, ChaChaDrbg, OsRng, RandomSource};

/// Wire block size for v2 Ristretto255 Three-Pass messages (32 bytes = 256 bits).
pub const V2_BLOCK_SIZE: usize = 32;

/// Local v2.0 SpherePass key pair on Ristretto255.
/// `enc_scalar` is derived from `p_source` (sequence 0), `dec_scalar = enc_scalar^-1 mod L`,
/// and `q_source` (sequence 1) provides additive point blinding `(enc_scalar * R, -R)`.
pub struct KeyPairV2 {
    sources: KeySources,
    pub(crate) enc_scalar: Scalar,
    pub(crate) dec_scalar: Scalar,
    pub(crate) blind_add: RistrettoPoint,
    pub(crate) blind_sub: RistrettoPoint,
}

impl KeyPairV2 {
    /// Generate a fresh v2 key pair using the OS CSPRNG (Steps 1–5).
    pub fn generate() -> Result<Self, &'static str> {
        let mut rng = OsRng;
        Self::generate_with_rng(&mut rng)
    }

    /// Generate a deterministic v2 key pair from a 32-byte seed.
    pub fn generate_from_seed(seed: [u8; 32]) -> Result<Self, &'static str> {
        let mut drbg = ChaChaDrbg::from_seed(seed);
        Self::generate_with_rng(&mut drbg)
    }

    pub fn generate_with_rng<R: RandomSource>(rng: &mut R) -> Result<Self, &'static str> {
        let sources = generate_sphere_key_sources(rng)?;
        Self::from_key_sources(sources)
    }

    pub fn from_key_sources(sources: KeySources) -> Result<Self, &'static str> {
        let mut e_wide = [0u8; 64];
        hkdf_sha256(
            b"spherepass-v2-enc-salt",
            &sources.p_source,
            b"spherepass-v2-ristretto-enc",
            &mut e_wide,
        );
        let mut enc_scalar = Scalar::from_bytes_mod_order_wide(&e_wide);
        zeroize_bytes(&mut e_wide);
        if enc_scalar.is_zero() {
            enc_scalar = Scalar::from_u64(3);
        }

        let dec_scalar = enc_scalar
            .invert()
            .ok_or("failed to invert v2 encryption scalar")?;

        // Derive additive blinding point R from q_source (sequence 1)
        let mut r_wide = [0u8; 64];
        hkdf_sha256(
            b"spherepass-v2-dec-salt",
            &sources.q_source,
            b"spherepass-v2-ristretto-blind",
            &mut r_wide,
        );
        let r_point = RistrettoPoint::from_uniform_bytes(&r_wide);
        zeroize_bytes(&mut r_wide);

        let blind_add = r_point.mul_ct(&enc_scalar);
        let blind_sub = r_point.neg();

        Ok(Self {
            sources,
            enc_scalar,
            dec_scalar,
            blind_add,
            blind_sub,
        })
    }

    pub fn key_sources(&self) -> &KeySources {
        &self.sources
    }

    pub fn fingerprint(&self) -> [u8; 32] {
        let mut out = [0u8; 32];
        hkdf_sha256(
            b"spherepass-v2-fp",
            &self.enc_scalar.bytes,
            b"fingerprint",
            &mut out,
        );
        out
    }
}

fn decode_non_identity(bytes: &[u8; 32]) -> Result<RistrettoPoint, &'static str> {
    let pt = RistrettoPoint::decode(bytes).ok_or("invalid Ristretto255 point encoding")?;
    if pt.is_identity() {
        return Err("identity Ristretto255 point rejected");
    }
    Ok(pt)
}

fn derive_session_key(point: &RistrettoPoint) -> [u8; 32] {
    let mut pt_bytes = point.encode();
    let mut key = [0u8; 32];
    hkdf_sha256(
        b"spherepass-v2-session-salt",
        &pt_bytes,
        b"spherepass-v2-session-key",
        &mut key,
    );
    zeroize_bytes(&mut pt_bytes);
    key
}

/// Blinded decryption scalar multiplication: `d * (X + e*R) - R = d * X`.
#[inline]
pub(crate) fn blinded_scalar_dec(kp: &KeyPairV2, x: &RistrettoPoint) -> RistrettoPoint {
    x.add(&kp.blind_add).mul_ct(&kp.dec_scalar).add(&kp.blind_sub)
}

/// Three-Pass v2 Step 1 (Sender):
/// Samples a random group element `M`, derives a 32-byte session key `K`, and returns `(C1, K)`
/// where `C1 = enc_sender * M` (32 bytes).
pub fn v2_three_pass_init(sender: &KeyPairV2) -> Result<([u8; 32], [u8; 32]), &'static str> {
    let mut rng = OsRng;
    v2_three_pass_init_with_rng(sender, &mut rng)
}

pub fn v2_three_pass_init_with_rng<R: RandomSource>(
    sender: &KeyPairV2,
    rng: &mut R,
) -> Result<([u8; 32], [u8; 32]), &'static str> {
    let mut wide = [0u8; 64];
    for _ in 0..8 {
        rng.fill_bytes(&mut wide)?;
        let m = RistrettoPoint::from_uniform_bytes(&wide);
        if !m.is_identity() {
            zeroize_bytes(&mut wide);
            let session_key = derive_session_key(&m);
            let c1 = m.mul_ct(&sender.enc_scalar).encode();
            return Ok((c1, session_key));
        }
    }
    zeroize_bytes(&mut wide);
    Err("failed to sample non-identity Ristretto255 point")
}

/// Three-Pass v2 Step 2 (Receiver): `C2 = enc_receiver * C1`.
pub fn v2_three_pass_respond(
    receiver: &KeyPairV2,
    c1: &[u8; 32],
) -> Result<[u8; 32], &'static str> {
    let p1 = decode_non_identity(c1)?;
    Ok(p1.mul_ct(&receiver.enc_scalar).encode())
}

/// Three-Pass v2 Step 3 (Sender): `C3 = dec_sender * C2` (using `q_source` blinding).
pub fn v2_three_pass_peel(sender: &KeyPairV2, c2: &[u8; 32]) -> Result<[u8; 32], &'static str> {
    let p2 = decode_non_identity(c2)?;
    Ok(blinded_scalar_dec(sender, &p2).encode())
}

/// Three-Pass v2 Step 4 (Receiver): recover `M = dec_receiver * C3` and derive 32-byte `session_key`.
pub fn v2_three_pass_finish(
    receiver: &KeyPairV2,
    c3: &[u8; 32],
) -> Result<[u8; 32], &'static str> {
    let p3 = decode_non_identity(c3)?;
    let m = blinded_scalar_dec(receiver, &p3);
    Ok(derive_session_key(&m))
}

/// Compute 32-byte HMAC-SHA256 over the v2 Three-Pass transcript `(c1 || c2 || c3)`.
pub fn v2_transcript_mac(
    auth_key: &[u8],
    c1: &[u8; 32],
    c2: &[u8; 32],
    c3: &[u8; 32],
) -> [u8; 32] {
    let mut msg = [0u8; 27 + 96];
    msg[..27].copy_from_slice(b"spherepass-v2-transcript-01");
    msg[27..59].copy_from_slice(c1);
    msg[59..91].copy_from_slice(c2);
    msg[91..123].copy_from_slice(c3);
    hmac_sha256(auth_key, &msg)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::aead::{aead_open_in_place, aead_seal_in_place};

    #[test]
    fn v2_three_pass_roundtrip_and_aead() {
        let client = KeyPairV2::generate_from_seed([0x21; 32]).unwrap();
        let server = KeyPairV2::generate_from_seed([0x43; 32]).unwrap();

        let (c1, key_c) = v2_three_pass_init(&client).unwrap();
        let c2 = v2_three_pass_respond(&server, &c1).unwrap();
        let c3 = v2_three_pass_peel(&client, &c2).unwrap();
        let key_s = v2_three_pass_finish(&server, &c3).unwrap();
        assert_eq!(key_c, key_s);

        let mut buf = b"Ristretto255 + in-place AEAD payload!".to_vec();
        let orig = buf.clone();
        let nonce = [0x09u8; 12];
        let tag = aead_seal_in_place(&key_c, &nonce, b"v2-aad", &mut buf);
        aead_open_in_place(&key_s, &nonce, b"v2-aad", &mut buf, &tag).unwrap();
        assert_eq!(buf, orig);

        // Reject identity point
        assert!(v2_three_pass_respond(&server, &[0u8; 32]).is_err());
    }
}
