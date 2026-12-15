//! Step 5–6: Scheme A Commutative Three-Pass Protocol with Randomized OAEP-like Padding
//! and Hybrid ChaCha20-Poly1305 AEAD Channel.

use crate::bigint::{zeroize_limbs, BigUint};
use crate::geometry::{generate_sphere_key_sources, KeySources};
use crate::hash::{ct_eq, hkdf_sha256, hmac_sha256, mgf1_sha256, Sha256};
use crate::params::{modulus_p, modulus_p_minus_1, montgomery_ctx_p, MODULUS_BYTES};
use crate::rng::{zeroize_bytes, ChaChaDrbg, OsRng, RandomSource};

/// Maximum plaintext bytes transferable directly in a single Three-Pass block.
pub const MAX_THREE_PASS_MSG: usize = 189;
/// Fixed byte size of a Three-Pass ciphertext block (2048 bits).
pub const BLOCK_SIZE: usize = MODULUS_BYTES;

const ENC_EXP_BYTES: usize = 32; // 256-bit encryption exponent (128-bit DLP security, ~10x faster Pass 1/2)
const ENC_EXP_BITS: usize = 256;
const DEC_EXP_BITS: usize = 2048;

const OAEP_LABEL: &[u8] = b"spherepass-v1-oaep-label";
const DB_LEN: usize = BLOCK_SIZE - 1 - 32; // 223 bytes: 32 lHash + 2 len + 189 max payload

/// A participant's local SpherePass key pair derived from `[p_source, q_source]`.
/// Neither Client nor Server ever transmits or shares this key pair.
pub struct KeyPair {
    sources: KeySources,
    enc_exp: BigUint,
    dec_exp: BigUint,
    blind_mul: BigUint,
    blind_inv: BigUint,
}

impl Drop for KeyPair {
    fn drop(&mut self) {
        zeroize_limbs(&mut self.enc_exp.limbs);
        zeroize_limbs(&mut self.dec_exp.limbs);
        zeroize_limbs(&mut self.blind_mul.limbs);
        zeroize_limbs(&mut self.blind_inv.limbs);
    }
}

