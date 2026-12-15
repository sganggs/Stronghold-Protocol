#pragma once

#include <atomic>
#include <cstdint>
#include <functional>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <thread>
#include <vector>

#include "wfp/config.hpp"
#include "wfp/qos.hpp"
#include "wfp/session.hpp"
#include "wfp/wire.hpp"

namespace wfp {

enum class ProbeMode {
    Silent,
    Decoy,
};

struct LogEvent {
    std::string level;
    std::string message;
};

using LogCallback = std::function<void(const LogEvent&)>;

bool parse_host_port(const std::string& addr, std::string& out_host, uint16_t& out_port);

/// Opens a raw TCP connection (with TCP_NODELAY and 4MB buffers).
std::shared_ptr<ByteChannel> tcp_connect_channel(const std::string& host, uint16_t port, int timeout_ms = 5000);

struct ServerConfig {
    std::string listen_addr = "127.0.0.1:8443";
    ServerKeyConfig keys;
    std::string server_tag = "wfp";
    ProbeMode probe_mode = ProbeMode::Silent;
    std::string decoy_addr;
    bool circuit_only = false;
    bool block_private_targets = false; // Set true in production edge deployments to block RFC1918/loopback SSRF
    std::string exit_addr;
    PaddingProfile profile = PaddingProfile::Balanced;
    bool keepalive_enabled = true;
    uint64_t rekey_max_cells = (1ULL << 30);
    int handshake_timeout_ms = 2000;
    std::shared_ptr<RateLimiter> rate_limiter = std::make_shared<RateLimiter>();
    std::shared_ptr<ReplayCache> replay_cache = std::make_shared<ReplayCache>();
    LogCallback on_log;
};

class ServerHandle {
public:
    struct Impl;
    ~ServerHandle();
    std::string addr() const { return addr_; }
    uint16_t port() const { return port_; }
    size_t active_sessions() const;
    void shutdown();

private:
    friend std::shared_ptr<ServerHandle> start_server(const ServerConfig& cfg);
    std::shared_ptr<Impl> impl_;
    std::string addr_;
    uint16_t port_ = 0;
};

std::shared_ptr<ServerHandle> start_server(const ServerConfig& cfg);

struct ClientConfig {
    std::string server_addr = "127.0.0.1:8443";
    ClientDerivConfig deriv;
    std::string title;
    PaddingProfile profile = PaddingProfile::Balanced;
    uint8_t method_code = method::CONNECT;
    AddrBlock addr_block;
    std::optional<Bytes16> resume_lc;
    bool keepalive_enabled = true;
    uint64_t rekey_max_cells = (1ULL << 30);
    bool circuit_mode = false;
    uint16_t version = kVersion;
    int timeout_ms = 5000;
    LogCallback on_log;
};

struct ClientConnected {
    std::shared_ptr<WfpSession> session;
    H2Reply reply;
};

ClientConnected connect_client_over(std::shared_ptr<ByteChannel> channel, const ClientConfig& cfg);
ClientConnected connect_client(const ClientConfig& cfg);

struct CircuitHandle {
    std::vector<std::shared_ptr<WfpSession>> sessions;
    std::shared_ptr<WfpSession> exit_session() const { return sessions.back(); }
    void close();
};

std::shared_ptr<CircuitHandle> connect_circuit(const std::array<std::string, 3>& hops, const ClientConfig& cfg);

class Socks5Handle {
public:
    ~Socks5Handle();
    std::string addr() const { return addr_; }
    uint16_t port() const { return port_; }
    void shutdown();

private:
    friend std::shared_ptr<Socks5Handle> start_socks5_proxy(const std::string& listen_addr,
                                                            std::shared_ptr<WfpSession> session,
                                                            bool proxy_flag);
    struct Impl;
    std::shared_ptr<Impl> impl_;
    std::string addr_;
    uint16_t port_ = 0;
};

std::shared_ptr<Socks5Handle> start_socks5_proxy(const std::string& listen_addr,
                                                   std::shared_ptr<WfpSession> session,
                                                   bool proxy_flag = true);

struct BenchResult {
    QosGateReport gate;
    double elapsed_sec = 0.0;
    uint64_t tx_bytes = 0;
    uint64_t rx_bytes = 0;
    uint64_t tx_cells = 0;
    uint64_t rx_cells = 0;
    uint64_t dropped_cells = 0;
    uint64_t deriv_verified = 0;
    uint64_t server_crypto_ops = 0;
};

/// Full-duplex stress benchmark enforcing: Uplink >= 2Gbps, Downlink >= 2Gbps, Loss <= 5%.
BenchResult run_duplex_qos_benchmark(uint64_t bytes_per_dir,
                                     size_t parallel_streams,
                                     PaddingProfile profile);

struct SustainedStressStats {
    double elapsed_sec = 0.0;
    double inst_uplink_gbps = 0.0;
    double inst_downlink_gbps = 0.0;
    QosSnapshot snapshot{};
    QosGateReport cumulative_gate{};
};

/// Continuous multi-stream full-duplex stress handle that runs until stop() is called.
class SustainedStressHandle {
public:
    struct Impl;
    ~SustainedStressHandle();

    SustainedStressStats poll_stats();
    bool is_running() const;
    void stop();

private:
    friend std::shared_ptr<SustainedStressHandle> start_sustained_qos_stress(size_t parallel_streams,
                                                                             PaddingProfile profile);
    std::shared_ptr<Impl> impl_;
};

std::shared_ptr<SustainedStressHandle> start_sustained_qos_stress(size_t parallel_streams = 4,
                                                                    PaddingProfile profile = PaddingProfile::Balanced);

} // namespace wfp
