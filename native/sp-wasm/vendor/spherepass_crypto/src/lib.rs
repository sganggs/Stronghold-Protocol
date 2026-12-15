//! SpherePassCrypto v2.0:
//! - Step 1–4: Geometric-Logarithmic Key Source Extraction
//! - Step 5–6 (v1.0): 2048-bit Safe-Prime Constant-Time Three-Pass Protocol
//! - Step 5–6 (v2.0): <100us Ristretto255 Three-Pass Protocol + AVX2 In-Place AEAD
//! - GPU Acceleration: Dynamic OpenCL Batch Ristretto255 & Chunked ChaCha20-Poly1305

pub mod aead;
pub mod bigint;
pub mod ffi;
pub mod geometry;
pub mod gpu;
pub mod hash;
pub mod params;
pub mod protocol;
pub mod protocol_v2;
pub mod ristretto255;
pub mod rng;

pub use aead::{aead_open, aead_open_in_place, aead_seal, aead_seal_in_place, derive_chunk_nonce};
pub use gpu::{
    gpu_aead_decrypt_chunks, gpu_aead_encrypt_chunks, gpu_device_name, gpu_is_available,
    gpu_v2_batch_finish, gpu_v2_batch_respond,
};
pub use protocol::{
    three_pass_finish, three_pass_init, three_pass_peel, three_pass_respond, transcript_mac,
    KeyPair, BLOCK_SIZE, MAX_THREE_PASS_MSG,
};
pub use protocol_v2::{
    v2_three_pass_finish, v2_three_pass_init, v2_three_pass_peel, v2_three_pass_respond,
    v2_transcript_mac, KeyPairV2, V2_BLOCK_SIZE,
};
pub use rng::{os_random_bytes, ChaChaDrbg, OsRng};
