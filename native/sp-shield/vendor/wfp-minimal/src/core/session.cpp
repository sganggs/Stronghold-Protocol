#include "wfp/session.hpp"

#include <algorithm>
#include <cstring>
#include <stdexcept>

namespace wfp {

// ---------- In-memory DuplexByteChannel ----------
namespace {

struct PipeHalf {
    std::mutex mu;
    std::condition_variable cv;
    std::deque<uint8_t> buf;
    bool write_closed = false;
    bool fully_closed = false;
};

class DuplexEndpoint : public ByteChannel {
public:
    DuplexEndpoint(std::shared_ptr<PipeHalf> rx, std::shared_ptr<PipeHalf> tx)
        : rx_(std::move(rx)), tx_(std::move(tx)) {}

    ~DuplexEndpoint() override { close(); }

    int recv_some(uint8_t* dst, size_t cap) override {
        std::unique_lock<std::mutex> lk(rx_->mu);
        rx_->cv.wait(lk, [&] {
            return !rx_->buf.empty() || rx_->write_closed || rx_->fully_closed;
        });
        if (rx_->buf.empty()) {
            return rx_->fully_closed ? -1 : 0;
        }
        size_t n = std::min(cap, rx_->buf.size());
        for (size_t i = 0; i < n; ++i) {
            dst[i] = rx_->buf.front();
            rx_->buf.pop_front();
        }
        return static_cast<int>(n);
    }

    bool send_all(const uint8_t* src, size_t len) override {
        if (len == 0) return true;
        std::lock_guard<std::mutex> lk(tx_->mu);
        if (tx_->write_closed || tx_->fully_closed) return false;
        tx_->buf.insert(tx_->buf.end(), src, src + len);
        tx_->cv.notify_one();
        return true;
    }

    void shutdown_write() override {
        std::lock_guard<std::mutex> lk(tx_->mu);
        tx_->write_closed = true;
        tx_->cv.notify_all();
    }

