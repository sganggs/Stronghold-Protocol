#pragma once

#include <array>
#include <cstdint>
#include <cstring>
#include <string>
#include <vector>

namespace wfp {

/// 32-byte (4 x 64-bit) derived array held by the client in place of secret keys.
using DerivArray = std::array<uint64_t, 4>;
using Bytes32 = std::array<uint8_t, 32>;
using Bytes16 = std::array<uint8_t, 16>;
using Bytes12 = std::array<uint8_t, 12>;
using Bytes8 = std::array<uint8_t, 8>;
using Bytes4 = std::array<uint8_t, 4>;

enum class PaddingProfile : uint8_t {
    Off = 0,
    Bulk = 1,
    Balanced = 2,
    Interactive = 3,
};

inline double padding_k(PaddingProfile p) {
    switch (p) {
        case PaddingProfile::Off: return 0.0;
        case PaddingProfile::Bulk: return 0.08;
        case PaddingProfile::Balanced: return 0.25;
        case PaddingProfile::Interactive: return 0.80;
    }
    return 0.25;
}

inline const char* padding_name(PaddingProfile p) {
    switch (p) {
        case PaddingProfile::Off: return "off";
        case PaddingProfile::Bulk: return "bulk";
        case PaddingProfile::Balanced: return "balanced";
        case PaddingProfile::Interactive: return "interactive";
    }
    return "balanced";
}

PaddingProfile parse_padding_profile(const std::string& s);

/// Fail-closed OS CSPRNG: throws std::runtime_error on entropy failure.
void csprng_bytes(uint8_t* out, size_t len);
uint64_t csprng_u64();
uint64_t csprng_range(uint64_t min_val, uint64_t max_val_inclusive);
uint64_t now_unix_secs();

void secure_zero(void* ptr, size_t len);
bool ct_equal(const uint8_t* a, const uint8_t* b, size_t len);

template <size_t N>
struct SecretArray {
    std::array<uint8_t, N> bytes{};
    SecretArray() = default;
    explicit SecretArray(const std::array<uint8_t, N>& b) : bytes(b) {}
    ~SecretArray() { secure_zero(bytes.data(), bytes.size()); }
    SecretArray(const SecretArray&) = default;
    SecretArray& operator=(const SecretArray& other) {
        if (this != &other) {
            secure_zero(bytes.data(), bytes.size());
            bytes = other.bytes;
        }
        return *this;
    }
    SecretArray(SecretArray&& other) noexcept : bytes(other.bytes) {
        secure_zero(other.bytes.data(), other.bytes.size());
    }
    SecretArray& operator=(SecretArray&& other) noexcept {
        if (this != &other) {
            secure_zero(bytes.data(), bytes.size());
            bytes = other.bytes;
            secure_zero(other.bytes.data(), other.bytes.size());
        }
        return *this;
    }
};

using ServiceKey = SecretArray<32>;

// Hash, MAC, KDF primitives
Bytes32 sha256(const uint8_t* data, size_t len);
Bytes32 hmac_sha256(const uint8_t* key, size_t key_len, const uint8_t* data, size_t data_len);
Bytes32 hkdf_extract(const uint8_t* salt, size_t salt_len, const uint8_t* ikm, size_t ikm_len);
void hkdf_expand(const uint8_t* prk, size_t prk_len, const uint8_t* info, size_t info_len, uint8_t* out, size_t out_len);
Bytes32 blake2s_256(const uint8_t* data, size_t len);
Bytes32 blake2s_256_keyed(const uint8_t* key, size_t key_len, const uint8_t* data, size_t len);

std::string to_hex(const uint8_t* data, size_t len);
bool from_hex(const std::string& hex_str, uint8_t* out, size_t expected_len);
std::string redact_lc(const Bytes16& lc);

// Hardware-accelerated AES-256 + AES-256-GCM (AES-NI + PCLMULQDQ on x86-64, constant-time portable fallback)
struct Aes256Schedule {
    alignas(16) uint8_t round_keys[15][16]{};
    bool has_aesni = false;

    Aes256Schedule() = default;
    explicit Aes256Schedule(const uint8_t key[32], bool force_portable = false);
    ~Aes256Schedule();

    Aes256Schedule(const Aes256Schedule&) = delete;
    Aes256Schedule& operator=(const Aes256Schedule&) = delete;
    Aes256Schedule(Aes256Schedule&& other) noexcept;
    Aes256Schedule& operator=(Aes256Schedule&& other) noexcept;

    void encrypt_block(const uint8_t in[16], uint8_t out[16]) const;
    void ctr_xor(const uint8_t nonce[12], uint32_t initial_ctr, uint8_t* buf, size_t len) const;
};

struct Aes256GcmKey {
    Aes256Schedule aes;
    alignas(16) uint8_t h_be[16]{};
    alignas(16) uint8_t h_rev[16]{};
    alignas(16) uint8_t h_pow_rev[4][16]{}; // Precomputed H^1..H^4 in reversed GHASH domain for 4-block aggregated PCLMULQDQ
    bool has_pclmul = false;

    Aes256GcmKey() = default;
    explicit Aes256GcmKey(const uint8_t key[32], bool force_portable = false);
    ~Aes256GcmKey();

    Aes256GcmKey(const Aes256GcmKey&) = delete;
    Aes256GcmKey& operator=(const Aes256GcmKey&) = delete;
    Aes256GcmKey(Aes256GcmKey&& other) noexcept;
    Aes256GcmKey& operator=(Aes256GcmKey&& other) noexcept;

    void seal_detached(const uint8_t nonce[12],
                       const uint8_t* aad, size_t aad_len,
                       uint8_t* buf, size_t len,
                       uint8_t out_tag[16]) const;

