#pragma once

#include <atomic>
#include <condition_variable>
#include <cstdint>
#include <deque>
#include <functional>
#include <memory>
#include <mutex>
#include <optional>
#include <shared_mutex>
#include <string>
#include <thread>
#include <unordered_map>
#include <vector>

#include "wfp/crypto.hpp"
#include "wfp/qos.hpp"
#include "wfp/wire.hpp"

namespace wfp {

/// Abstract full-duplex byte channel (TCP socket, memory duplex, or nested WfpStream).
class ByteChannel {
public:
    virtual ~ByteChannel() = default;
    /// Returns bytes read (>0), 0 on EOF, or -1 on error.
    virtual int recv_some(uint8_t* dst, size_t cap) = 0;
    virtual bool send_all(const uint8_t* src, size_t len) = 0;
    virtual void shutdown_write() = 0;
    virtual void close() = 0;
};

/// Creates a pair of connected in-memory ByteChannels for tests and internal relays.
std::pair<std::shared_ptr<ByteChannel>, std::shared_ptr<ByteChannel>> make_duplex_channels();

class WfpSession;

class WfpStream {
public:
    WfpStream(uint16_t sid, bool proxy, std::shared_ptr<WfpSession> session);
    ~WfpStream();

    WfpStream(const WfpStream&) = delete;
    WfpStream& operator=(const WfpStream&) = delete;

    uint16_t sid() const { return sid_; }
    bool is_proxy() const { return proxy_; }

    /// Blocking read; returns 0 on EOF, -1 on reset/error.
    int read_some(uint8_t* dst, size_t cap);
    bool write_all(const uint8_t* src, size_t len);
    void shutdown_write();
    void close();

    struct InternalState;
    std::shared_ptr<InternalState> internal() const { return state_; }

private:
    uint16_t sid_;
    bool proxy_;
    std::shared_ptr<InternalState> state_;
    std::shared_ptr<WfpSession> session_;
};

/// Wraps a WfpStream as a ByteChannel so nested 3-hop circuits can run WfpSession over it.
class StreamByteChannel : public ByteChannel {
public:
    explicit StreamByteChannel(std::shared_ptr<WfpStream> stream) : stream_(std::move(stream)) {}
    int recv_some(uint8_t* dst, size_t cap) override { return stream_->read_some(dst, cap); }
    bool send_all(const uint8_t* src, size_t len) override { return stream_->write_all(src, len); }
    void shutdown_write() override { stream_->shutdown_write(); }
    void close() override { stream_->close(); }

private:
    std::shared_ptr<WfpStream> stream_;
};

struct SessionParams {
    bool is_client = true;
    uint64_t client_id = 1;
    DerivArray deriv_array{};
    std::optional<ServiceKey> service_key; // Present ONLY on server
    Bytes16 salt1{};
    Bytes16 salt2{};
    Bytes16 lc{};
    Bytes32 km{};
    Bytes8 client_code{};
    Bytes8 server_code{};
    PaddingProfile profile = PaddingProfile::Balanced;
    size_t max_cell = kMaxCell;
    uint64_t rekey_max_cells = (1ULL << 30);
    uint64_t rekey_max_bytes = 64ULL * 1024 * 1024 * 1024;
    uint32_t rekey_interval_sec = 1800;
    uint32_t idle_timeout_sec = 120;
    bool keepalive_enabled = true;
    bool circuit_mode = false;
};

using OpenStreamFn = std::function<bool(std::shared_ptr<WfpStream>, const std::string& target, bool proxy)>;
using ExtendStreamFn = std::function<bool(std::shared_ptr<WfpStream>, const std::string& next_hop)>;

class WfpSession : public std::enable_shared_from_this<WfpSession> {
public:
    static std::shared_ptr<WfpSession> start(std::shared_ptr<ByteChannel> channel,
                                             SessionParams params,
                                             OpenStreamFn on_open = nullptr,
                                             ExtendStreamFn on_extend = nullptr);
    ~WfpSession();

    std::shared_ptr<WfpStream> open_stream(const std::string& target, bool proxy, bool extend);
    void trigger_rekey();
    void send_ping();
    void close();
    void wait_closed();
    bool is_closed() const;

    const std::string& lc_id() const { return lc_id_; }
    uint32_t send_epoch() const;
    uint32_t recv_epoch() const;
    std::shared_ptr<QosMetrics> metrics() const { return metrics_; }
    void corrupt_af_for_test();

    size_t max_data_body() const;

    // Internal hooks for WfpStream
    void enqueue_data_slices(uint16_t sid, bool proxy, const uint8_t* src, size_t len);
    void enqueue_control(uint16_t sid, uint8_t op_code, std::vector<uint8_t> payload, uint8_t flags_val);
    void cleanup_stream_if_ended(uint16_t sid);

private:
    explicit WfpSession(std::shared_ptr<ByteChannel> channel,
                        SessionParams params,
                        OpenStreamFn on_open,
                        ExtendStreamFn on_extend);
    void start_threads();
    void writer_loop();
    void reader_loop();
    void keepalive_loop();
    void shutdown_all();
    void handle_control(uint16_t sid, uint8_t flags_val, const uint8_t* body, size_t body_len);
    void handle_stream_data(uint16_t sid, uint8_t flags_val, const uint8_t* data, size_t len);

    struct OutboundCmd {
        enum Kind { Data, Control, Pad, Rekey, Close } kind = Data;
        uint16_t sid = 0;
        uint8_t op_code = 0;
        uint8_t flags_val = 0;
        std::vector<uint8_t> payload;
    };

    struct PendingOpen {
        std::shared_ptr<WfpStream> stream;
        std::mutex mu;
        std::condition_variable cv;
        bool ready = false;
        bool ok = false;
        std::string err;
    };

    std::shared_ptr<ByteChannel> channel_;
    SessionParams params_;
    std::string lc_id_;
    OpenStreamFn on_open_;
    ExtendStreamFn on_extend_;
    std::shared_ptr<QosMetrics> metrics_;

    // Independent unidirectional AEAD + header PRF + ratchet states (TX owned by writer_loop, RX by reader_loop)
    DirectionalCellKeys tx_keys_;
    DirectionalCellKeys rx_keys_;
    std::atomic<uint32_t> tx_epoch_{0};
    std::atomic<uint32_t> rx_epoch_{0};
    uint64_t send_ctr_ = 0;
    uint64_t recv_ctr_ = 0;
    uint64_t send_bytes_ = 0;
    std::chrono::steady_clock::time_point epoch_started_;
    std::atomic<bool> corrupt_af_{false};

    std::mutex out_mu_;
    std::condition_variable out_cv_;
    std::deque<OutboundCmd> out_queue_;

    std::mutex streams_mu_;
    std::unordered_map<uint16_t, std::shared_ptr<WfpStream::InternalState>> streams_;
    uint16_t next_sid_ = 1;
    std::unordered_map<uint16_t, std::shared_ptr<PendingOpen>> pending_open_;

    std::mutex ping_mu_;
    std::unordered_map<uint64_t, std::chrono::steady_clock::time_point> pending_pings_;
    uint32_t af_failures_ = 0;

    std::mutex recv_time_mu_;
    std::chrono::steady_clock::time_point last_recv_;

    std::atomic<bool> closed_{false};
    std::mutex close_mu_;
    std::condition_variable close_cv_;

    std::thread writer_thread_;
    std::thread reader_thread_;
    std::thread keepalive_thread_;
};

} // namespace wfp