impl KeyPair {
    /// Generate a fresh key pair using the OS CSPRNG (Steps 1–5).
    pub fn generate() -> Result<Self, &'static str> {
        let mut rng = OsRng;
        Self::generate_with_rng(&mut rng)
    }

    /// Generate a deterministic key pair from a 32-byte seed (useful for tests/audits).
    pub fn generate_from_seed(seed: [u8; 32]) -> Result<Self, &'static str> {
        let mut drbg = ChaChaDrbg::from_seed(seed);
        Self::generate_with_rng(&mut drbg)
    }

    /// Generate a key pair using a custom `RandomSource`.
    pub fn generate_with_rng<R: RandomSource>(rng: &mut R) -> Result<Self, &'static str> {
        let sources = generate_sphere_key_sources(rng)?;
        Self::from_key_sources(sources)
    }

    /// Step 6 Key Derivation from `[p_source, q_source]`:
    /// - `enc_exp` is a 256-bit odd integer derived from `p_source` with `gcd(enc_exp, P - 1) == 1`.
    /// - `dec_exp = enc_exp^-1 mod (P - 1)` (exact 2048-bit inverse, no bloat).
    /// - `q_source` derives a 2048-bit multiplicative base blinding pair `(r^E mod P, r^-1 mod P)`.
    pub fn from_key_sources(sources: KeySources) -> Result<Self, &'static str> {
        let p = modulus_p();
        let pm1 = modulus_p_minus_1();
        let ctx_p = montgomery_ctx_p();

        // Derive 256-bit candidate for encryption exponent E from p_source
        let mut e_buf = [0u8; ENC_EXP_BYTES];
        hkdf_sha256(
            b"spherepass-v1-enc-salt",
            &sources.p_source,
            b"spherepass-v1-enc-exp-256",
            &mut e_buf,
        );
        // Set bit 255 and bit 0 to 1 so E is strictly 256-bit odd
        e_buf[0] |= 0x80;
        e_buf[ENC_EXP_BYTES - 1] |= 0x01;
        let mut enc_exp = BigUint::from_be_bytes(&e_buf);
        zeroize_bytes(&mut e_buf);

        let two = BigUint::from_u64(2);
        while !BigUint::gcd(&enc_exp, &pm1).is_one() {
            enc_exp = enc_exp.add(&two);
            if enc_exp.bit_len() > ENC_EXP_BITS {
                enc_exp = BigUint::from_u64(3);
                enc_exp.set_bit(ENC_EXP_BITS - 1);
            }
        }

        let dec_exp = BigUint::mod_inv(&enc_exp, &pm1)
            .ok_or("failed to compute modular inverse for encryption exponent")?;

        // Derive 2048-bit base blinding factor r in [2, P - 2] from q_source (sequence 1)
        let mut r_buf = [0u8; MODULUS_BYTES];
        hkdf_sha256(
            b"spherepass-v1-dec-salt",
            &sources.q_source,
            b"spherepass-v1-dec-blind-base",
            &mut r_buf,
        );
        r_buf[0] &= 0x7f; // strictly < P / 2 < P - 1
        let mut r = BigUint::from_be_bytes(&r_buf);
        zeroize_bytes(&mut r_buf);
        if r <= BigUint::one() {
            r = BigUint::from_u64(3);
        }

        let blind_mul = ctx_p.mod_pow_ct(&r, &enc_exp, ENC_EXP_BITS);
        let blind_inv =
            BigUint::mod_inv(&r, &p).ok_or("failed to compute blinding base modular inverse")?;
        zeroize_limbs(&mut r.limbs);

        Ok(Self {
            sources,
            enc_exp,
            dec_exp,
            blind_mul,
            blind_inv,
        })
    }

    /// Public non-secret fingerprint (`SHA-256` of domain tag + `enc_exp` public representation).
    /// Note: in Three-Pass Protocol this is only for local identification / logging, not transmitted unless desired.
    pub fn fingerprint(&self) -> [u8; 32] {
        let mut h = Sha256::new();
        h.update(b"spherepass-v1-key-fingerprint");
        h.update(&self.enc_exp.to_be_bytes());
        h.finalize()
    }

    /// Access the underlying Step 4 `[p_source, q_source]`.
    pub fn key_sources(&self) -> &KeySources {
        &self.sources
    }
}

/// Apply randomized OAEP-like padding to `msg` (len <= 189) producing a 256-byte block `< P`.
fn oaep_encode<R: RandomSource>(msg: &[u8], rng: &mut R) -> Result<[u8; BLOCK_SIZE], &'static str> {
    if msg.len() > MAX_THREE_PASS_MSG {
        return Err("message exceeds MAX_THREE_PASS_MSG (189 bytes)");
    }
    let l_hash = Sha256::digest(OAEP_LABEL);

    let mut db = [0u8; DB_LEN];
    db[..32].copy_from_slice(&l_hash);
    let len_bytes = (msg.len() as u16).to_be_bytes();
    db[32..34].copy_from_slice(&len_bytes);
    db[34..34 + msg.len()].copy_from_slice(msg);
    // Remaining bytes in db[34 + msg.len()..] are already 0x00.

    let p = modulus_p();
    let p_minus_1 = modulus_p_minus_1();

    for _ in 0..16 {
        let mut seed = [0u8; 32];
        rng.fill_bytes(&mut seed)?;

        let db_mask = mgf1_sha256(&seed, DB_LEN);
        let mut masked_db = [0u8; DB_LEN];
        for i in 0..DB_LEN {
            masked_db[i] = db[i] ^ db_mask[i];
        }

        let seed_mask = mgf1_sha256(&masked_db, 32);
        let mut masked_seed = [0u8; 32];
        for i in 0..32 {
            masked_seed[i] = seed[i] ^ seed_mask[i];
        }
        zeroize_bytes(&mut seed);

        let mut em = [0u8; BLOCK_SIZE];
        em[0] = 0x00;
        em[1..33].copy_from_slice(&masked_seed);
        em[33..BLOCK_SIZE].copy_from_slice(&masked_db);

        let m_int = BigUint::from_be_bytes(&em);
        if m_int > BigUint::one() && m_int < p_minus_1 && m_int < p {
            zeroize_bytes(&mut db);
            return Ok(em);
        }
    }

    zeroize_bytes(&mut db);
    Err("failed to encode valid group element")
}

