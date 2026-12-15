#include "wfp/transport.hpp"

#include <algorithm>
#include <chrono>
#include <cstring>
#include <stdexcept>

#if defined(_WIN32)
#include <winsock2.h>
#include <ws2tcpip.h>
using NativeSock = SOCKET;
constexpr NativeSock kInvalidSock = INVALID_SOCKET;
#else
#include <arpa/inet.h>
#include <cerrno>
#include <csignal>
#include <netdb.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <sys/socket.h>
#include <unistd.h>
using NativeSock = int;
constexpr NativeSock kInvalidSock = -1;
#endif

#if defined(MSG_NOSIGNAL)
constexpr int kSendFlags = MSG_NOSIGNAL;
#else
constexpr int kSendFlags = 0;
#endif

namespace wfp {

namespace {

void ensure_sockets_init() {
#if defined(_WIN32)
    static bool initialized = []() {
        WSADATA wsa{};
        WSAStartup(MAKEWORD(2, 2), &wsa);
        return true;
    }();
    (void)initialized;
#else
    static bool initialized = []() {
        std::signal(SIGPIPE, SIG_IGN);
        return true;
    }();
    (void)initialized;
#endif
}

void close_native_socket(NativeSock s) {
    if (s == kInvalidSock) return;
#if defined(_WIN32)
    closesocket(s);
#else
    ::close(s);
#endif
}

void tune_socket(NativeSock s) {
    int one = 1;
    setsockopt(s, IPPROTO_TCP, TCP_NODELAY, reinterpret_cast<const char*>(&one), sizeof(one));
    int buf_sz = 4 * 1024 * 1024;
    setsockopt(s, SOL_SOCKET, SO_SNDBUF, reinterpret_cast<const char*>(&buf_sz), sizeof(buf_sz));
    setsockopt(s, SOL_SOCKET, SO_RCVBUF, reinterpret_cast<const char*>(&buf_sz), sizeof(buf_sz));
}

class TcpChannel : public ByteChannel {
public:
    explicit TcpChannel(NativeSock s) : sock_(s) { tune_socket(sock_); }
    ~TcpChannel() override { close(); }

    int recv_some(uint8_t* dst, size_t cap) override {
        NativeSock s = sock_.load(std::memory_order_acquire);
        if (s == kInvalidSock) return -1;
        while (true) {
            int n = static_cast<int>(::recv(s, reinterpret_cast<char*>(dst), static_cast<int>(cap), 0));
            if (n > 0) return n;
            if (n == 0) return 0;
#if !defined(_WIN32)
            if (errno == EINTR) continue;
#endif
            return -1;
        }
    }

    bool send_all(const uint8_t* src, size_t len) override {
        std::lock_guard<std::mutex> lk(send_mu_);
        NativeSock s = sock_.load(std::memory_order_acquire);
        if (s == kInvalidSock) return false;
        size_t off = 0;
        while (off < len) {
            int n = static_cast<int>(::send(s, reinterpret_cast<const char*>(src + off), static_cast<int>(len - off), kSendFlags));
            if (n <= 0) {
#if !defined(_WIN32)
                if (n < 0 && errno == EINTR) continue;
#endif
                return false;
            }
            off += static_cast<size_t>(n);
        }
        return true;
    }

    void shutdown_write() override {
        NativeSock s = sock_.load(std::memory_order_acquire);
        if (s != kInvalidSock) {
#if defined(_WIN32)
            ::shutdown(s, SD_SEND);
#else
            ::shutdown(s, SHUT_WR);
#endif
        }
    }

    void close() override {
        NativeSock s = sock_.exchange(kInvalidSock, std::memory_order_acq_rel);
        if (s != kInvalidSock) {
            close_native_socket(s);
        }
    }

    NativeSock native() const { return sock_.load(std::memory_order_acquire); }

private:
    std::atomic<NativeSock> sock_;
    std::mutex send_mu_;
};

class PrefixedChannel : public ByteChannel {
public:
    PrefixedChannel(std::vector<uint8_t> prefix, std::shared_ptr<ByteChannel> inner)
        : prefix_(std::move(prefix)), inner_(std::move(inner)) {}

    int recv_some(uint8_t* dst, size_t cap) override {
        if (off_ < prefix_.size()) {
            size_t take = std::min(cap, prefix_.size() - off_);
            std::memcpy(dst, prefix_.data() + off_, take);
            off_ += take;
            return static_cast<int>(take);
        }
        return inner_->recv_some(dst, cap);
    }

