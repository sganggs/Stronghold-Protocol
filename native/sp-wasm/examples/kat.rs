//! Prints a deterministic handshake vector computed by the *native* reference
//! build of SpherePassCrypto.  The Node test suite embeds the same vector and
//! asserts that the WASM module reproduces it bit-for-bit, proving that the
//! wasm32 arithmetic matches the x86_64 library.
//!
//! Run from native/sp-wasm:
//!   cargo run --release --example kat

use spherepass_crypto::protocol_v2::{
    v2_three_pass_finish, v2_three_pass_init_with_rng, v2_three_pass_peel, v2_three_pass_respond,
    v2_transcript_mac, KeyPairV2,
};
use spherepass_crypto::rng::ChaChaDrbg;

fn hex(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        out.push_str(&format!("{:02x}", byte));
    }
    out
}

fn main() {
    // Fixed inputs mirrored in test/secure/sp-core.test.mjs.
    let client = KeyPairV2::generate_from_seed([0x21; 32]).expect("client keypair");
    let server = KeyPairV2::generate_from_seed([0x43; 32]).expect("server keypair");

    let mut drbg = ChaChaDrbg::from_seed([0x55; 32]);
    let (c1, key_c) =
        v2_three_pass_init_with_rng(&client, &mut drbg).expect("init");
    let c2 = v2_three_pass_respond(&server, &c1).expect("respond");
    let c3 = v2_three_pass_peel(&client, &c2).expect("peel");
    let key_s = v2_three_pass_finish(&server, &c3).expect("finish");

    assert_eq!(key_c, key_s, "native reference sides disagree");

    let mac = v2_transcript_mac(&key_c, &c1, &c2, &c3);

    println!("client_seed={}", hex(&[0x21u8; 32]));
    println!("server_seed={}", hex(&[0x43u8; 32]));
    println!("entropy={}", hex(&[0x55u8; 32]));
    println!("client_fp={}", hex(&client.fingerprint()));
    println!("c1={}", hex(&c1));
    println!("c2={}", hex(&c2));
    println!("c3={}", hex(&c3));
    println!("client_key={}", hex(&key_c));
    println!("server_key={}", hex(&key_s));
    println!("mac={}", hex(&mac));

    // Native x86_64 reference timings for comparison with the wasm numbers
    // printed by test/secure/sp-core.test.mjs.
    use std::time::Instant;
    const ITERS: u32 = 1000;

    let mut t = Instant::now();
    for _ in 0..ITERS {
        let mut drbg = ChaChaDrbg::from_seed([0x55; 32]);
        let _ = v2_three_pass_init_with_rng(&client, &mut drbg).expect("native init");
    }
    let init_us = t.elapsed().as_secs_f64() * 1e6 / f64::from(ITERS);

    t = Instant::now();
    for _ in 0..ITERS {
        let _ = v2_three_pass_respond(&server, &c1).expect("native respond");
    }
    let respond_us = t.elapsed().as_secs_f64() * 1e6 / f64::from(ITERS);

    t = Instant::now();
    for _ in 0..ITERS {
        let _ = v2_three_pass_peel(&client, &c2).expect("native peel");
    }
    let peel_us = t.elapsed().as_secs_f64() * 1e6 / f64::from(ITERS);

    t = Instant::now();
    for _ in 0..ITERS {
        let _ = v2_three_pass_finish(&server, &c3).expect("native finish");
    }
    let finish_us = t.elapsed().as_secs_f64() * 1e6 / f64::from(ITERS);

    println!(
        "native_us init={init_us:.2} respond={respond_us:.2} peel={peel_us:.2} finish={finish_us:.2}"
    );
}
