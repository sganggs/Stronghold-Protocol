#pragma once

#include <array>
#include <chrono>
#include <cstdint>
#include <deque>
#include <mutex>
#include <optional>
#include <string>
#include <unordered_map>
#include <utility>
#include <vector>

#include "wfp/crypto.hpp"

namespace wfp {

inline constexpr uint16_t kVersion = 0x0001;
inline constexpr uint8_t kSuiteDerivServerCrypto = 0x05;

inline constexpr size_t kMinCell = 64;
inline constexpr size_t kMaxCell = 16384;
inline constexpr size_t kInitWindow = 4 * 1024 * 1024; // 4 MiB credit window for >2Gbps bursts
inline constexpr size_t kMaxStreams = 1024;
inline constexpr uint64_t kTimestampToleranceSec = 300;
inline constexpr uint64_t kDefaultReplayWindowSec = kTimestampToleranceSec * 2 + 60; // 660s >= 2*tol

namespace method {
inline constexpr uint8_t CONNECT = 0;
inline constexpr uint8_t UDP_ASSOCIATE = 1;
inline constexpr uint8_t PING = 2;
inline constexpr uint8_t RESUME = 3;
} // namespace method

namespace flags {
inline constexpr uint8_t PROXY = 1 << 0;
inline constexpr uint8_t KEEPALIVE = 1 << 1;
inline constexpr uint8_t PAD = 1 << 2;
inline constexpr uint8_t END = 1 << 3;
inline constexpr uint8_t CONTROL = 1 << 4;
inline constexpr uint8_t REKEY = 1 << 5;
} // namespace flags

namespace op {
inline constexpr uint8_t OPEN = 0x01;
inline constexpr uint8_t OPEN_OK = 0x02;
inline constexpr uint8_t OPEN_ERR = 0x03;
inline constexpr uint8_t DATA = 0x04;
inline constexpr uint8_t FIN = 0x05;
inline constexpr uint8_t RST = 0x06;
inline constexpr uint8_t WINDOW = 0x07;
inline constexpr uint8_t PING = 0x08;
inline constexpr uint8_t PONG = 0x09;
inline constexpr uint8_t REKEY = 0x0A;
inline constexpr uint8_t CLOSE = 0x0B;
inline constexpr uint8_t EXTEND = 0x0C;
inline constexpr uint8_t EXTENDED = 0x0D;
} // namespace op

namespace status {
inline constexpr uint8_t OK = 0;
inline constexpr uint8_t AUTH_FAIL = 1;
inline constexpr uint8_t QUOTA = 2;
inline constexpr uint8_t UNREACHABLE = 3;
inline constexpr uint8_t UNSUPPORTED_VERSION = 4;
} // namespace status

struct AddrBlock {
    uint8_t ver = 0x00;
    std::array<uint8_t, 16> addr{};
    uint16_t port = 0;

    static AddrBlock none() { return AddrBlock{}; }
    static AddrBlock from_host_port(const std::string& host, uint16_t port);
    std::optional<std::pair<std::string, uint16_t>> host_port() const;
    std::array<uint8_t, 24> encode() const;
    static AddrBlock decode(const uint8_t in[24]);
};

/// Bounded, keyed-SipHash replay cache (default 660s window covering +/-300s clock skew).
class ReplayCache {
public:
    explicit ReplayCache(std::chrono::seconds window = std::chrono::seconds(kDefaultReplayWindowSec),
                         size_t max_entries = 262144);
    bool contains(const Bytes16& item);
    void insert(const Bytes16& item);
    size_t size();

private:
    struct SipKeyHash {
        uint64_t k0 = 0;
        uint64_t k1 = 0;
        size_t operator()(const Bytes16& b) const noexcept;
    };

    void prune_locked(std::chrono::steady_clock::time_point now);

    std::chrono::seconds window_;
    size_t max_entries_;
    std::mutex mu_;
    std::unordered_map<Bytes16, std::chrono::steady_clock::time_point, SipKeyHash> seen_;
    std::deque<std::pair<std::chrono::steady_clock::time_point, Bytes16>> order_;
};

class RateLimiter {
public:
    RateLimiter(size_t max_invalid_per_min = 3,
                std::chrono::seconds silence_dur = std::chrono::seconds(60),
                size_t max_conns_per_ip = 128)
        : max_invalid_per_min_(max_invalid_per_min),
          silence_dur_(silence_dur),
          max_conns_per_ip_(max_conns_per_ip) {}