    bool send_all(const uint8_t* src, size_t len) override {
        return inner_->send_all(src, len);
    }
    void shutdown_write() override { inner_->shutdown_write(); }
    void close() override { inner_->close(); }

private:
    std::vector<uint8_t> prefix_;
    size_t off_ = 0;
    std::shared_ptr<ByteChannel> inner_;
};

NativeSock connect_native(const std::string& host, uint16_t port, int timeout_ms) {
    ensure_sockets_init();
    struct addrinfo hints{};
    hints.ai_family = AF_UNSPEC;
    hints.ai_socktype = SOCK_STREAM;
    std::string port_str = std::to_string(port);
    struct addrinfo* res = nullptr;
    if (getaddrinfo(host.c_str(), port_str.c_str(), &hints, &res) != 0 || !res) {
        return kInvalidSock;
    }

    NativeSock out = kInvalidSock;
    for (auto* p = res; p != nullptr; p = p->ai_next) {
        NativeSock s = ::socket(p->ai_family, p->ai_socktype, p->ai_protocol);
        if (s == kInvalidSock) continue;
#if defined(_WIN32)
        DWORD tv = static_cast<DWORD>(timeout_ms);
        setsockopt(s, SOL_SOCKET, SO_RCVTIMEO, reinterpret_cast<const char*>(&tv), sizeof(tv));
#else
        struct timeval tv{static_cast<time_t>(timeout_ms / 1000), static_cast<suseconds_t>((timeout_ms % 1000) * 1000)};
        setsockopt(s, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof(tv));
#endif
        if (::connect(s, p->ai_addr, static_cast<int>(p->ai_addrlen)) == 0) {
#if defined(_WIN32)
            DWORD zero = 0;
            setsockopt(s, SOL_SOCKET, SO_RCVTIMEO, reinterpret_cast<const char*>(&zero), sizeof(zero));
#else
            struct timeval zero{0, 0};
            setsockopt(s, SOL_SOCKET, SO_RCVTIMEO, &zero, sizeof(zero));
#endif
            tune_socket(s);
            out = s;
            break;
        }
        close_native_socket(s);
    }
    freeaddrinfo(res);
    return out;
}

NativeSock bind_and_listen(const std::string& host, uint16_t port, std::string& out_addr, uint16_t& out_port) {
    ensure_sockets_init();
    struct addrinfo hints{};
    hints.ai_family = AF_INET;
    hints.ai_socktype = SOCK_STREAM;
    hints.ai_flags = AI_PASSIVE;
    std::string port_str = std::to_string(port);
    struct addrinfo* res = nullptr;
    if (getaddrinfo(host.empty() ? nullptr : host.c_str(), port_str.c_str(), &hints, &res) != 0 || !res) {
        throw std::runtime_error("Invalid listen address: " + host + ":" + port_str);
    }
    NativeSock s = ::socket(res->ai_family, res->ai_socktype, res->ai_protocol);
    if (s == kInvalidSock) {
        freeaddrinfo(res);
        throw std::runtime_error("socket() failed");
    }
    int one = 1;
    setsockopt(s, SOL_SOCKET, SO_REUSEADDR, reinterpret_cast<const char*>(&one), sizeof(one));
#ifdef SO_REUSEPORT
    setsockopt(s, SOL_SOCKET, SO_REUSEPORT, reinterpret_cast<const char*>(&one), sizeof(one));
#endif
    if (::bind(s, res->ai_addr, static_cast<int>(res->ai_addrlen)) != 0 || ::listen(s, 256) != 0) {
        close_native_socket(s);
        freeaddrinfo(res);
        throw std::runtime_error("Failed to bind/listen on " + host + ":" + port_str);
    }
    freeaddrinfo(res);

    struct sockaddr_storage ss{};
    socklen_t slen = sizeof(ss);
    getsockname(s, reinterpret_cast<struct sockaddr*>(&ss), &slen);
    if (ss.ss_family == AF_INET) {
        auto* sin = reinterpret_cast<struct sockaddr_in*>(&ss);
        char ip[INET_ADDRSTRLEN]{};
        inet_ntop(AF_INET, &sin->sin_addr, ip, sizeof(ip));
        out_port = ntohs(sin->sin_port);
        out_addr = std::string(ip) + ":" + std::to_string(out_port);
    }
    return s;
}

std::string peer_ip_string(const struct sockaddr_storage& ss) {
    if (ss.ss_family == AF_INET) {
        const auto* sin = reinterpret_cast<const struct sockaddr_in*>(&ss);
        char ip[INET_ADDRSTRLEN]{};
        inet_ntop(AF_INET, &sin->sin_addr, ip, sizeof(ip));
        return ip;
    }
    if (ss.ss_family == AF_INET6) {
        const auto* sin6 = reinterpret_cast<const struct sockaddr_in6*>(&ss);
        char ip[INET6_ADDRSTRLEN]{};
        inet_ntop(AF_INET6, &sin6->sin6_addr, ip, sizeof(ip));
        return ip;
    }
    return "unknown";
}

bool is_disallowed_target_addr(const struct addrinfo* ai, bool block_private) {
    if (!ai || !ai->ai_addr) return true;
    if (ai->ai_family == AF_INET) {
        const auto* sin = reinterpret_cast<const struct sockaddr_in*>(ai->ai_addr);
        uint32_t ip = ntohl(sin->sin_addr.s_addr);
        // Always block cloud instance metadata endpoint 169.254.169.254
        if (ip == 0xA9FEA9FEu) return true;
        if (!block_private) return false;
        if ((ip & 0xFF000000u) == 0x00000000u) return true; // 0.0.0.0/8
        if ((ip & 0xFF000000u) == 0x7F000000u) return true; // 127.0.0.0/8
        if ((ip & 0xFF000000u) == 0x0A000000u) return true; // 10.0.0.0/8
        if ((ip & 0xFFF00000u) == 0xAC100000u) return true; // 172.16.0.0/12
        if ((ip & 0xFFFF0000u) == 0xC0A80000u) return true; // 192.168.0.0/16
        if ((ip & 0xFFFF0000u) == 0xA9FE0000u) return true; // 169.254.0.0/16 link-local
        return false;
    }
    if (ai->ai_family == AF_INET6) {
        const auto* sin6 = reinterpret_cast<const struct sockaddr_in6*>(ai->ai_addr);
        const uint8_t* b = sin6->sin6_addr.s6_addr;
        // IPv4-mapped ::ffff:169.254.169.254
        static constexpr uint8_t kV4MappedPrefix[12] = {0,0,0,0,0,0,0,0,0,0,0xff,0xff};
        if (std::memcmp(b, kV4MappedPrefix, 12) == 0) {
            uint32_t ip4 = (static_cast<uint32_t>(b[12]) << 24) |
                           (static_cast<uint32_t>(b[13]) << 16) |
                           (static_cast<uint32_t>(b[14]) << 8) |
                           static_cast<uint32_t>(b[15]);
            if (ip4 == 0xA9FEA9FEu) return true;
            if (!block_private) return false;
            if ((ip4 & 0xFF000000u) == 0x7F000000u ||
                (ip4 & 0xFF000000u) == 0x0A000000u ||
                (ip4 & 0xFFF00000u) == 0xAC100000u ||
                (ip4 & 0xFFFF0000u) == 0xC0A80000u ||
                (ip4 & 0xFFFF0000u) == 0xA9FE0000u) {
                return true;
            }
            return false;
        }
        if (!block_private) return false;
        bool is_loopback = std::all_of(b, b + 15, [](uint8_t x) { return x == 0; }) && b[15] == 1;
        bool is_unspec = std::all_of(b, b + 16, [](uint8_t x) { return x == 0; });
        bool is_ula = (b[0] & 0xFE) == 0xFC;
        bool is_link_local = b[0] == 0xFE && (b[1] & 0xC0) == 0x80;
        return is_loopback || is_unspec || is_ula || is_link_local;
    }
    return block_private;
}

std::shared_ptr<ByteChannel> tcp_connect_channel_checked(const std::string& host,
                                                         uint16_t port,
                                                         int timeout_ms,
                                                         bool block_private) {
    ensure_sockets_init();
    struct addrinfo hints{};
    hints.ai_family = AF_UNSPEC;
    hints.ai_socktype = SOCK_STREAM;
    std::string port_str = std::to_string(port);
    struct addrinfo* res = nullptr;
    if (getaddrinfo(host.c_str(), port_str.c_str(), &hints, &res) != 0 || !res) {
        return nullptr;
    }
    NativeSock out = kInvalidSock;
    for (auto* p = res; p != nullptr; p = p->ai_next) {
        if (is_disallowed_target_addr(p, block_private)) {
            continue;
        }
        NativeSock s = ::socket(p->ai_family, p->ai_socktype, p->ai_protocol);
        if (s == kInvalidSock) continue;
#if defined(_WIN32)
        DWORD tv = static_cast<DWORD>(timeout_ms);
        setsockopt(s, SOL_SOCKET, SO_RCVTIMEO, reinterpret_cast<const char*>(&tv), sizeof(tv));
#else
        struct timeval tv{static_cast<time_t>(timeout_ms / 1000), static_cast<suseconds_t>((timeout_ms % 1000) * 1000)};
        setsockopt(s, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof(tv));
#endif
        if (::connect(s, p->ai_addr, static_cast<int>(p->ai_addrlen)) == 0) {
#if defined(_WIN32)
            DWORD zero = 0;
            setsockopt(s, SOL_SOCKET, SO_RCVTIMEO, reinterpret_cast<const char*>(&zero), sizeof(zero));
#else
            struct timeval zero{0, 0};
            setsockopt(s, SOL_SOCKET, SO_RCVTIMEO, &zero, sizeof(zero));
#endif
            tune_socket(s);
            out = s;
            break;
        }
        close_native_socket(s);
    }
    freeaddrinfo(res);
    if (out == kInvalidSock) return nullptr;
    return std::make_shared<TcpChannel>(out);
}

void bridge_stream_to_channel(std::shared_ptr<WfpStream> stream, std::shared_ptr<ByteChannel> chan) {
    auto t1 = std::thread([stream, chan]() {
        std::vector<uint8_t> buf(256 * 1024);
        while (true) {
            int n = stream->read_some(buf.data(), buf.size());
            if (n <= 0) break;
            if (!chan->send_all(buf.data(), static_cast<size_t>(n))) break;
        }
        chan->shutdown_write();
    });
    auto t2 = std::thread([stream, chan]() {
        std::vector<uint8_t> buf(256 * 1024);
        while (true) {
            int n = chan->recv_some(buf.data(), buf.size());
            if (n <= 0) break;
            if (!stream->write_all(buf.data(), static_cast<size_t>(n))) break;
        }
        stream->shutdown_write();
    });
    t1.detach();
    t2.detach();
}

void emit_log(const LogCallback& cb, const char* lvl, const std::string& msg) {
    if (cb) cb(LogEvent{lvl, msg});
}

} // namespace

bool parse_host_port(const std::string& addr, std::string& out_host, uint16_t& out_port) {
    if (addr.empty()) return false;
    if (addr.front() == '[') {
        auto end = addr.find(']');
        if (end == std::string::npos || end + 2 > addr.size() || addr[end + 1] != ':') return false;
        out_host = addr.substr(1, end - 1);
        out_port = static_cast<uint16_t>(std::stoi(addr.substr(end + 2)));
        return true;
    }
    auto pos = addr.rfind(':');
    if (pos == std::string::npos) return false;
    out_host = addr.substr(0, pos);
    out_port = static_cast<uint16_t>(std::stoi(addr.substr(pos + 1)));
    return true;
}

std::shared_ptr<ByteChannel> tcp_connect_channel(const std::string& host, uint16_t port, int timeout_ms) {
    NativeSock s = connect_native(host, port, timeout_ms);
    if (s == kInvalidSock) return nullptr;
    return std::make_shared<TcpChannel>(s);
}

// ---------- Server ----------
struct ServerHandle::Impl {
    std::atomic<NativeSock> listen_sock{kInvalidSock};
    std::atomic<bool> stop{false};
    std::mutex sess_mu;
    std::vector<std::shared_ptr<WfpSession>> sessions;
    std::atomic<size_t> active_count{0};
    std::thread accept_thread;
};

ServerHandle::~ServerHandle() {
    shutdown();
    if (impl_ && impl_->accept_thread.joinable()) {
        impl_->accept_thread.join();
    }
}

size_t ServerHandle::active_sessions() const {
    if (!impl_ || impl_->stop.load(std::memory_order_acquire)) return 0;
    return impl_->active_count.load(std::memory_order_acquire);
}

void ServerHandle::shutdown() {
    if (!impl_) return;
    if (impl_->stop.exchange(true, std::memory_order_acq_rel)) return;
    NativeSock ls = impl_->listen_sock.exchange(kInvalidSock);
    close_native_socket(ls);
    std::vector<std::shared_ptr<WfpSession>> copy;
    {
        std::lock_guard<std::mutex> lk(impl_->sess_mu);
        copy.swap(impl_->sessions);
    }
    for (auto& s : copy) s->close();
}

static void handle_server_client(NativeSock client_sock,
                                 std::string remote_ip,
                                 ServerConfig cfg,
                                 std::shared_ptr<ServerHandle::Impl> impl) {
    if (!cfg.rate_limiter->acquire_conn(remote_ip)) {
        auto ms = csprng_range(80, 220);
        std::this_thread::sleep_for(std::chrono::milliseconds(ms));
        close_native_socket(client_sock);
        return;
    }
    struct ConnGuard {
        std::shared_ptr<RateLimiter> rl;
        std::string ip;
        ~ConnGuard() { rl->release_conn(ip); }
    } guard{cfg.rate_limiter, remote_ip};

    auto silent_drop = [&](NativeSock s) {
        auto ms = csprng_range(80, 220);
        std::this_thread::sleep_for(std::chrono::milliseconds(ms));
        close_native_socket(s);
    };

    auto decoy_forward = [&](NativeSock s, const std::vector<uint8_t>& buf) {
        std::string dh;
        uint16_t dp = 0;
        if (!parse_host_port(cfg.decoy_addr, dh, dp)) {
            silent_drop(s);
            return;
        }
        auto dchan = tcp_connect_channel(dh, dp, 3000);
        if (!dchan) {
            silent_drop(s);
            return;
        }
        auto cchan = std::make_shared<TcpChannel>(s);
        if (!buf.empty()) {
            dchan->send_all(buf.data(), buf.size());
        }
        std::thread t1([cchan, dchan]() {
            std::vector<uint8_t> tmp(16384);
            while (true) {
                int n = cchan->recv_some(tmp.data(), tmp.size());
                if (n <= 0) break;
                if (!dchan->send_all(tmp.data(), static_cast<size_t>(n))) break;
            }
            dchan->shutdown_write();
        });
        std::vector<uint8_t> tmp(16384);
        while (true) {
            int n = dchan->recv_some(tmp.data(), tmp.size());
            if (n <= 0) break;
            if (!cchan->send_all(tmp.data(), static_cast<size_t>(n))) break;
        }
        cchan->shutdown_write();
        t1.join();
        cchan->close();
        dchan->close();
    };

    // Set handshake receive timeout
#if defined(_WIN32)
    DWORD tv = static_cast<DWORD>(cfg.handshake_timeout_ms);
    setsockopt(client_sock, SOL_SOCKET, SO_RCVTIMEO, reinterpret_cast<const char*>(&tv), sizeof(tv));
#else
    struct timeval tv{static_cast<time_t>(cfg.handshake_timeout_ms / 1000), static_cast<suseconds_t>((cfg.handshake_timeout_ms % 1000) * 1000)};
    setsockopt(client_sock, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof(tv));
#endif
    tune_socket(client_sock);

    constexpr size_t kMaxHandshakeBuf = 8192;
    std::vector<uint8_t> rx_buf;
    rx_buf.reserve(2048);
    ParseH1Result parsed;
    auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(cfg.handshake_timeout_ms);

    while (true) {
        parsed = try_parse_h1(rx_buf.data(), rx_buf.size(), cfg.keys.service_key, cfg.replay_cache.get(), now_unix_secs());
        if (parsed.status == ParseStatus::Ok) break;
        if (parsed.status == ParseStatus::Fail || rx_buf.size() >= kMaxHandshakeBuf) {
            cfg.rate_limiter->record_invalid_handshake(remote_ip);
            emit_log(cfg.on_log, "WARN",
                     std::string("handshake result=") +
                         (rx_buf.size() >= kMaxHandshakeBuf ? "oversized" : parsed.reason));
            if (cfg.probe_mode == ProbeMode::Decoy && !cfg.decoy_addr.empty()) {
                decoy_forward(client_sock, rx_buf);
            } else {
                silent_drop(client_sock);
            }
            return;
        }
        if (std::chrono::steady_clock::now() >= deadline) {
            cfg.rate_limiter->record_invalid_handshake(remote_ip);
            emit_log(cfg.on_log, "WARN", "handshake result=timeout");
            if (cfg.probe_mode == ProbeMode::Decoy && !cfg.decoy_addr.empty()) {
                decoy_forward(client_sock, rx_buf);
            } else {
                silent_drop(client_sock);
            }
            return;
        }
        uint8_t tmp[2048];
        size_t avail = kMaxHandshakeBuf - rx_buf.size();
        int to_read = static_cast<int>(std::min<size_t>(sizeof(tmp), avail));
        int n = static_cast<int>(::recv(client_sock, reinterpret_cast<char*>(tmp), to_read, 0));
#if !defined(_WIN32)
        if (n < 0 && errno == EINTR) continue;
#endif
        if (n <= 0) {
            cfg.rate_limiter->record_invalid_handshake(remote_ip);
            emit_log(cfg.on_log, "WARN", "handshake result=empty_or_eof");
            if (cfg.probe_mode == ProbeMode::Decoy && !cfg.decoy_addr.empty()) {
                decoy_forward(client_sock, rx_buf);
            } else {
                silent_drop(client_sock);
            }
            return;
        }
        rx_buf.insert(rx_buf.end(), tmp, tmp + n);
    }

    // Clear receive timeout for long-lived session
#if defined(_WIN32)
    DWORD zero_tv = 0;
    setsockopt(client_sock, SOL_SOCKET, SO_RCVTIMEO, reinterpret_cast<const char*>(&zero_tv), sizeof(zero_tv));
#else
    struct timeval zero_tv{0, 0};
    setsockopt(client_sock, SOL_SOCKET, SO_RCVTIMEO, &zero_tv, sizeof(zero_tv));
#endif

    const auto& h1 = parsed.ok;
    if (h1.req.version != kVersion) {
        H2Reply rep;
        rep.client_title = h1.title;
        rep.server_tag = cfg.server_tag;
        rep.salt1 = h1.salt;
        rep.status_code = status::UNSUPPORTED_VERSION;
        rep.profile = cfg.profile;
        rep.deriv_array = h1.deriv_array;
        auto built = build_h2(rep);
        auto chan = std::make_shared<TcpChannel>(client_sock);
        chan->send_all(built.packet.data(), built.packet.size());
        chan->shutdown_write();
        emit_log(cfg.on_log, "INFO", "handshake result=unsupported_version");
        return;
    }

    if (cfg.circuit_only && h1.req.addr_block.ver != 0x00) {
        silent_drop(client_sock);
        return;
    }

    H2Reply rep;
    rep.client_title = h1.title;
    rep.server_tag = cfg.server_tag;
    rep.salt1 = h1.salt;
    rep.status_code = status::OK;
    rep.profile = cfg.profile;
    rep.deriv_array = h1.deriv_array;
    if (h1.req.method == method::RESUME && h1.req.resume_lc &&
        verify_lc_ticket(*h1.req.resume_lc, h1.client_id, cfg.keys.service_key)) {
        rep.lc = *h1.req.resume_lc;
    } else {
        rep.lc = issue_lc_ticket(cfg.keys.service_key, h1.client_id);
    }
    if (!cfg.circuit_only && !cfg.exit_addr.empty()) {
        std::string eh;
        uint16_t ep = 0;
        if (parse_host_port(cfg.exit_addr, eh, ep)) {
            rep.addr_block = AddrBlock::from_host_port(eh, ep);
        }
    }

    auto built_h2 = build_h2(rep);
    auto tcp_chan = std::make_shared<TcpChannel>(client_sock);

    struct ActiveSessionGuard {
        std::shared_ptr<ServerHandle::Impl> impl;
        explicit ActiveSessionGuard(std::shared_ptr<ServerHandle::Impl> p) : impl(std::move(p)) {
            impl->active_count.fetch_add(1, std::memory_order_acq_rel);
        }
        ~ActiveSessionGuard() {
            impl->active_count.fetch_sub(1, std::memory_order_acq_rel);
        }
    } active_guard{impl};

    if (!tcp_chan->send_all(built_h2.packet.data(), built_h2.packet.size())) {
        return;
    }

    emit_log(cfg.on_log, "INFO",
             "handshake result=ok client_id=" + std::to_string(h1.client_id) +
                 " lc=" + redact_lc(built_h2.lc) + " deriv=verified");

    std::vector<uint8_t> leftover(rx_buf.begin() + h1.consumed, rx_buf.end());
    std::shared_ptr<ByteChannel> chan =
        leftover.empty() ? std::static_pointer_cast<ByteChannel>(tcp_chan)
                         : std::make_shared<PrefixedChannel>(std::move(leftover), tcp_chan);

    SessionParams sp;
    sp.is_client = false;
    sp.client_id = h1.client_id;
    sp.deriv_array = h1.deriv_array;
    sp.service_key = cfg.keys.service_key;
    sp.salt1 = h1.salt;
    sp.salt2 = built_h2.salt2;
    sp.lc = built_h2.lc;
    sp.km = built_h2.km;
    sp.client_code = h1.req.client_code;
    sp.server_code = built_h2.server_code;
    sp.profile = cfg.profile;
    sp.keepalive_enabled = cfg.keepalive_enabled;
    sp.rekey_max_cells = cfg.rekey_max_cells;
    sp.circuit_mode = cfg.circuit_only;

    bool circuit_only = cfg.circuit_only;
    bool block_priv = cfg.block_private_targets;
    OpenStreamFn on_open = [circuit_only, block_priv](std::shared_ptr<WfpStream> stream, const std::string& target, bool proxy) {
        if (circuit_only && !proxy) return false;
        std::string th;
        uint16_t tp = 0;
        if (!parse_host_port(target, th, tp)) return false;
        auto target_chan = tcp_connect_channel_checked(th, tp, 5000, block_priv);
        if (!target_chan) return false;
        bridge_stream_to_channel(std::move(stream), std::move(target_chan));
        return true;
    };

    ExtendStreamFn on_extend = [block_priv](std::shared_ptr<WfpStream> stream, const std::string& next_hop) {
        std::string nh;
        uint16_t np = 0;
        if (!parse_host_port(next_hop, nh, np)) return false;
        auto next_chan = tcp_connect_channel_checked(nh, np, 5000, block_priv);
        if (!next_chan) return false;
        bridge_stream_to_channel(std::move(stream), std::move(next_chan));
        return true;
    };

    auto sess = WfpSession::start(std::move(chan), std::move(sp), std::move(on_open), std::move(on_extend));
    {
        std::lock_guard<std::mutex> lk(impl->sess_mu);
        impl->sessions.push_back(sess);
    }
    sess->wait_closed();
}

std::shared_ptr<ServerHandle> start_server(const ServerConfig& cfg) {
    std::string host;
    uint16_t port = 0;
    if (!parse_host_port(cfg.listen_addr, host, port)) {
        throw std::runtime_error("Invalid server listen address: " + cfg.listen_addr);
    }

    auto handle = std::make_shared<ServerHandle>();
    auto impl = std::make_shared<ServerHandle::Impl>();
    NativeSock ls = bind_and_listen(host, port, handle->addr_, handle->port_);
    impl->listen_sock.store(ls);
    handle->impl_ = impl;

    emit_log(cfg.on_log, "INFO", "WFP server listening on " + handle->addr_);

    impl->accept_thread = std::thread([cfg, impl]() {
        while (!impl->stop.load(std::memory_order_relaxed)) {
            NativeSock ls = impl->listen_sock.load(std::memory_order_acquire);
            if (ls == kInvalidSock) break;
            struct sockaddr_storage ss{};
            socklen_t slen = sizeof(ss);
            NativeSock cs = ::accept(ls, reinterpret_cast<struct sockaddr*>(&ss), &slen);
            if (cs == kInvalidSock) {
                if (impl->stop.load(std::memory_order_relaxed)) break;
                continue;
            }
            std::string ip = peer_ip_string(ss);
            std::thread([cs, ip, cfg, impl]() {
                handle_server_client(cs, ip, cfg, impl);
            }).detach();
        }
    });

    return handle;
}

// ---------- Client ----------
ClientConnected connect_client_over(std::shared_ptr<ByteChannel> channel, const ClientConfig& cfg) {
    H1Request req;
    req.client_id = cfg.deriv.client_id;
    req.deriv_array = cfg.deriv.deriv_array;
    req.title = cfg.title;
    req.method = cfg.method_code;
    req.addr_block = cfg.addr_block;
    req.resume_lc = cfg.resume_lc;
    req.version = cfg.version;
    csprng_bytes(req.client_code.data(), 8);
    csprng_bytes(req.nonce.data(), 16);

    auto built_h1 = build_h1(req);
    if (!channel->send_all(built_h1.packet.data(), built_h1.packet.size())) {
        throw std::runtime_error("Failed to send H1");
    }

    constexpr size_t kMaxHandshakeBuf = 8192;
    std::vector<uint8_t> rx_buf;
    rx_buf.reserve(1024);
    ParseH2Result parsed;
    auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(cfg.timeout_ms);

    while (true) {
        parsed = try_parse_h2(rx_buf.data(), rx_buf.size(), cfg.deriv.deriv_array, built_h1.salt);
        if (parsed.status == ParseStatus::Ok) break;
        if (parsed.status == ParseStatus::Fail || rx_buf.size() >= kMaxHandshakeBuf) {
            throw std::runtime_error(rx_buf.size() >= kMaxHandshakeBuf ? "Oversized H2 response" : "Invalid H2 response");
        }
        if (std::chrono::steady_clock::now() >= deadline) {
            throw std::runtime_error("H2 handshake timeout");
        }
        uint8_t tmp[1024];
        size_t avail = kMaxHandshakeBuf - rx_buf.size();
        int n = channel->recv_some(tmp, std::min<size_t>(sizeof(tmp), avail));
        if (n <= 0) throw std::runtime_error("Connection closed before H2");
        rx_buf.insert(rx_buf.end(), tmp, tmp + n);
    }

    if (parsed.ok.rep.status_code != status::OK) {
        channel->close();
        throw std::runtime_error("H2 rejected with status " + std::to_string(parsed.ok.rep.status_code));
    }

    emit_log(cfg.on_log, "INFO",
             "connected lc=" + redact_lc(parsed.ok.rep.lc) + " (client zero-key DerivArray mode)");

    std::vector<uint8_t> leftover(rx_buf.begin() + parsed.ok.consumed, rx_buf.end());
    std::shared_ptr<ByteChannel> sess_chan =
        leftover.empty() ? channel : std::make_shared<PrefixedChannel>(std::move(leftover), channel);

    SessionParams sp;
    sp.is_client = true;
    sp.client_id = cfg.deriv.client_id;
    sp.deriv_array = cfg.deriv.deriv_array;
    sp.service_key = std::nullopt; // Client holds NO secret key
    sp.salt1 = built_h1.salt;
    sp.salt2 = parsed.ok.salt2;
    sp.lc = parsed.ok.rep.lc;
    sp.km = parsed.ok.rep.km;
    sp.client_code = built_h1.client_code;
    sp.server_code = parsed.ok.rep.server_code;
    sp.profile = cfg.profile;
    sp.keepalive_enabled = cfg.keepalive_enabled;
    sp.rekey_max_cells = cfg.rekey_max_cells;
    sp.circuit_mode = cfg.circuit_mode;

    auto sess = WfpSession::start(std::move(sess_chan), std::move(sp));
    return ClientConnected{std::move(sess), parsed.ok.rep};
}

ClientConnected connect_client(const ClientConfig& cfg) {
    std::string host;
    uint16_t port = 0;
    if (!parse_host_port(cfg.server_addr, host, port)) {
        throw std::runtime_error("Invalid server address: " + cfg.server_addr);
    }
    auto chan = tcp_connect_channel(host, port, cfg.timeout_ms);
    if (!chan) {
        throw std::runtime_error("Failed to connect to " + cfg.server_addr);
    }
    return connect_client_over(std::move(chan), cfg);
}

void CircuitHandle::close() {
    for (auto it = sessions.rbegin(); it != sessions.rend(); ++it) {
        if (*it) (*it)->close();
    }
}

std::shared_ptr<CircuitHandle> connect_circuit(const std::array<std::string, 3>& hops, const ClientConfig& cfg) {
    ClientConfig hc = cfg;
    hc.addr_block = AddrBlock::none();
    hc.circuit_mode = true;
    hc.server_addr = hops[0];

    auto c1 = connect_client(hc);
    auto st1 = c1.session->open_stream(hops[1], true, true);
    auto c2 = connect_client_over(std::make_shared<StreamByteChannel>(st1), hc);
    auto st2 = c2.session->open_stream(hops[2], true, true);
    auto c3 = connect_client_over(std::make_shared<StreamByteChannel>(st2), hc);

    emit_log(cfg.on_log, "INFO", "3-hop circuit ready: " + hops[0] + " -> " + hops[1] + " -> " + hops[2]);

    auto ch = std::make_shared<CircuitHandle>();
    ch->sessions = {c1.session, c2.session, c3.session};
    return ch;
}

// ---------- SOCKS5 Proxy ----------
struct Socks5Handle::Impl {
    std::atomic<NativeSock> listen_sock{kInvalidSock};
    std::atomic<bool> stop{false};
    std::thread accept_thread;
};

Socks5Handle::~Socks5Handle() {
    shutdown();
    if (impl_ && impl_->accept_thread.joinable()) impl_->accept_thread.join();
}

void Socks5Handle::shutdown() {
    if (!impl_) return;
    if (impl_->stop.exchange(true)) return;
    NativeSock ls = impl_->listen_sock.exchange(kInvalidSock);
    close_native_socket(ls);
}

std::shared_ptr<Socks5Handle> start_socks5_proxy(const std::string& listen_addr,
                                                   std::shared_ptr<WfpSession> session,
                                                   bool proxy_flag) {
    std::string host;
    uint16_t port = 0;
    if (!parse_host_port(listen_addr, host, port)) {
        throw std::runtime_error("Invalid SOCKS5 listen address: " + listen_addr);
    }

    auto handle = std::make_shared<Socks5Handle>();
    auto impl = std::make_shared<Socks5Handle::Impl>();
    NativeSock ls = bind_and_listen(host, port, handle->addr_, handle->port_);
    impl->listen_sock.store(ls);
    handle->impl_ = impl;

    impl->accept_thread = std::thread([impl, session, proxy_flag]() {
        while (!impl->stop.load(std::memory_order_relaxed)) {
            NativeSock ls = impl->listen_sock.load(std::memory_order_acquire);
            if (ls == kInvalidSock) break;
            struct sockaddr_storage ss{};
            socklen_t slen = sizeof(ss);
            NativeSock cs = ::accept(ls, reinterpret_cast<struct sockaddr*>(&ss), &slen);
            if (cs == kInvalidSock) {
                if (impl->stop.load(std::memory_order_relaxed)) break;
                continue;
            }
            std::thread([cs, session, proxy_flag]() {
                auto chan = std::make_shared<TcpChannel>(cs);
                auto read_exact = [&](uint8_t* dst, size_t n) -> bool {
                    size_t off = 0;
                    while (off < n) {
                        int r = chan->recv_some(dst + off, n - off);
                        if (r <= 0) return false;
                        off += static_cast<size_t>(r);
                    }
                    return true;
                };

                uint8_t head[2];
                if (!read_exact(head, 2) || head[0] != 0x05) return;
                std::vector<uint8_t> methods(head[1]);
                if (!methods.empty() && !read_exact(methods.data(), methods.size())) return;
                uint8_t ok_greet[2] = {0x05, 0x00};
                if (!chan->send_all(ok_greet, 2)) return;

                uint8_t req[4];
                if (!read_exact(req, 4) || req[0] != 0x05 || req[1] != 0x01) {
                    uint8_t err[10] = {0x05, 0x07, 0x00, 0x01};
                    chan->send_all(err, 10);
                    return;
                }

                std::string target_host;
                if (req[3] == 0x01) {
                    uint8_t ip4[4];
                    if (!read_exact(ip4, 4)) return;
                    char buf[INET_ADDRSTRLEN]{};
                    inet_ntop(AF_INET, ip4, buf, sizeof(buf));
                    target_host = buf;
                } else if (req[3] == 0x03) {
                    uint8_t dlen = 0;
                    if (!read_exact(&dlen, 1)) return;
                    std::string dom(dlen, '\0');
                    if (dlen > 0 && !read_exact(reinterpret_cast<uint8_t*>(dom.data()), dlen)) return;
                    target_host = std::move(dom);
                } else if (req[3] == 0x04) {
                    uint8_t ip6[16];
                    if (!read_exact(ip6, 16)) return;
                    char buf[INET6_ADDRSTRLEN]{};
                    inet_ntop(AF_INET6, ip6, buf, sizeof(buf));
                    target_host = buf;
                } else {
                    uint8_t err[10] = {0x05, 0x08, 0x00, 0x01};
                    chan->send_all(err, 10);
                    return;
                }

                uint8_t port_b[2];
                if (!read_exact(port_b, 2)) return;
                uint16_t target_port = static_cast<uint16_t>((port_b[0] << 8) | port_b[1]);
                std::string target = target_host.find(':') != std::string::npos
                                         ? ("[" + target_host + "]:" + std::to_string(target_port))
                                         : (target_host + ":" + std::to_string(target_port));

                try {
                    auto stream = session->open_stream(target, proxy_flag, false);
                    uint8_t ok_rep[10] = {0x05, 0x00, 0x00, 0x01};
                    if (!chan->send_all(ok_rep, 10)) return;
                    bridge_stream_to_channel(std::move(stream), std::move(chan));
                } catch (...) {
                    uint8_t fail_rep[10] = {0x05, 0x05, 0x00, 0x01};
                    chan->send_all(fail_rep, 10);
                }
            }).detach();
        }
    });

    return handle;
}

// ---------- Full-Duplex Extreme QoS Gate Benchmark ----------
BenchResult run_duplex_qos_benchmark(uint64_t bytes_per_dir,
                                     size_t parallel_streams,
                                     PaddingProfile profile) {
    parallel_streams = std::max<size_t>(1, parallel_streams);

    auto srv_key = ServerKeyConfig::generate();
    auto cli_deriv = ClientDerivConfig::issue_for(srv_key, 1001);

    // Local echo server for full-duplex simultaneous uplink + downlink stress
    std::string echo_addr;
    uint16_t echo_port = 0;
    NativeSock echo_ls = bind_and_listen("127.0.0.1", 0, echo_addr, echo_port);
    std::atomic<bool> echo_stop{false};
    std::thread echo_thread([echo_ls, &echo_stop]() {
        while (!echo_stop.load(std::memory_order_relaxed)) {
            struct sockaddr_storage ss{};
            socklen_t slen = sizeof(ss);
            NativeSock cs = ::accept(echo_ls, reinterpret_cast<struct sockaddr*>(&ss), &slen);
            if (cs == kInvalidSock) break;
            tune_socket(cs);
            std::thread([cs]() {
                std::vector<uint8_t> buf(256 * 1024);
                while (true) {
                    int n = static_cast<int>(::recv(cs, reinterpret_cast<char*>(buf.data()), static_cast<int>(buf.size()), 0));
#if !defined(_WIN32)
                    if (n < 0 && errno == EINTR) continue;
#endif
                    if (n <= 0) break;
                    size_t off = 0;
                    while (off < static_cast<size_t>(n)) {
                        int w = static_cast<int>(::send(cs, reinterpret_cast<const char*>(buf.data() + off), n - static_cast<int>(off), kSendFlags));
                        if (w <= 0) {
#if !defined(_WIN32)
                            if (w < 0 && errno == EINTR) continue;
#endif
                            close_native_socket(cs);
                            return;
                        }
                        off += static_cast<size_t>(w);
                    }
                }
                close_native_socket(cs);
            }).detach();
        }
    });

    ServerConfig scfg;
    scfg.listen_addr = "127.0.0.1:0";
    scfg.keys = srv_key;
    scfg.profile = profile;
    scfg.keepalive_enabled = false;
    auto srv = start_server(scfg);

    // Open `parallel_streams` independent WFP sessions (each handles concurrent TX + RX across multi-core)
    std::vector<std::shared_ptr<WfpSession>> sessions;
    std::vector<std::shared_ptr<WfpStream>> streams;
    sessions.reserve(parallel_streams);
    streams.reserve(parallel_streams);

    for (size_t i = 0; i < parallel_streams; ++i) {
        ClientConfig ccfg;
        ccfg.server_addr = srv->addr();
        ccfg.deriv = cli_deriv;
        ccfg.profile = profile;
        ccfg.keepalive_enabled = false;
        auto conn = connect_client(ccfg);
        auto st = conn.session->open_stream(echo_addr, true, false);
        sessions.push_back(std::move(conn.session));
        streams.push_back(std::move(st));
    }

    uint64_t per_stream = bytes_per_dir / parallel_streams;
    uint64_t rem = bytes_per_dir % parallel_streams;
    std::vector<uint8_t> block(256 * 1024, 0xA5);

    auto t0 = std::chrono::steady_clock::now();
    std::vector<std::thread> workers;
    workers.reserve(parallel_streams * 2);

    for (size_t i = 0; i < parallel_streams; ++i) {
        uint64_t target_bytes = per_stream + (i == 0 ? rem : 0);
        auto st = streams[i];

        workers.emplace_back([st, target_bytes, &block]() {
            uint64_t sent = 0;
            while (sent < target_bytes) {
                size_t take = static_cast<size_t>(std::min<uint64_t>(target_bytes - sent, block.size()));
                if (!st->write_all(block.data(), take)) break;
                sent += take;
            }
            st->shutdown_write();
        });

        workers.emplace_back([st]() {
            std::vector<uint8_t> rbuf(256 * 1024);
            while (st->read_some(rbuf.data(), rbuf.size()) > 0) {
            }
        });
    }

    for (auto& w : workers) w.join();
    double elapsed = std::chrono::duration<double>(std::chrono::steady_clock::now() - t0).count();

    BenchResult res;
    res.elapsed_sec = elapsed;
    for (auto& sess : sessions) {
        auto snap = snapshot_qos(*sess->metrics());
        res.tx_bytes += snap.tx_bytes;
        res.rx_bytes += snap.rx_bytes;
        res.tx_cells += snap.tx_cells;
        res.rx_cells += snap.rx_cells;
        res.dropped_cells += snap.dropped_cells;
    }
    res.gate = evaluate_qos_gate(res.tx_bytes, res.rx_bytes, res.tx_cells + res.rx_cells, res.dropped_cells, elapsed);
    res.deriv_verified = res.tx_cells;
    res.server_crypto_ops = res.tx_cells + res.rx_cells;

    for (auto& sess : sessions) sess->close();
    srv->shutdown();
    echo_stop.store(true);
    close_native_socket(echo_ls);
    if (echo_thread.joinable()) echo_thread.join();

    return res;
}

// ---------- Continuous Toggleable Full-Duplex Stress Handle ----------
struct SustainedStressHandle::Impl {
    std::atomic<bool> stop{false};
    std::atomic<NativeSock> echo_ls{kInvalidSock};
    std::mutex echo_mu;
    std::vector<NativeSock> echo_conns;
    std::thread echo_thread;