    void close() override {
        {
            std::lock_guard<std::mutex> lk(rx_->mu);
            rx_->fully_closed = true;
            rx_->cv.notify_all();
        }
        {
            std::lock_guard<std::mutex> lk(tx_->mu);
            tx_->fully_closed = true;
            tx_->write_closed = true;
            tx_->cv.notify_all();
        }
    }

private:
    std::shared_ptr<PipeHalf> rx_;
    std::shared_ptr<PipeHalf> tx_;
};

} // namespace

std::pair<std::shared_ptr<ByteChannel>, std::shared_ptr<ByteChannel>> make_duplex_channels() {
    auto p1 = std::make_shared<PipeHalf>();
    auto p2 = std::make_shared<PipeHalf>();
    return {
        std::make_shared<DuplexEndpoint>(p1, p2),
        std::make_shared<DuplexEndpoint>(p2, p1),
    };
}

// ---------- WfpStream ----------
struct WfpStream::InternalState {
    std::mutex mu;
    std::condition_variable cv_rx;
    std::condition_variable cv_tx;
    std::deque<std::vector<uint8_t>> rx_chunks;
    size_t front_off = 0;
    bool remote_ended = false;
    bool local_ended = false;
    bool reset = false;
    size_t unacked_recv = 0;
    size_t send_window = kInitWindow;
};

WfpStream::WfpStream(uint16_t sid, bool proxy, std::shared_ptr<WfpSession> session)
    : sid_(sid),
      proxy_(proxy),
      state_(std::make_shared<InternalState>()),
      session_(std::move(session)) {}

WfpStream::~WfpStream() {
    shutdown_write();
}

int WfpStream::read_some(uint8_t* dst, size_t cap) {
    if (cap == 0) return 0;
    size_t copied = 0;
    size_t window_inc = 0;

    {
        std::unique_lock<std::mutex> lk(state_->mu);
        state_->cv_rx.wait(lk, [&] {
            return !state_->rx_chunks.empty() || state_->remote_ended || state_->reset;
        });
        if (state_->rx_chunks.empty()) {
            return state_->reset ? -1 : 0;
        }
        while (copied < cap && !state_->rx_chunks.empty()) {
            auto& front = state_->rx_chunks.front();
            size_t avail = front.size() - state_->front_off;
            size_t take = std::min(cap - copied, avail);
            std::memcpy(dst + copied, front.data() + state_->front_off, take);
            copied += take;
            state_->front_off += take;
            if (state_->front_off >= front.size()) {
                state_->rx_chunks.pop_front();
                state_->front_off = 0;
            }
        }
        state_->unacked_recv += copied;
        if (state_->unacked_recv >= kInitWindow / 4) {
            window_inc = state_->unacked_recv;
            state_->unacked_recv = 0;
        }
    }

    if (window_inc > 0) {
        uint32_t inc = static_cast<uint32_t>(window_inc);
        std::vector<uint8_t> p(4);
        p[0] = static_cast<uint8_t>(inc & 0xFF);
        p[1] = static_cast<uint8_t>((inc >> 8) & 0xFF);
        p[2] = static_cast<uint8_t>((inc >> 16) & 0xFF);
        p[3] = static_cast<uint8_t>((inc >> 24) & 0xFF);
        session_->enqueue_control(sid_, op::WINDOW, std::move(p), flags::CONTROL);
    }
    return static_cast<int>(copied);
}

bool WfpStream::write_all(const uint8_t* src, size_t len) {
    size_t off = 0;
    while (off < len) {
        if (session_->is_closed()) return false;
        size_t granted = 0;
        {
            std::unique_lock<std::mutex> lk(state_->mu);
            state_->cv_tx.wait(lk, [&] {
                return state_->send_window > 0 || state_->local_ended || state_->reset || session_->is_closed();
            });
            if (state_->local_ended || state_->reset || session_->is_closed()) return false;
            granted = std::min(len - off, state_->send_window);
            state_->send_window -= granted;
        }
        session_->enqueue_data_slices(sid_, proxy_, src + off, granted);
        off += granted;
    }
    return true;
}

void WfpStream::shutdown_write() {
    bool send_fin = false;
    {
        std::lock_guard<std::mutex> lk(state_->mu);
        if (!state_->local_ended) {
            state_->local_ended = true;
            send_fin = true;
            state_->cv_tx.notify_all();
        }
    }
    if (send_fin && !session_->is_closed()) {
        session_->enqueue_control(sid_, op::FIN, {}, flags::CONTROL | flags::END);
        session_->cleanup_stream_if_ended(sid_);
    }
}

void WfpStream::close() {
    {
        std::lock_guard<std::mutex> lk(state_->mu);
        state_->reset = true;
        state_->local_ended = true;
        state_->remote_ended = true;
        state_->cv_rx.notify_all();
        state_->cv_tx.notify_all();
    }
    session_->cleanup_stream_if_ended(sid_);
}

// ---------- WfpSession ----------
std::shared_ptr<WfpSession> WfpSession::start(std::shared_ptr<ByteChannel> channel,
                                              SessionParams params,
                                              OpenStreamFn on_open,
                                              ExtendStreamFn on_extend) {
    auto sess = std::shared_ptr<WfpSession>(new WfpSession(
        std::move(channel), std::move(params), std::move(on_open), std::move(on_extend)));
    sess->start_threads();
    return sess;
}

WfpSession::WfpSession(std::shared_ptr<ByteChannel> channel,
                       SessionParams params,
                       OpenStreamFn on_open,
                       ExtendStreamFn on_extend)
    : channel_(std::move(channel)),
      params_(std::move(params)),
      lc_id_(redact_lc(params_.lc)),
      on_open_(std::move(on_open)),
      on_extend_(std::move(on_extend)),
      metrics_(std::make_shared<QosMetrics>()),
      epoch_started_(std::chrono::steady_clock::now()),
      last_recv_(std::chrono::steady_clock::now()) {
    if (!params_.is_client && !params_.service_key) {
        throw std::runtime_error("Server WfpSession requires ServiceKey");
    }

    auto k_c2s = derive_directional_keys(
        params_.deriv_array, params_.salt1, params_.salt2, params_.lc, params_.km, params_.client_code, true);
    auto k_s2c = derive_directional_keys(
        params_.deriv_array, params_.salt1, params_.salt2, params_.lc, params_.km, params_.client_code, false);

    if (params_.is_client) {
        tx_keys_ = std::move(k_c2s);
        rx_keys_ = std::move(k_s2c);
    } else {
        tx_keys_ = std::move(k_s2c);
        rx_keys_ = std::move(k_c2s);
    }
}

WfpSession::~WfpSession() {
    close();
    auto finish_thread = [](std::thread& t) {
        if (!t.joinable()) return;
        if (t.get_id() == std::this_thread::get_id()) {
            t.detach();
        } else {
            t.join();
        }
    };
    finish_thread(writer_thread_);
    finish_thread(reader_thread_);
    finish_thread(keepalive_thread_);
    secure_zero(params_.deriv_array.data(), params_.deriv_array.size() * sizeof(uint64_t));
    if (params_.service_key) {
        secure_zero(params_.service_key->bytes.data(), params_.service_key->bytes.size());
    }
    secure_zero(params_.km.data(), params_.km.size());
    secure_zero(params_.lc.data(), params_.lc.size());
    secure_zero(params_.salt1.data(), params_.salt1.size());
    secure_zero(params_.salt2.data(), params_.salt2.size());
}

void WfpSession::start_threads() {
    auto self = shared_from_this();
    writer_thread_ = std::thread([self]() { self->writer_loop(); });
    reader_thread_ = std::thread([self]() { self->reader_loop(); });
    if (params_.keepalive_enabled || params_.idle_timeout_sec > 0) {
        keepalive_thread_ = std::thread([self]() { self->keepalive_loop(); });
    }
}

size_t WfpSession::max_data_body() const {
    return params_.is_client ? (params_.max_cell - 22 - 45) : (params_.max_cell - 22 - 21);
}

void WfpSession::enqueue_data_slices(uint16_t sid, bool proxy, const uint8_t* src, size_t len) {
    size_t max_body = max_data_body();
    uint8_t f = proxy ? flags::PROXY : 0;
    {
        std::lock_guard<std::mutex> lk(out_mu_);
        if (closed_.load(std::memory_order_relaxed)) return;
        size_t off = 0;
        while (off < len) {
            size_t take = std::min(len - off, max_body);
            OutboundCmd cmd;
            cmd.kind = OutboundCmd::Data;
            cmd.sid = sid;
            cmd.flags_val = f;
            cmd.payload.assign(src + off, src + off + take);
            out_queue_.push_back(std::move(cmd));
            off += take;
        }
    }
    out_cv_.notify_one();
}

void WfpSession::enqueue_control(uint16_t sid, uint8_t op_code, std::vector<uint8_t> payload, uint8_t flags_val) {
    {
        std::lock_guard<std::mutex> lk(out_mu_);
        if (closed_.load(std::memory_order_relaxed)) return;
        OutboundCmd cmd;
        cmd.kind = OutboundCmd::Control;
        cmd.sid = sid;
        cmd.op_code = op_code;
        cmd.flags_val = flags_val;
        cmd.payload = std::move(payload);
        out_queue_.push_back(std::move(cmd));
    }
    out_cv_.notify_one();
}

void WfpSession::cleanup_stream_if_ended(uint16_t sid) {
    std::lock_guard<std::mutex> lk(streams_mu_);
    auto it = streams_.find(sid);
    if (it != streams_.end()) {
        std::lock_guard<std::mutex> slk(it->second->mu);
        if (it->second->local_ended && it->second->remote_ended) {
            streams_.erase(it);
            metrics_->active_streams.store(streams_.size(), std::memory_order_relaxed);
        }
    }
}

void WfpSession::writer_loop() {
    std::vector<OutboundCmd> batch;
    batch.reserve(64);
    std::vector<uint8_t> write_buf;
    write_buf.reserve(1024 * 1024);

    while (true) {
        batch.clear();
        {
            std::unique_lock<std::mutex> lk(out_mu_);
            out_cv_.wait(lk, [&] { return !out_queue_.empty() || closed_.load(std::memory_order_relaxed); });
            if (out_queue_.empty() && closed_.load(std::memory_order_relaxed)) {
                break;
            }
            for (int i = 0; i < 64 && !out_queue_.empty(); ++i) {
                batch.push_back(std::move(out_queue_.front()));
                out_queue_.pop_front();
            }
        }

        write_buf.clear();
        bool close_after = false;

        {
            auto bump_tx_rekey = [&](const Bytes32& new_km) {
                uint32_t next_ep = tx_epoch_.fetch_add(1, std::memory_order_acq_rel) + 1;
                tx_keys_ = ratchet_directional_keys(tx_keys_, new_km, next_ep);
                send_ctr_ = 0;
                send_bytes_ = 0;
                epoch_started_ = std::chrono::steady_clock::now();
                metrics_->rekey_count.fetch_add(1, std::memory_order_relaxed);
            };

            for (auto& cmd : batch) {
                size_t pad_len = 0;
                uint64_t payload_bytes = 0;

                auto encode_one = [&](uint8_t f, uint16_t sid, const uint8_t* body, size_t blen) {
                    uint32_t ep = tx_epoch_.load(std::memory_order_relaxed);
                    if (params_.is_client) {
                        encode_c_cell_into(
                            write_buf,
                            params_.deriv_array,
                            tx_keys_,
                            ep,
                            send_ctr_,
                            f,
                            sid,
                            body,
                            blen,
                            params_.profile,
                            params_.max_cell,
                            pad_len);
                    } else {
                        encode_s_cell_into(
                            write_buf,
                            tx_keys_,
                            ep,
                            send_ctr_,
                            f,
                            sid,
                            body,
                            blen,
                            params_.profile,
                            params_.max_cell,
                            pad_len);
                        metrics_->server_crypto_ops.fetch_add(1, std::memory_order_relaxed);
                    }
                    send_ctr_ += 1;
                    metrics_->tx_cells.fetch_add(1, std::memory_order_relaxed);
                    metrics_->pad_bytes.fetch_add(pad_len, std::memory_order_relaxed);
                };

                switch (cmd.kind) {
                    case OutboundCmd::Data: {
                        payload_bytes = cmd.payload.size();
                        encode_one(cmd.flags_val, cmd.sid, cmd.payload.data(), cmd.payload.size());
                        send_bytes_ += payload_bytes;
                        metrics_->tx_bytes.fetch_add(payload_bytes, std::memory_order_relaxed);
                        break;
                    }
                    case OutboundCmd::Control: {
                        std::vector<uint8_t> body;
                        body.reserve(1 + cmd.payload.size());
                        body.push_back(cmd.op_code);
                        body.insert(body.end(), cmd.payload.begin(), cmd.payload.end());
                        encode_one(cmd.flags_val, cmd.sid, body.data(), body.size());
                        break;
                    }
                    case OutboundCmd::Pad: {
                        encode_one(flags::PAD, 0, nullptr, 0);
                        break;
                    }
                    case OutboundCmd::Rekey: {
                        Bytes32 new_km{};
                        csprng_bytes(new_km.data(), 32);
                        uint8_t rbody[33];
                        rbody[0] = op::REKEY;
                        std::memcpy(rbody + 1, new_km.data(), 32);
                        encode_one(flags::CONTROL | flags::REKEY, 0, rbody, sizeof(rbody));
                        bump_tx_rekey(new_km);
                        secure_zero(new_km.data(), new_km.size());
                        secure_zero(rbody, sizeof(rbody));
                        break;
                    }
                    case OutboundCmd::Close: {
                        uint8_t cbody[2] = {op::CLOSE, cmd.op_code};
                        encode_one(flags::CONTROL, 0, cbody, 2);
                        close_after = true;
                        break;
                    }
                }

                if (params_.is_client && !close_after) {
                    auto elapsed_s = std::chrono::duration_cast<std::chrono::seconds>(
                                         std::chrono::steady_clock::now() - epoch_started_)
                                         .count();
                    if (send_ctr_ >= params_.rekey_max_cells ||
                        send_bytes_ >= params_.rekey_max_bytes ||
                        static_cast<uint32_t>(elapsed_s) >= params_.rekey_interval_sec) {
                        Bytes32 new_km{};
                        csprng_bytes(new_km.data(), 32);
                        uint8_t rbody[33];
                        rbody[0] = op::REKEY;
                        std::memcpy(rbody + 1, new_km.data(), 32);
                        encode_one(flags::CONTROL | flags::REKEY, 0, rbody, sizeof(rbody));
                        bump_tx_rekey(new_km);
                        secure_zero(new_km.data(), new_km.size());
                        secure_zero(rbody, sizeof(rbody));
                    }
                }
            }
        }

        if (!write_buf.empty()) {
            if (!channel_->send_all(write_buf.data(), write_buf.size())) {
                metrics_->dropped_cells.fetch_add(batch.size(), std::memory_order_relaxed);
                break;
            }
        }
        if (close_after) {
            channel_->shutdown_write();
            break;
        }
    }
    shutdown_all();
}

void WfpSession::reader_loop() {
    std::vector<uint8_t> rx_buf(512 * 1024);
    size_t rx_len = 0;

    while (!closed_.load(std::memory_order_relaxed)) {
        if (rx_len >= rx_buf.size()) {
            metrics_->dropped_cells.fetch_add(1, std::memory_order_relaxed);
            shutdown_all();
            return;
        }
        int n = channel_->recv_some(rx_buf.data() + rx_len, rx_buf.size() - rx_len);
        if (n <= 0) break;
        rx_len += static_cast<size_t>(n);

        {
            std::lock_guard<std::mutex> tlk(recv_time_mu_);
            last_recv_ = std::chrono::steady_clock::now();
        }

        size_t rx_off = 0;
        while (rx_off < rx_len && !closed_.load(std::memory_order_relaxed)) {
            DecodeCellResult dec;
            {
                uint32_t ep = rx_epoch_.load(std::memory_order_relaxed);
                if (!params_.is_client) {
                    dec = decode_c_cell_server(
                        rx_buf.data() + rx_off,
                        rx_len - rx_off,
                        params_.deriv_array,
                        params_.client_id,
                        *params_.service_key,
                        rx_keys_,
                        ep,
                        recv_ctr_,
                        params_.max_cell,
                        false);
                    if (dec.status == ParseStatus::Ok) {
                        metrics_->deriv_ok.fetch_add(1, std::memory_order_relaxed);
                        metrics_->server_crypto_ops.fetch_add(1, std::memory_order_relaxed);
                        recv_ctr_ += 1;
                    } else if (dec.status == ParseStatus::Fail) {
                        metrics_->deriv_fail.fetch_add(1, std::memory_order_relaxed);
                    }
                } else {
                    dec = decode_s_cell_client(
                        rx_buf.data() + rx_off,
                        rx_len - rx_off,
                        rx_keys_,
                        ep,
                        recv_ctr_,
                        params_.max_cell);
                    if (dec.status == ParseStatus::Ok) {
                        recv_ctr_ += 1;
                    }
                }
            }

            if (dec.status == ParseStatus::NeedMore) {
                break;
            }
            if (dec.status == ParseStatus::Fail) {
                metrics_->dropped_cells.fetch_add(1, std::memory_order_relaxed);
                shutdown_all();
                return;
            }

            metrics_->rx_cells.fetch_add(1, std::memory_order_relaxed);
            metrics_->pad_bytes.fetch_add(dec.ok.pad_len, std::memory_order_relaxed);

            bool af_ok = dec.ok.af_valid && !corrupt_af_.load(std::memory_order_relaxed);
            if (!af_ok) {
                af_failures_ += 1;
                if (af_failures_ == 2) {
                    std::lock_guard<std::mutex> lk(out_mu_);
                    out_queue_.push_back(OutboundCmd{OutboundCmd::Pad, 0, 0, 0, {}});
                    out_cv_.notify_one();
                } else if (af_failures_ >= 3) {
                    af_failures_ = 0;
                    if (params_.is_client) {
                        trigger_rekey();
                    } else {
                        shutdown_all();
                        return;
                    }
                }
                rx_off += dec.ok.consumed;
                continue;
            }
            af_failures_ = 0;

            const uint8_t* body = rx_buf.data() + rx_off + dec.ok.body_offset;
            size_t blen = dec.ok.body_len;

            if ((dec.ok.flags & flags::PAD) == 0) {
                if ((dec.ok.flags & flags::CONTROL) != 0) {
                    handle_control(dec.ok.sid, dec.ok.flags, body, blen);
                } else {
                    handle_stream_data(dec.ok.sid, dec.ok.flags, body, blen);
                }
            }

            rx_off += dec.ok.consumed;
        }

        if (rx_off > 0) {
            size_t rem = rx_len - rx_off;
            if (rem > 0) {
                std::memmove(rx_buf.data(), rx_buf.data() + rx_off, rem);
            }
            rx_len = rem;
        }
        if (rx_len > 4 * kMaxCell) {
            metrics_->dropped_cells.fetch_add(1, std::memory_order_relaxed);
            shutdown_all();
            return;
        }
    }
    shutdown_all();
}

void WfpSession::keepalive_loop() {
    while (!closed_.load(std::memory_order_relaxed)) {
        uint64_t wait_ms = params_.keepalive_enabled ? next_keepalive_ms() : 30'000;
        std::unique_lock<std::mutex> lk(close_mu_);
        close_cv_.wait_for(lk, std::chrono::milliseconds(wait_ms), [&] {
            return closed_.load(std::memory_order_relaxed);
        });
        if (closed_.load(std::memory_order_relaxed)) break;

        if (params_.idle_timeout_sec > 0) {
            std::lock_guard<std::mutex> tlk(recv_time_mu_);
            if (std::chrono::steady_clock::now() - last_recv_ >=
                std::chrono::seconds(params_.idle_timeout_sec)) {
                close();
                break;
            }
        }
        if (params_.keepalive_enabled) {
            send_ping();
        }
    }
}

void WfpSession::handle_stream_data(uint16_t sid, uint8_t flags_val, const uint8_t* data, size_t len) {
    if (params_.circuit_mode && (flags_val & flags::PROXY) == 0) {
        return;
    }
    std::shared_ptr<WfpStream::InternalState> st;
    {
        std::lock_guard<std::mutex> lk(streams_mu_);
        auto it = streams_.find(sid);
        if (it != streams_.end()) st = it->second;
    }
    if (!st) {
        std::lock_guard<std::mutex> lk(out_mu_);
        out_queue_.push_back(OutboundCmd{OutboundCmd::Pad, 0, 0, 0, {}});
        out_cv_.notify_one();
        return;
    }
    if (len > 0) {
        metrics_->rx_bytes.fetch_add(len, std::memory_order_relaxed);
        std::lock_guard<std::mutex> slk(st->mu);
        if (!st->remote_ended) {
            st->rx_chunks.emplace_back(data, data + len);
            st->cv_rx.notify_one();
        }
    }
}

void WfpSession::handle_control(uint16_t sid, uint8_t flags_val, const uint8_t* body, size_t body_len) {
    if (body_len == 0) {
        std::lock_guard<std::mutex> lk(out_mu_);
        out_queue_.push_back(OutboundCmd{OutboundCmd::Pad, 0, 0, 0, {}});
        out_cv_.notify_one();
        return;
    }
    uint8_t op_code = body[0];
    const uint8_t* payload = body + 1;
    size_t plen = body_len - 1;

    switch (op_code) {
        case op::OPEN:
        case op::EXTEND: {
            if (params_.is_client || sid == 0) {
                std::lock_guard<std::mutex> lk(out_mu_);
                out_queue_.push_back(OutboundCmd{OutboundCmd::Pad, 0, 0, 0, {}});
                out_cv_.notify_one();
                return;
            }
            bool is_extend = (op_code == op::EXTEND);
            bool proxy = is_extend ? true : ((flags_val & flags::PROXY) != 0);
            if (!is_extend && params_.circuit_mode && !proxy) {
                enqueue_control(sid, op::OPEN_ERR, {1}, flags::CONTROL);
                return;
            }
            auto stream = std::make_shared<WfpStream>(sid, proxy, shared_from_this());
            {
                std::lock_guard<std::mutex> lk(streams_mu_);
                if (streams_.count(sid) || streams_.size() >= kMaxStreams) {
                    std::lock_guard<std::mutex> olk(out_mu_);
                    out_queue_.push_back(OutboundCmd{OutboundCmd::Pad, 0, 0, 0, {}});
                    out_cv_.notify_one();
                    return;
                }
                streams_[sid] = stream->internal();
                metrics_->active_streams.store(streams_.size(), std::memory_order_relaxed);
            }
            std::string target(reinterpret_cast<const char*>(payload), plen);
            auto self = shared_from_this();
            std::thread([self, stream, sid, target, proxy, is_extend]() {
                bool ok = false;
                if (is_extend && self->on_extend_) {
                    ok = self->on_extend_(stream, target);
                } else if (!is_extend && self->on_open_) {
                    ok = self->on_open_(stream, target, proxy);
                }
                if (ok) {
                    self->enqueue_control(sid, is_extend ? op::EXTENDED : op::OPEN_OK, {}, flags::CONTROL);
                } else {
                    {
                        std::lock_guard<std::mutex> lk(self->streams_mu_);
                        self->streams_.erase(sid);
                        self->metrics_->active_streams.store(self->streams_.size(), std::memory_order_relaxed);
                    }
                    self->enqueue_control(sid, op::OPEN_ERR, {2}, flags::CONTROL);
                }
            }).detach();
            break;
        }
        case op::OPEN_OK:
        case op::EXTENDED: {
            std::shared_ptr<PendingOpen> pend;
            {
                std::lock_guard<std::mutex> lk(streams_mu_);
                auto it = pending_open_.find(sid);
                if (it != pending_open_.end()) {
                    pend = it->second;
                    pending_open_.erase(it);
                }
            }
            if (pend) {
                std::lock_guard<std::mutex> lk(pend->mu);
                pend->ok = true;
                pend->ready = true;
                pend->cv.notify_all();
            }
            break;
        }
        case op::OPEN_ERR: {
            std::shared_ptr<PendingOpen> pend;
            {
                std::lock_guard<std::mutex> lk(streams_mu_);
                auto it = pending_open_.find(sid);
                if (it != pending_open_.end()) {
                    pend = it->second;
                    pending_open_.erase(it);
                }
                streams_.erase(sid);
                metrics_->active_streams.store(streams_.size(), std::memory_order_relaxed);
            }
            if (pend) {
                std::lock_guard<std::mutex> lk(pend->mu);
                pend->ok = false;
                pend->err = "Stream open failed";
                pend->ready = true;
                pend->cv.notify_all();
            }
            break;
        }
        case op::DATA: {
            handle_stream_data(sid, flags_val, payload, plen);
            break;
        }
        case op::FIN: {
            std::shared_ptr<WfpStream::InternalState> st;
            bool local_done = false;
            {
                std::lock_guard<std::mutex> lk(streams_mu_);
                auto it = streams_.find(sid);
                if (it != streams_.end()) st = it->second;
            }
            if (st) {
                {
                    std::lock_guard<std::mutex> slk(st->mu);
                    st->remote_ended = true;
                    local_done = st->local_ended;
                    st->cv_rx.notify_all();
                }
                if (local_done) {
                    cleanup_stream_if_ended(sid);
                }
            }
            break;
        }
        case op::RST: {
            std::shared_ptr<WfpStream::InternalState> st;
            {
                std::lock_guard<std::mutex> lk(streams_mu_);
                auto it = streams_.find(sid);
                if (it != streams_.end()) {
                    st = it->second;
                    streams_.erase(it);
                    metrics_->active_streams.store(streams_.size(), std::memory_order_relaxed);
                }
            }
            if (st) {
                std::lock_guard<std::mutex> slk(st->mu);
                st->reset = true;
                st->cv_rx.notify_all();
                st->cv_tx.notify_all();
            }
            break;
        }
        case op::WINDOW: {
            if (plen >= 4) {
                uint32_t inc = static_cast<uint32_t>(payload[0]) |
                               (static_cast<uint32_t>(payload[1]) << 8) |
                               (static_cast<uint32_t>(payload[2]) << 16) |
                               (static_cast<uint32_t>(payload[3]) << 24);
                std::shared_ptr<WfpStream::InternalState> st;
                {
                    std::lock_guard<std::mutex> lk(streams_mu_);
                    auto it = streams_.find(sid);
                    if (it != streams_.end()) st = it->second;
                }
                if (st) {
                    std::lock_guard<std::mutex> slk(st->mu);
                    st->send_window += inc;
                    st->cv_tx.notify_all();
                }
            }
            break;
        }
        case op::PING: {
            enqueue_control(0, op::PONG, std::vector<uint8_t>(payload, payload + plen), flags::CONTROL);
            break;
        }
        case op::PONG: {
            if (plen == 8) {
                uint64_t nonce = 0;
                std::memcpy(&nonce, payload, 8);
                std::lock_guard<std::mutex> lk(ping_mu_);
                auto it = pending_pings_.find(nonce);
                if (it != pending_pings_.end()) {
                    auto us = std::chrono::duration_cast<std::chrono::microseconds>(
                                  std::chrono::steady_clock::now() - it->second)
                                  .count();
                    metrics_->rtt_us.store(static_cast<uint64_t>(us), std::memory_order_relaxed);
                    pending_pings_.erase(it);
                }
            }
            break;
        }
        case op::REKEY: {
            if (plen == 32) {
                Bytes32 new_km{};
                std::memcpy(new_km.data(), payload, 32);
                uint32_t next_ep = rx_epoch_.fetch_add(1, std::memory_order_acq_rel) + 1;
                rx_keys_ = ratchet_directional_keys(rx_keys_, new_km, next_ep);
                recv_ctr_ = 0;
                secure_zero(new_km.data(), new_km.size());
                metrics_->rekey_count.fetch_add(1, std::memory_order_relaxed);
            }
            break;
        }
        case op::CLOSE: {
            shutdown_all();
            break;
        }
        default: {
            std::lock_guard<std::mutex> lk(out_mu_);
            out_queue_.push_back(OutboundCmd{OutboundCmd::Pad, 0, 0, 0, {}});
            out_cv_.notify_one();
            break;
        }
    }
}

std::shared_ptr<WfpStream> WfpSession::open_stream(const std::string& target, bool proxy, bool extend) {
    if (closed_.load(std::memory_order_relaxed)) {
        throw std::runtime_error("Session closed");
    }
    uint16_t sid = 0;
    auto pend = std::make_shared<PendingOpen>();
    {
        std::lock_guard<std::mutex> lk(streams_mu_);
        if (streams_.size() >= kMaxStreams) {
            throw std::runtime_error("Too many concurrent streams");
        }
        while (next_sid_ == 0 || streams_.count(next_sid_)) {
            next_sid_ = static_cast<uint16_t>(next_sid_ + 1);
        }
        sid = next_sid_;
        next_sid_ = static_cast<uint16_t>(next_sid_ + 1);
        if (next_sid_ == 0) next_sid_ = 1;

        pend->stream = std::make_shared<WfpStream>(sid, proxy, shared_from_this());
        streams_[sid] = pend->stream->internal();
        pending_open_[sid] = pend;
        metrics_->active_streams.store(streams_.size(), std::memory_order_relaxed);
    }

    uint8_t op_code = extend ? op::EXTEND : op::OPEN;
    uint8_t f = flags::CONTROL | (proxy ? flags::PROXY : 0);
    enqueue_control(sid, op_code, std::vector<uint8_t>(target.begin(), target.end()), f);

    std::unique_lock<std::mutex> lk(pend->mu);
    if (!pend->cv.wait_for(lk, std::chrono::seconds(10), [&] { return pend->ready; })) {
        std::lock_guard<std::mutex> slk(streams_mu_);
        pending_open_.erase(sid);
        streams_.erase(sid);
        throw std::runtime_error("Stream open timeout");
    }
    if (!pend->ok) {
        throw std::runtime_error(pend->err.empty() ? "Stream open failed" : pend->err);
    }
    return pend->stream;
}

void WfpSession::trigger_rekey() {
    std::lock_guard<std::mutex> lk(out_mu_);
    if (!closed_.load(std::memory_order_relaxed)) {
        out_queue_.push_back(OutboundCmd{OutboundCmd::Rekey, 0, 0, 0, {}});
        out_cv_.notify_one();
    }
}

void WfpSession::send_ping() {
    uint64_t nonce = csprng_u64();
    {
        std::lock_guard<std::mutex> lk(ping_mu_);
        pending_pings_[nonce] = std::chrono::steady_clock::now();
    }
    std::vector<uint8_t> p(8);
    std::memcpy(p.data(), &nonce, 8);
    enqueue_control(0, op::PING, std::move(p), flags::CONTROL | flags::KEEPALIVE);
}

void WfpSession::corrupt_af_for_test() {
    corrupt_af_.store(true, std::memory_order_relaxed);
}

uint32_t WfpSession::send_epoch() const {
    return tx_epoch_.load(std::memory_order_relaxed);
}

uint32_t WfpSession::recv_epoch() const {
    return rx_epoch_.load(std::memory_order_relaxed);
}

bool WfpSession::is_closed() const {
    return closed_.load(std::memory_order_relaxed);
}

void WfpSession::close() {
    {
        std::lock_guard<std::mutex> lk(out_mu_);
        if (!closed_.load(std::memory_order_relaxed)) {
            out_queue_.push_back(OutboundCmd{OutboundCmd::Close, 0, 0, 0, {}});
            out_cv_.notify_one();
        }
    }
    shutdown_all();
}

void WfpSession::wait_closed() {
    std::unique_lock<std::mutex> lk(close_mu_);
    close_cv_.wait(lk, [&] { return closed_.load(std::memory_order_relaxed); });
}

void WfpSession::shutdown_all() {
    if (closed_.exchange(true, std::memory_order_seq_cst)) return;
    out_cv_.notify_all();
    channel_->close();

    {
        std::lock_guard<std::mutex> lk(streams_mu_);
        for (auto& [sid, pend] : pending_open_) {
            std::lock_guard<std::mutex> plk(pend->mu);
            pend->ok = false;
            pend->err = "Session closed";
            pend->ready = true;
            pend->cv.notify_all();
        }
        pending_open_.clear();

        for (auto& [sid, st] : streams_) {
            std::lock_guard<std::mutex> slk(st->mu);
            st->remote_ended = true;
            st->local_ended = true;
            st->cv_rx.notify_all();
            st->cv_tx.notify_all();
        }
        streams_.clear();
        metrics_->active_streams.store(0, std::memory_order_relaxed);
    }

    {
        std::lock_guard<std::mutex> lk(close_mu_);
        close_cv_.notify_all();
    }
}

} // namespace wfp