#[inline(always)]
fn ct_eq_u8(a: u8, b: u8) -> u8 {
    let x = a ^ b;
    let nz = ((x as u16).wrapping_neg() >> 8) as u8;
    1 ^ (nz & 1)
}

#[inline(always)]
fn ct_le_u16_usize(a: usize, b: usize) -> u8 {
    let diff = (b as u64).wrapping_sub(a as u64);
    1 ^ ((diff >> 63) as u8)
}

#[inline(always)]
fn ct_ge_mask_u8(i: usize, len: usize) -> u8 {
    let diff = (i as u64).wrapping_sub(len as u64);
    let lt_bit = (diff >> 63) as u8;
    let ge_bit = 1 ^ lt_bit;
    0u8.wrapping_sub(ge_bit)
}

/// Remove OAEP-like padding and verify label hash and length/padding integrity in constant time.
fn oaep_decode(em: &[u8; BLOCK_SIZE]) -> Result<Vec<u8>, &'static str> {
    let lead_ok = ct_eq_u8(em[0], 0x00);

    let masked_seed = &em[1..33];
    let masked_db = &em[33..BLOCK_SIZE];

    let seed_mask = mgf1_sha256(masked_db, 32);
    let mut seed = [0u8; 32];
    for i in 0..32 {
        seed[i] = masked_seed[i] ^ seed_mask[i];
    }

    let db_mask = mgf1_sha256(&seed, DB_LEN);
    zeroize_bytes(&mut seed);

    let mut db = [0u8; DB_LEN];
    for i in 0..DB_LEN {
        db[i] = masked_db[i] ^ db_mask[i];
    }

    let expected_l_hash = Sha256::digest(OAEP_LABEL);
    let lhash_ok = ct_eq(&db[..32], &expected_l_hash) as u8;

    let msg_len = u16::from_be_bytes([db[32], db[33]]) as usize;
    let len_ok = ct_le_u16_usize(msg_len, MAX_THREE_PASS_MSG);

    // Always scan the entire 189-byte payload/padding region without early exit
    let mut pad_bad: u8 = 0;
    for i in 0..MAX_THREE_PASS_MSG {
        let is_pad = ct_ge_mask_u8(i, msg_len);
        pad_bad |= db[34 + i] & is_pad;
    }

    let ok = lead_ok & lhash_ok & len_ok & ct_eq_u8(pad_bad, 0);
    if ok == 0 {
        zeroize_bytes(&mut db);
        return Err("decryption or padding verification failed");
    }

    let out = db[34..34 + msg_len].to_vec();
    zeroize_bytes(&mut db);
    Ok(out)
}

fn parse_valid_block(block: &[u8; BLOCK_SIZE]) -> Result<BigUint, &'static str> {
    let pm1 = modulus_p_minus_1();
    let x = BigUint::from_be_bytes(block);
    if x <= BigUint::one() || x >= pm1 {
        return Err("invalid group element (must satisfy 1 < x < P - 1)");
    }
    Ok(x)
}

/// Three-Pass Step 1 (Sender): Pad `plaintext` (<= 189 bytes) and encrypt with sender's `enc_exp`:
/// `C1 = Pad(M)^E_sender mod P`.
pub fn three_pass_init(sender: &KeyPair, plaintext: &[u8]) -> Result<[u8; BLOCK_SIZE], &'static str> {
    let mut rng = OsRng;
    three_pass_init_with_rng(sender, plaintext, &mut rng)
}

/// Deterministic/custom-RNG variant of `three_pass_init`.
pub fn three_pass_init_with_rng<R: RandomSource>(
    sender: &KeyPair,
    plaintext: &[u8],
    rng: &mut R,
) -> Result<[u8; BLOCK_SIZE], &'static str> {
    let mut em = oaep_encode(plaintext, rng)?;
    let mut m = BigUint::from_be_bytes(&em);
    zeroize_bytes(&mut em);

    let c1 = montgomery_ctx_p().mod_pow_ct(&m, &sender.enc_exp, ENC_EXP_BITS);
    zeroize_limbs(&mut m.limbs);
    let bytes = c1.to_be_bytes_padded(BLOCK_SIZE)?;
    Ok(bytes.try_into().unwrap())
}