    std::shared_ptr<ServerHandle> srv;
    std::vector<std::shared_ptr<WfpSession>> sessions;
    std::vector<std::shared_ptr<WfpStream>> streams;
    std::vector<std::thread> workers;

    std::mutex poll_mu;
    std::chrono::steady_clock::time_point t_start;
    std::chrono::steady_clock::time_point t_prev;
    uint64_t prev_tx_bytes = 0;
    uint64_t prev_rx_bytes = 0;
};

SustainedStressHandle::~SustainedStressHandle() {
    stop();
}

bool SustainedStressHandle::is_running() const {
    return impl_ && !impl_->stop.load(std::memory_order_acquire);
}

SustainedStressStats SustainedStressHandle::poll_stats() {
    SustainedStressStats out;
    if (!impl_) return out;

    std::lock_guard<std::mutex> lk(impl_->poll_mu);
    auto now = std::chrono::steady_clock::now();
    out.elapsed_sec = std::max(0.001, std::chrono::duration<double>(now - impl_->t_start).count());
    double dt = std::chrono::duration<double>(now - impl_->t_prev).count();

    QosSnapshot agg{};
    for (const auto& sess : impl_->sessions) {
        if (!sess) continue;
        auto s = snapshot_qos(*sess->metrics());
        agg.tx_bytes += s.tx_bytes;
        agg.rx_bytes += s.rx_bytes;
        agg.tx_cells += s.tx_cells;
        agg.rx_cells += s.rx_cells;
        agg.dropped_cells += s.dropped_cells;
        agg.pad_bytes += s.pad_bytes;
        agg.active_streams += s.active_streams;
    }
    agg.deriv_ok = agg.tx_cells;
    agg.server_crypto_ops = agg.tx_cells + agg.rx_cells;

    if (dt >= 0.05) {
        uint64_t dtx = agg.tx_bytes >= impl_->prev_tx_bytes ? (agg.tx_bytes - impl_->prev_tx_bytes) : 0;
        uint64_t drx = agg.rx_bytes >= impl_->prev_rx_bytes ? (agg.rx_bytes - impl_->prev_rx_bytes) : 0;
        out.inst_uplink_gbps = (static_cast<double>(dtx) * 8.0) / 1e9 / dt;
        out.inst_downlink_gbps = (static_cast<double>(drx) * 8.0) / 1e9 / dt;
        impl_->prev_tx_bytes = agg.tx_bytes;
        impl_->prev_rx_bytes = agg.rx_bytes;
        impl_->t_prev = now;
    } else {
        out.inst_uplink_gbps = (static_cast<double>(agg.tx_bytes) * 8.0) / 1e9 / out.elapsed_sec;
        out.inst_downlink_gbps = (static_cast<double>(agg.rx_bytes) * 8.0) / 1e9 / out.elapsed_sec;
    }

    out.snapshot = agg;
    out.cumulative_gate = evaluate_qos_gate(
        agg.tx_bytes, agg.rx_bytes, agg.tx_cells + agg.rx_cells, agg.dropped_cells, out.elapsed_sec);
    return out;
}

void SustainedStressHandle::stop() {
    if (!impl_) return;
    if (impl_->stop.exchange(true, std::memory_order_acq_rel)) return;

    for (auto& st : impl_->streams) {
        if (st) st->close();
    }
    for (auto& sess : impl_->sessions) {
        if (sess) sess->close();
    }
    if (impl_->srv) {
        impl_->srv->shutdown();
    }

    NativeSock ls = impl_->echo_ls.exchange(kInvalidSock, std::memory_order_acq_rel);
    close_native_socket(ls);
    {
        std::lock_guard<std::mutex> lk(impl_->echo_mu);
        for (NativeSock cs : impl_->echo_conns) {
            close_native_socket(cs);
        }
        impl_->echo_conns.clear();
    }

    for (auto& w : impl_->workers) {
        if (w.joinable()) w.join();
    }
    impl_->workers.clear();
    if (impl_->echo_thread.joinable()) {
        impl_->echo_thread.join();
    }
}

std::shared_ptr<SustainedStressHandle> start_sustained_qos_stress(size_t parallel_streams,
                                                                    PaddingProfile profile) {
    parallel_streams = std::max<size_t>(1, parallel_streams);

    auto srv_key = ServerKeyConfig::generate();
    auto cli_deriv = ClientDerivConfig::issue_for(srv_key, 1002);

    auto handle = std::make_shared<SustainedStressHandle>();
    auto impl = std::make_shared<SustainedStressHandle::Impl>();
    handle->impl_ = impl;

    std::string echo_addr;
    uint16_t echo_port = 0;
    NativeSock echo_ls = bind_and_listen("127.0.0.1", 0, echo_addr, echo_port);
    impl->echo_ls.store(echo_ls, std::memory_order_release);

    impl->echo_thread = std::thread([impl]() {
        while (!impl->stop.load(std::memory_order_relaxed)) {
            NativeSock ls = impl->echo_ls.load(std::memory_order_acquire);
            if (ls == kInvalidSock) break;
            struct sockaddr_storage ss{};
            socklen_t slen = sizeof(ss);
            NativeSock cs = ::accept(ls, reinterpret_cast<struct sockaddr*>(&ss), &slen);
            if (cs == kInvalidSock) break;
            tune_socket(cs);
            {
                std::lock_guard<std::mutex> lk(impl->echo_mu);
                impl->echo_conns.push_back(cs);
            }
            std::thread([impl, cs]() {
                std::vector<uint8_t> buf(256 * 1024);
                while (!impl->stop.load(std::memory_order_relaxed)) {
                    int n = static_cast<int>(::recv(cs, reinterpret_cast<char*>(buf.data()), static_cast<int>(buf.size()), 0));
#if !defined(_WIN32)
                    if (n < 0 && errno == EINTR) continue;
#endif
                    if (n <= 0) break;
                    size_t off = 0;
                    while (off < static_cast<size_t>(n) && !impl->stop.load(std::memory_order_relaxed)) {
                        int w = static_cast<int>(::send(cs, reinterpret_cast<const char*>(buf.data() + off), n - static_cast<int>(off), kSendFlags));
                        if (w <= 0) {
#if !defined(_WIN32)
                            if (w < 0 && errno == EINTR) continue;
#endif
                            close_native_socket(cs);
                            return;
                        }
                        off += static_cast<size_t>(w);
                    }
                }
                close_native_socket(cs);
            }).detach();
        }
    });

    ServerConfig scfg;
    scfg.listen_addr = "127.0.0.1:0";
    scfg.keys = srv_key;
    scfg.profile = profile;
    scfg.keepalive_enabled = false;
    impl->srv = start_server(scfg);

    impl->sessions.reserve(parallel_streams);
    impl->streams.reserve(parallel_streams);
    for (size_t i = 0; i < parallel_streams; ++i) {
        ClientConfig ccfg;
        ccfg.server_addr = impl->srv->addr();
        ccfg.deriv = cli_deriv;
        ccfg.profile = profile;
        ccfg.keepalive_enabled = false;
        auto conn = connect_client(ccfg);
        auto st = conn.session->open_stream(echo_addr, true, false);
        impl->sessions.push_back(std::move(conn.session));
        impl->streams.push_back(std::move(st));
    }

    auto now = std::chrono::steady_clock::now();
    impl->t_start = now;
    impl->t_prev = now;

    impl->workers.reserve(parallel_streams * 2);
    for (size_t i = 0; i < parallel_streams; ++i) {
        auto st = impl->streams[i];
        impl->workers.emplace_back([impl, st]() {
            std::vector<uint8_t> block(256 * 1024, 0xA5);
            while (!impl->stop.load(std::memory_order_relaxed)) {
                if (!st->write_all(block.data(), block.size())) break;
            }
            st->shutdown_write();
        });
        impl->workers.emplace_back([impl, st]() {
            std::vector<uint8_t> rbuf(256 * 1024);
            while (!impl->stop.load(std::memory_order_relaxed)) {
                if (st->read_some(rbuf.data(), rbuf.size()) <= 0) break;
            }
        });
    }

    return handle;
}

} // namespace wfp