    bool is_silenced(const std::string& ip);
    bool acquire_conn(const std::string& ip);
    void release_conn(const std::string& ip);
    void record_invalid_handshake(const std::string& ip);

private:
    size_t max_invalid_per_min_;
    std::chrono::seconds silence_dur_;
    size_t max_conns_per_ip_;
    std::mutex mu_;
    std::unordered_map<std::string, size_t> conns_;
    std::unordered_map<std::string, std::vector<std::chrono::steady_clock::time_point>> invalid_;
    std::unordered_map<std::string, std::chrono::steady_clock::time_point> silenced_until_;
};

struct BuiltH1 {
    std::vector<uint8_t> packet;
    Bytes16 salt{};
    Bytes16 nonce{};
    Bytes8 client_code{};
    std::string title;
};

struct H1Request {
    uint64_t client_id = 1;
    DerivArray deriv_array{};
    std::string title;
    uint8_t method = method::CONNECT;
    Bytes8 client_code{};
    AddrBlock addr_block;
    std::string target;
    uint16_t caps = 0x0F;
    uint64_t timestamp = 0;
    Bytes16 nonce{};
    std::optional<Bytes16> resume_lc;
    uint16_t version = kVersion;
};

BuiltH1 build_h1(const H1Request& req);

struct ParsedH1 {
    size_t consumed = 0;
    std::string title;
    Bytes16 salt{};
    uint64_t client_id = 0;
    DerivArray deriv_array{};
    H1Request req;
};

enum class ParseStatus {
    NeedMore,
    Fail,
    Ok,
};

struct ParseH1Result {
    ParseStatus status = ParseStatus::Fail;
    const char* reason = "unknown";
    ParsedH1 ok;
};

ParseH1Result try_parse_h1(const uint8_t* buf,
                           size_t len,
                           const ServiceKey& service_key,
                           ReplayCache* replay_cache,
                           uint64_t now_sec);

struct H2Reply {
    std::string client_title;
    std::string server_tag = "wfp";
    Bytes16 salt1{};
    Bytes16 salt2{};
    uint8_t status_code = status::OK;
    Bytes8 server_code{};
    AddrBlock addr_block;
    Bytes16 lc{};
    Bytes32 km{};
    PaddingProfile profile = PaddingProfile::Balanced;
    uint16_t keepalive_sec = 30;
    uint32_t epoch_tag = 1;
    DerivArray deriv_array{};
};

struct BuiltH2 {
    std::vector<uint8_t> packet;
    Bytes16 salt2{};
    Bytes16 lc{};
    Bytes32 km{};
    Bytes8 server_code{};
};

BuiltH2 build_h2(const H2Reply& rep);

struct ParsedH2 {
    size_t consumed = 0;
    std::string title;
    Bytes16 salt2{};
    H2Reply rep;
};

struct ParseH2Result {
    ParseStatus status = ParseStatus::Fail;
    ParsedH2 ok;
};

ParseH2Result try_parse_h2(const uint8_t* buf,
                           size_t len,
                           const DerivArray& deriv_array,
                           const Bytes16& salt1);

struct DecodedCell {
    size_t consumed = 0;
    uint8_t flags = 0;
    uint16_t sid = 0;
    uint32_t body_offset = 0;
    uint32_t body_len = 0;
    size_t pad_len = 0;
    DerivArray deriv_array{};
    bool deriv_verified = false;
    bool af_valid = true;
};

struct DecodeCellResult {
    ParseStatus status = ParseStatus::Fail;
    const char* reason = "unknown";
    DecodedCell ok;
};

/// Single-packet wire codecs (real wire AES-256-GCM over CTAG(4)|LMASK(2)|PAYLOAD|TAG(16))
size_t encode_c_cell_into(std::vector<uint8_t>& out,
                          const DerivArray& deriv,
                          const Bytes16& salt1,
                          const Bytes4& code,
                          uint64_t ctr,
                          uint8_t flags_val,
                          uint16_t sid,
                          const uint8_t* body,
                          size_t body_len,
                          PaddingProfile profile,
                          size_t max_cell,
                          size_t& out_pad_len,
                          uint32_t epoch = 0);

size_t encode_s_cell_into(std::vector<uint8_t>& out,
                          const DerivArray& deriv,
                          const Bytes16& salt1,
                          const ServerSessionKeys& srv_keys,
                          uint32_t epoch,
                          uint64_t ctr,
                          uint8_t flags_val,
                          uint16_t sid,
                          const uint8_t* body,
                          size_t body_len,
                          PaddingProfile profile,
                          size_t max_cell,
                          size_t& out_pad_len);

DecodeCellResult decode_c_cell_server(uint8_t* buf,
                                      size_t len,
                                      const DerivArray& expected_deriv,
                                      uint64_t client_id,
                                      const ServiceKey& service_key,
                                      const ServerSessionKeys& srv_keys,
                                      const Bytes16& salt1,
                                      uint32_t epoch,
                                      uint64_t ctr,
                                      size_t max_cell);

DecodeCellResult decode_s_cell_client(uint8_t* buf,
                                      size_t len,
                                      const DerivArray& deriv,
                                      const Bytes16& salt1,
                                      const Bytes4& expected_code_s2c,
                                      uint64_t ctr,
                                      size_t max_cell,
                                      uint32_t epoch = 0);

/// High-speed session overloads using pre-expanded DirectionalCellKeys (zero per-cell rekey expansion,
/// true end-to-end AES-256-GCM, and true cryptographic AF verification).
size_t encode_c_cell_into(std::vector<uint8_t>& out,
                          const DerivArray& deriv,
                          const DirectionalCellKeys& tx_keys,
                          uint32_t epoch,
                          uint64_t ctr,
                          uint8_t flags_val,
                          uint16_t sid,
                          const uint8_t* body,
                          size_t body_len,
                          PaddingProfile profile,
                          size_t max_cell,
                          size_t& out_pad_len);

size_t encode_s_cell_into(std::vector<uint8_t>& out,
                          const DirectionalCellKeys& tx_keys,
                          uint32_t epoch,
                          uint64_t ctr,
                          uint8_t flags_val,
                          uint16_t sid,
                          const uint8_t* body,
                          size_t body_len,
                          PaddingProfile profile,
                          size_t max_cell,
                          size_t& out_pad_len);

DecodeCellResult decode_c_cell_server(uint8_t* buf,
                                      size_t len,
                                      const DerivArray& expected_deriv,
                                      uint64_t client_id,
                                      const ServiceKey& service_key,
                                      const DirectionalCellKeys& rx_keys,
                                      uint32_t epoch,
                                      uint64_t ctr,
                                      size_t max_cell,
                                      bool reverify_service_key = true);

DecodeCellResult decode_s_cell_client(uint8_t* buf,
                                      size_t len,
                                      const DirectionalCellKeys& rx_keys,
                                      uint32_t epoch,
                                      uint64_t ctr,
                                      size_t max_cell);

} // namespace wfp