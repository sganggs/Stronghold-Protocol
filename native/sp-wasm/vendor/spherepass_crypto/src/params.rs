//! Public domain parameters for SpherePassCrypto (2048-bit safe prime modulus P = 2Q + 1).

use std::sync::OnceLock;

use crate::bigint::{BigUint, MontgomeryCtx};

/// Byte length of the 2048-bit prime modulus and Three-Pass ciphertext blocks.
pub const MODULUS_BYTES: usize = 256;

/// Little-endian 64-bit limbs of the 2048-bit safe prime `P = 2Q + 1`.
const PRIME_P_LIMBS: [u64; 32] = [
    0xffffffffffffffff,
    0x15728e5a8aacaa68,
    0x15d2261898fa0510,
    0x3995497cea956ae5,
    0xde2bcbf695581718,
    0xb5c55df06f4c52c9,
    0x9b2783a2ec07a28f,
    0xe39e772c180e8603,
    0x32905e462e36ce3b,
    0xf1746c08ca18217c,
    0x670c354e4abc9804,
    0x9ed529077096966d,
    0x1c62f356208552bb,
    0x83655d23dca3ad96,
    0x69163fa8fd24cf5f,
    0x98da48361c55d39a,
    0xc2007cb8a163bf05,
    0x49286651ece45b3d,
    0xae9f24117c4b1fe6,
    0xee386bfb5a899fa5,
    0x0bff5cb6f406b7ed,
    0xf44c42e9a637ed6b,
    0xe485b576625e7ec6,
    0x4fe1356d6d51c245,
    0x302b0a6df25f1437,
    0xef9519b3cd3a431b,
    0x514a08798e3404dd,
    0x020bbea63b139b22,
    0x29024e088a67cc74,
    0xc4c6628b80dc1cd1,
    0xc90fdaa22168c234,
    0xffffffffffffffff,
];

/// Return the 2048-bit safe prime modulus `P`.
pub fn modulus_p() -> BigUint {
    BigUint {
        limbs: PRIME_P_LIMBS.to_vec(),
    }
}

/// Return `P - 1` (group order of `Z_P^*`).
pub fn modulus_p_minus_1() -> BigUint {
    let mut limbs = PRIME_P_LIMBS.to_vec();
    limbs[0] -= 1;
    BigUint { limbs }
}

/// Cached Montgomery context for the 2048-bit safe prime `P`.
pub fn montgomery_ctx_p() -> &'static MontgomeryCtx {
    static CTX: OnceLock<MontgomeryCtx> = OnceLock::new();
    CTX.get_or_init(|| MontgomeryCtx::new(&modulus_p()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prime_properties() {
        let p = modulus_p();
        let pm1 = modulus_p_minus_1();
        assert_eq!(p.bit_len(), 2048);
        assert_eq!(p.to_be_bytes().len(), MODULUS_BYTES);
        assert_eq!(p.sub_checked(&BigUint::one()).unwrap(), pm1);
        // Fermat test base 2 on P and Q = (P-1)/2
        let two = BigUint::from_u64(2);
        assert_eq!(two.mod_pow(&pm1, &p), BigUint::one());
        let q = pm1.shr_bits(1);
        let qm1 = q.sub_checked(&BigUint::one()).unwrap();
        assert_eq!(two.mod_pow(&qm1, &q), BigUint::one());
    }
}
