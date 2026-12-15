//! OS-backed CSPRNG and deterministic ChaCha20-based DRBG.

use core::ptr;
use core::sync::atomic::{compiler_fence, Ordering};

/// Zeroize a byte slice securely without being optimized away.
pub fn zeroize_bytes(buf: &mut [u8]) {
    for b in buf.iter_mut() {
        // SAFETY: `b` is a valid aligned mutable reference within `buf`.
        unsafe {
            ptr::write_volatile(b, 0);
        }
    }
    compiler_fence(Ordering::SeqCst);
}

#[cfg(windows)]
mod os_rng {
    #[link(name = "bcrypt")]
    extern "system" {
        fn BCryptGenRandom(
            hAlgorithm: *mut core::ffi::c_void,
            pbBuffer: *mut u8,
            cbBuffer: u32,
            dwFlags: u32,
        ) -> i32;
    }

    const BCRYPT_USE_SYSTEM_PREFERRED_RNG: u32 = 0x0000_0002;

    pub fn fill_bytes(dest: &mut [u8]) -> Result<(), &'static str> {
        if dest.is_empty() {
            return Ok(());
        }
        // Handle buffers larger than u32::MAX in chunks if ever needed.
        for chunk in dest.chunks_mut(u32::MAX as usize) {
            let status = unsafe {
                BCryptGenRandom(
                    ptr::null_mut(),
                    chunk.as_mut_ptr(),
                    chunk.len() as u32,
                    BCRYPT_USE_SYSTEM_PREFERRED_RNG,
                )
            };
            if status < 0 {
                return Err("BCryptGenRandom failed");
            }
        }
        Ok(())
    }

    use core::ptr;
}

#[cfg(not(windows))]
mod os_rng {
    use std::fs::File;
    use std::io::Read;

    pub fn fill_bytes(dest: &mut [u8]) -> Result<(), &'static str> {
        if dest.is_empty() {
            return Ok(());
        }
        let mut f = File::open("/dev/urandom").map_err(|_| "failed to open /dev/urandom")?;
        f.read_exact(dest)
            .map_err(|_| "failed to read from /dev/urandom")?;
        Ok(())
    }
}

/// Fill `dest` with cryptographically secure random bytes from the OS RNG.
pub fn os_random_bytes(dest: &mut [u8]) -> Result<(), &'static str> {
    os_rng::fill_bytes(dest)
}

/// Abstract random byte source used by geometric sampling and padding.
pub trait RandomSource {
    fn fill_bytes(&mut self, dest: &mut [u8]) -> Result<(), &'static str>;

    fn next_u32(&mut self) -> Result<u32, &'static str> {
        let mut buf = [0u8; 4];
        self.fill_bytes(&mut buf)?;
        Ok(u32::from_le_bytes(buf))
    }

    fn next_u64(&mut self) -> Result<u64, &'static str> {
        let mut buf = [0u8; 8];
        self.fill_bytes(&mut buf)?;
        Ok(u64::from_le_bytes(buf))
    }
}

/// Default OS CSPRNG source.
pub struct OsRng;

impl RandomSource for OsRng {
    fn fill_bytes(&mut self, dest: &mut [u8]) -> Result<(), &'static str> {
        os_random_bytes(dest)
    }
}

/// Deterministic ChaCha20-based DRBG for reproducible key generation / testing.
pub struct ChaChaDrbg {
    key: [u8; 32],
    nonce: [u8; 12],
    counter: u32,
    buf: [u8; 64],
    pos: usize,
}

impl ChaChaDrbg {
    pub fn from_seed(seed: [u8; 32]) -> Self {
        Self {
            key: seed,
            nonce: *b"SPHEREPASS01",
            counter: 0,
            buf: [0u8; 64],
            pos: 64,
        }
    }

    fn refill(&mut self) {
        self.buf = crate::aead::chacha20_block(&self.key, self.counter, &self.nonce);
        self.counter = self.counter.wrapping_add(1);
        if self.counter == 0 {
            // Re-key on 32-bit block counter wraparound (~256 GiB).
            let next_key = crate::aead::chacha20_block(&self.key, 0, &self.nonce);
            self.key.copy_from_slice(&next_key[..32]);
            self.nonce[0] = self.nonce[0].wrapping_add(1);
        }
        self.pos = 0;
    }
}

impl Drop for ChaChaDrbg {
    fn drop(&mut self) {
        zeroize_bytes(&mut self.key);
        zeroize_bytes(&mut self.nonce);
        zeroize_bytes(&mut self.buf);
        self.counter = 0;
        self.pos = 0;
    }
}

impl RandomSource for ChaChaDrbg {
    fn fill_bytes(&mut self, dest: &mut [u8]) -> Result<(), &'static str> {
        let mut off = 0;
        while off < dest.len() {
            if self.pos >= 64 {
                self.refill();
            }
            let avail = 64 - self.pos;
            let take = avail.min(dest.len() - off);
            dest[off..off + take].copy_from_slice(&self.buf[self.pos..self.pos + take]);
            self.pos += take;
            off += take;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn os_rng_produces_entropy() {
        let mut a = [0u8; 32];
        let mut b = [0u8; 32];
        os_random_bytes(&mut a).unwrap();
        os_random_bytes(&mut b).unwrap();
        assert_ne!(a, [0u8; 32]);
        assert_ne!(a, b);
    }

    #[test]
    fn drbg_is_deterministic() {
        let mut d1 = ChaChaDrbg::from_seed([0x42u8; 32]);
        let mut d2 = ChaChaDrbg::from_seed([0x42u8; 32]);
        let mut out1 = [0u8; 100];
        let mut out2 = [0u8; 100];
        d1.fill_bytes(&mut out1).unwrap();
        d2.fill_bytes(&mut out2).unwrap();
        assert_eq!(out1, out2);
        assert_ne!(out1, [0u8; 100]);
    }
}