    bool open_detached(const uint8_t nonce[12],
                       const uint8_t* aad, size_t aad_len,
                       uint8_t* buf, size_t len,
                       const uint8_t tag[16]) const;
};

// Serialization helpers for DerivArray (4 x 64-bit LE)
inline void deriv_to_bytes(const DerivArray& d, uint8_t out[32]) {
    for (size_t i = 0; i < 4; ++i) {
        uint64_t v = d[i];
        for (size_t b = 0; b < 8; ++b) {
            out[i * 8 + b] = static_cast<uint8_t>((v >> (b * 8)) & 0xFF);
        }
    }
}

inline DerivArray bytes_to_deriv(const uint8_t in[32]) {
    DerivArray d{};
    for (size_t i = 0; i < 4; ++i) {
        uint64_t v = 0;
        for (size_t b = 0; b < 8; ++b) {
            v |= static_cast<uint64_t>(in[i * 8 + b]) << (b * 8);
        }
        d[i] = v;
    }
    return d;
}

/// Issued offline by server for a client: lanes[0..1] random seed, lanes[2..3] HMAC-authenticated by ServiceKey.
DerivArray issue_deriv_array(const ServiceKey& service_key, uint64_t client_id);

/// Server-side verification: compares embedded DerivArray against ServiceKey in constant time.
bool verify_deriv_array(const DerivArray& deriv, uint64_t client_id, const ServiceKey& service_key);

/// Stateless authenticated session-resume ticket helpers (M4).
Bytes16 issue_lc_ticket(const ServiceKey& service_key, uint64_t client_id);
bool verify_lc_ticket(const Bytes16& lc, uint64_t client_id, const ServiceKey& service_key);

/// Standard AES-256-CTR + Keyed-BLAKE2s-256 primitives for handshake/wire framing (replaces weak ARX/unkeyed MAC).
void client_deriv_keystream(const DerivArray& deriv, const Bytes16& lc_or_salt, uint64_t ctr, uint8_t* buf, size_t len);
void client_deriv_tag_and_mask(const DerivArray& deriv, uint64_t ctr, Bytes4& out_ctag, uint16_t& out_lmask);
Bytes4 client_deriv_chk(const DerivArray& deriv, uint64_t ctr, const Bytes4& code);
Bytes16 client_deriv_mac(const DerivArray& deriv, const uint8_t* aad, size_t aad_len, const uint8_t* payload, size_t payload_len);

/// End-to-end directional AEAD + header PRF + AF key state (supports independent TX/RX epoch ratchets).
struct DirectionalCellKeys {
    Aes256GcmKey gcm;
    Aes256Schedule ctag_ecb;
    SecretArray<32> af_key;
    SecretArray<32> ratchet_secret;
    Bytes4 code{};

    DirectionalCellKeys() = default;
    ~DirectionalCellKeys() = default;
    DirectionalCellKeys(const DirectionalCellKeys&) = delete;
    DirectionalCellKeys& operator=(const DirectionalCellKeys&) = delete;
    DirectionalCellKeys(DirectionalCellKeys&&) noexcept = default;
    DirectionalCellKeys& operator=(DirectionalCellKeys&&) noexcept = default;

    void fast_ctag_and_mask(uint64_t domain_ctr, Bytes4& out_ctag, uint16_t& out_lmask, Bytes4* out_dchk = nullptr) const;
    Bytes8 compute_af(uint8_t flags_val, uint16_t sid, uint64_t ctr, const uint8_t* body, size_t body_len) const;
};

DirectionalCellKeys derive_directional_keys(const DerivArray& deriv,
                                            const Bytes16& salt1,
                                            const Bytes16& salt2,
                                            const Bytes16& lc,
                                            const Bytes32& km,
                                            const Bytes8& client_code,
                                            bool is_c2s);

DirectionalCellKeys ratchet_directional_keys(const DirectionalCellKeys& prev,
                                             const Bytes32& new_km,
                                             uint32_t next_epoch);

/// Server-side session keys derived by combining verified DerivArray + ServiceKey.
struct ServerSessionKeys {
    Aes256GcmKey vk_c2s;
    Aes256GcmKey vk_s2c;
    Aes256Schedule ctag_ecb_c2s;
    Aes256Schedule ctag_ecb_s2c;
    Bytes32 af_key{};
    Bytes4 code_c2s{};
    Bytes4 code_s2c{};

    ServerSessionKeys() = default;
    ~ServerSessionKeys();
    ServerSessionKeys(const ServerSessionKeys&) = delete;
    ServerSessionKeys& operator=(const ServerSessionKeys&) = delete;
    ServerSessionKeys(ServerSessionKeys&& other) noexcept;
    ServerSessionKeys& operator=(ServerSessionKeys&& other) noexcept;

    void fast_ctag_and_mask(uint8_t dir, uint64_t ctr, Bytes4& out_ctag, uint16_t& out_lmask) const;
    Bytes8 compute_af(uint8_t flags, const Bytes4& code, uint16_t sid, uint64_t ctr, const uint8_t* body, size_t body_len) const;
};

/// Server-only: combines verified DerivArray + ServiceKey to derive per-session verification keys.
ServerSessionKeys combine_session_keys(const DerivArray& deriv,
                                       const ServiceKey& service_key,
                                       const Bytes16& salt1,
                                       const Bytes16& salt2,
                                       const Bytes16& lc,
                                       const Bytes8& client_code,
                                       uint32_t epoch);

size_t compute_pad_len(size_t effective_inner_len, PaddingProfile profile, size_t max_cell, size_t min_cell);
uint64_t next_keepalive_ms();

/// Exposed helper for unit tests to verify constant-time portable S-box parity.
uint8_t aes_sbox_ct_for_test(uint8_t x);

} // namespace wfp