/// Three-Pass Step 2 (Receiver): Apply receiver's encryption layer:
/// `C2 = C1^E_receiver mod P`.
pub fn three_pass_respond(
    receiver: &KeyPair,
    c1: &[u8; BLOCK_SIZE],
) -> Result<[u8; BLOCK_SIZE], &'static str> {
    let x = parse_valid_block(c1)?;
    let c2 = montgomery_ctx_p().mod_pow_ct(&x, &receiver.enc_exp, ENC_EXP_BITS);
    let bytes = c2.to_be_bytes_padded(BLOCK_SIZE)?;
    Ok(bytes.try_into().unwrap())
}

/// Blinded constant-time decryption `x^dec_exp mod P` using `q_source`-derived `(r^E, r^-1)`.
fn blinded_dec_pow(kp: &KeyPair, x: &BigUint) -> BigUint {
    let ctx = montgomery_ctx_p();
    let mut x_blind = ctx.mul(x, &kp.blind_mul);
    let mut y_blind = ctx.mod_pow_ct(&x_blind, &kp.dec_exp, DEC_EXP_BITS);
    zeroize_limbs(&mut x_blind.limbs);
    let y = ctx.mul(&y_blind, &kp.blind_inv);
    zeroize_limbs(&mut y_blind.limbs);
    y
}

/// Three-Pass Step 3 (Sender): Peel sender's encryption layer using `dec_exp`:
/// `C3 = C2^D_sender mod P ≡ Pad(M)^E_receiver mod P`.
pub fn three_pass_peel(
    sender: &KeyPair,
    c2: &[u8; BLOCK_SIZE],
) -> Result<[u8; BLOCK_SIZE], &'static str> {
    let x = parse_valid_block(c2)?;
    let c3 = blinded_dec_pow(sender, &x);
    let bytes = c3.to_be_bytes_padded(BLOCK_SIZE)?;
    Ok(bytes.try_into().unwrap())
}

/// Three-Pass Step 4 (Receiver): Peel receiver's encryption layer and unpad/verify:
/// `Pad(M) = C3^D_receiver mod P -> plaintext`.
pub fn three_pass_finish(
    receiver: &KeyPair,
    c3: &[u8; BLOCK_SIZE],
) -> Result<Vec<u8>, &'static str> {
    let x = parse_valid_block(c3)?;
    let mut m = blinded_dec_pow(receiver, &x);
    let mut bytes = m.to_be_bytes_padded(BLOCK_SIZE)?;
    zeroize_limbs(&mut m.limbs);
    let block: [u8; BLOCK_SIZE] = bytes.as_slice().try_into().unwrap();
    zeroize_bytes(&mut bytes);
    oaep_decode(&block)
}

/// Compute a 32-byte HMAC-SHA256 transcript tag binding `(c1, c2, c3)` to a pre-shared/out-of-band auth key
/// to prevent unauthenticated man-in-the-middle attacks on the Three-Pass channel.
pub fn transcript_mac(
    auth_key: &[u8],
    c1: &[u8; BLOCK_SIZE],
    c2: &[u8; BLOCK_SIZE],
    c3: &[u8; BLOCK_SIZE],
) -> [u8; 32] {
    let mut msg = Vec::with_capacity(24 + BLOCK_SIZE * 3);
    msg.extend_from_slice(b"spherepass-v1-transcript");
    msg.extend_from_slice(c1);
    msg.extend_from_slice(c2);
    msg.extend_from_slice(c3);
    hmac_sha256(auth_key, &msg)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::aead::{aead_open, aead_seal};

    #[test]
    fn oaep_roundtrip_and_tamper_rejection() {
        let mut rng = ChaChaDrbg::from_seed([0x11; 32]);
        let msg = b"32-byte-session-key-material-001";
        let em1 = oaep_encode(msg, &mut rng).unwrap();
        let em2 = oaep_encode(msg, &mut rng).unwrap();
        assert_ne!(em1, em2, "randomized padding must be non-deterministic");
        assert_eq!(oaep_decode(&em1).unwrap(), msg);

        // Corrupt payload/lHash byte
        let mut bad = em1;
        bad[40] ^= 0x01;
        assert!(oaep_decode(&bad).is_err());

        // Corrupt leading byte
        let mut bad_lead = em1;
        bad_lead[0] = 0x01;
        assert!(oaep_decode(&bad_lead).is_err());

        // Craft invalid msg_len = 0xFFFF in masked_db (tests constant-time length rejection)
        let mut bad_len = em1;
        let seed_mask = mgf1_sha256(&bad_len[33..], 32);
        let mut seed = [0u8; 32];
        for i in 0..32 {
            seed[i] = bad_len[1 + i] ^ seed_mask[i];
        }
        let db_mask = mgf1_sha256(&seed, DB_LEN);
        let mut db = [0u8; DB_LEN];
        for i in 0..DB_LEN {
            db[i] = bad_len[33 + i] ^ db_mask[i];
        }
        db[32] = 0xFF;
        db[33] = 0xFF;
        let mut new_masked_db = [0u8; DB_LEN];
        for i in 0..DB_LEN {
            new_masked_db[i] = db[i] ^ db_mask[i];
        }
        let new_seed_mask = mgf1_sha256(&new_masked_db, 32);
        for i in 0..32 {
            bad_len[1 + i] = seed[i] ^ new_seed_mask[i];
        }
        bad_len[33..].copy_from_slice(&new_masked_db);
        assert!(oaep_decode(&bad_len).is_err());
    }

    #[test]
    fn bidirectional_three_pass_and_hybrid_aead() {
        let client = KeyPair::generate_from_seed([0xAA; 32]).unwrap();
        let server = KeyPair::generate_from_seed([0xBB; 32]).unwrap();

        // Client -> Server session key exchange
        let session_key_c2s = [0x5Au8; 32];
        let c1 = three_pass_init(&client, &session_key_c2s).unwrap();
        let c2 = three_pass_respond(&server, &c1).unwrap();
        let c3 = three_pass_peel(&client, &c2).unwrap();
        let recovered = three_pass_finish(&server, &c3).unwrap();
        assert_eq!(recovered, session_key_c2s.to_vec());

        // Hybrid AEAD over recovered session key
        let recovered_key: [u8; 32] = recovered.try_into().unwrap();
        let nonce = [0x01u8; 12];
        let aad = b"client->server:frame1";
        let payload = b"Hello Server! Encrypted with SpherePass Scheme A + ChaCha20-Poly1305.";
        let (ct, tag) = aead_seal(&recovered_key, &nonce, aad, payload);
        let pt = aead_open(&recovered_key, &nonce, aad, &ct, &tag).unwrap();
        assert_eq!(pt, payload);

        // Server -> Client symmetry
        let session_key_s2c = [0x77u8; 32];
        let s1 = three_pass_init(&server, &session_key_s2c).unwrap();
        let s2 = three_pass_respond(&client, &s1).unwrap();
        let s3 = three_pass_peel(&server, &s2).unwrap();
        let recovered_s2c = three_pass_finish(&client, &s3).unwrap();
        assert_eq!(recovered_s2c, session_key_s2c.to_vec());

        // Tamper C3 -> must fail padding verification
        let mut tampered_c3 = c3;
        tampered_c3[100] ^= 0xFF;
        assert!(three_pass_finish(&server, &tampered_c3).is_err());

        // Transcript MAC binding
        let auth_key = b"pre-shared-identity-mac-key";
        let mac1 = transcript_mac(auth_key, &c1, &c2, &c3);
        let mac2 = transcript_mac(auth_key, &c1, &c2, &tampered_c3);
        assert_ne!(mac1, mac2);
    }

    #[test]
    fn reject_trivial_group_elements() {
        let server = KeyPair::generate_from_seed([0xCC; 32]).unwrap();
        let zero = [0u8; BLOCK_SIZE];
        let mut one = [0u8; BLOCK_SIZE];
        one[BLOCK_SIZE - 1] = 1;
        let pm1 = modulus_p_minus_1().to_be_bytes_padded(BLOCK_SIZE).unwrap();
        let pm1_arr: [u8; BLOCK_SIZE] = pm1.try_into().unwrap();

        assert!(three_pass_respond(&server, &zero).is_err());
        assert!(three_pass_respond(&server, &one).is_err());
        assert!(three_pass_respond(&server, &pm1_arr).is_err());
    }
}
