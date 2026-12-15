#include "wfp/wfp_c.h"

#include <algorithm>
#include <array>
#include <cstring>
#include <memory>
#include <string>

#include "wfp/config.hpp"
#include "wfp/crypto.hpp"
#include "wfp/qos.hpp"
#include "wfp/session.hpp"
#include "wfp/transport.hpp"

struct wfp_server_handle {
    std::shared_ptr<wfp::ServerHandle> srv;
};

struct wfp_session_handle {
    std::shared_ptr<wfp::WfpSession> sess;
};

struct wfp_stream_handle {
    std::shared_ptr<wfp::WfpStream> stream;
};

struct wfp_circuit_handle {
    std::shared_ptr<wfp::CircuitHandle> circuit;
};

struct wfp_socks5_handle {
    std::shared_ptr<wfp::Socks5Handle> socks5;
};

struct wfp_stress_handle {
    std::shared_ptr<wfp::SustainedStressHandle> stress;
};

namespace {

thread_local std::string tl_last_error;

void set_error(const char* msg) {
    tl_last_error = msg ? msg : "";
}

void clear_error() {
    tl_last_error.clear();
}

wfp::PaddingProfile to_padding(int32_t p) {
    switch (p) {
        case WFP_PADDING_OFF: return wfp::PaddingProfile::Off;
        case WFP_PADDING_BULK: return wfp::PaddingProfile::Bulk;
        case WFP_PADDING_INTERACTIVE: return wfp::PaddingProfile::Interactive;
        default: return wfp::PaddingProfile::Balanced;
    }
}

wfp::ServiceKey to_cpp_key(const wfp_service_key_t* k) {
    wfp::ServiceKey out;
    std::memcpy(out.bytes.data(), k->bytes, 32);
    return out;
}

wfp::DerivArray to_cpp_deriv(const wfp_deriv_array_t* d) {
    wfp::DerivArray out{};
    for (size_t i = 0; i < 4; ++i) out[i] = d->lanes[i];
    return out;
}

wfp_qos_snapshot_t to_c_snap(const wfp::QosSnapshot& s) {
    wfp_qos_snapshot_t out{};
    out.tx_bytes = s.tx_bytes;
    out.rx_bytes = s.rx_bytes;
    out.tx_cells = s.tx_cells;
    out.rx_cells = s.rx_cells;
    out.dropped_cells = s.dropped_cells;
    out.pad_bytes = s.pad_bytes;
    out.active_streams = s.active_streams;
    out.rekey_count = s.rekey_count;
    out.deriv_ok = s.deriv_ok;
    out.deriv_fail = s.deriv_fail;
    out.server_crypto_ops = s.server_crypto_ops;
    out.rtt_us = s.rtt_us;
    return out;
}

wfp_qos_gate_report_t to_c_gate(const wfp::QosGateReport& g) {
    wfp_qos_gate_report_t out{};
    out.uplink_gbps = g.uplink_gbps;
    out.downlink_gbps = g.downlink_gbps;
    out.packet_loss_pct = g.packet_loss_pct;
    out.uplink_ok = g.uplink_ok ? 1 : 0;
    out.downlink_ok = g.downlink_ok ? 1 : 0;
    out.loss_ok = g.loss_ok ? 1 : 0;
    out.passed = g.passed ? 1 : 0;
    return out;
}

int32_t copy_cstr(const std::string& s, char* buf, size_t cap) {
    if (!buf || cap == 0) {
        set_error("invalid output buffer");
        return WFP_ERR_INVALID;
    }
    size_t n = std::min(s.size(), cap - 1);
    if (n > 0) std::memcpy(buf, s.data(), n);
    buf[n] = '\0';
    return WFP_OK;
}

} // namespace

extern "C" {

WFP_API const char* WFP_CALL wfp_version(void) {
    return "0.7.0";
}

WFP_API uint32_t WFP_CALL wfp_abi_version(void) {
    return WFP_ABI_VERSION;
}

WFP_API const char* WFP_CALL wfp_last_error(void) {
    return tl_last_error.c_str();
}

WFP_API int32_t WFP_CALL wfp_keygen_server(wfp_service_key_t* out_key) {
    if (!out_key) {
        set_error("out_key is null");
        return WFP_ERR_INVALID;
    }
    try {
        clear_error();
        auto cfg = wfp::ServerKeyConfig::generate();
        std::memcpy(out_key->bytes, cfg.service_key.bytes.data(), 32);
        return WFP_OK;
    } catch (const std::exception& ex) {
        set_error(ex.what());
        return WFP_ERR_CRYPTO;
    } catch (...) {
        set_error("unknown error");
        return WFP_ERR_INTERNAL;
    }
}

WFP_API int32_t WFP_CALL wfp_issue_deriv_array(const wfp_service_key_t* key,
                                               uint64_t client_id,
                                               wfp_deriv_array_t* out_deriv) {
    if (!key || !out_deriv) {
        set_error("invalid argument");
        return WFP_ERR_INVALID;
    }
    try {
        clear_error();
        auto d = wfp::issue_deriv_array(to_cpp_key(key), client_id);
        out_deriv->client_id = client_id;
        for (size_t i = 0; i < 4; ++i) out_deriv->lanes[i] = d[i];
        return WFP_OK;
    } catch (const std::exception& ex) {
        set_error(ex.what());
        return WFP_ERR_CRYPTO;
    } catch (...) {
        set_error("unknown error");
        return WFP_ERR_INTERNAL;
    }
}

WFP_API int32_t WFP_CALL wfp_verify_deriv_array(const wfp_deriv_array_t* deriv,
                                                const wfp_service_key_t* key) {
    if (!deriv || !key) {
        set_error("invalid argument");
        return 0;
    }
    try {
        clear_error();
        return wfp::verify_deriv_array(to_cpp_deriv(deriv), deriv->client_id, to_cpp_key(key)) ? 1 : 0;
    } catch (...) {
        return 0;
    }
}

WFP_API int32_t WFP_CALL wfp_save_server_key_file(const char* path, const wfp_service_key_t* key) {
    if (!path || !key) {
        set_error("invalid argument");
        return WFP_ERR_INVALID;
    }
    try {
        clear_error();
        wfp::ServerKeyConfig cfg;
        cfg.service_key = to_cpp_key(key);
        if (!cfg.save(path)) {
            set_error("failed to save server key file");
            return WFP_ERR_IO;
        }
        return WFP_OK;
    } catch (const std::exception& ex) {
        set_error(ex.what());
        return WFP_ERR_IO;
    } catch (...) {
        set_error("unknown error");
        return WFP_ERR_INTERNAL;
    }
}

WFP_API int32_t WFP_CALL wfp_load_server_key_file(const char* path, wfp_service_key_t* out_key) {
    if (!path || !out_key) {
        set_error("invalid argument");
        return WFP_ERR_INVALID;
    }
    try {
        clear_error();
        auto cfg = wfp::ServerKeyConfig::load(path);
        std::memcpy(out_key->bytes, cfg.service_key.bytes.data(), 32);
        return WFP_OK;
    } catch (const std::exception& ex) {
        set_error(ex.what());
        return WFP_ERR_IO;
    } catch (...) {
        set_error("unknown error");
        return WFP_ERR_INTERNAL;
    }
}

WFP_API int32_t WFP_CALL wfp_save_client_deriv_file(const char* path, const wfp_deriv_array_t* deriv) {
    if (!path || !deriv) {
        set_error("invalid argument");
        return WFP_ERR_INVALID;
    }
    try {
        clear_error();
        wfp::ClientDerivConfig cfg;
        cfg.client_id = deriv->client_id;
        cfg.deriv_array = to_cpp_deriv(deriv);
        if (!cfg.save(path)) {
            set_error("failed to save client deriv file");
            return WFP_ERR_IO;
        }
        return WFP_OK;
    } catch (const std::exception& ex) {
        set_error(ex.what());
        return WFP_ERR_IO;
    } catch (...) {
        set_error("unknown error");
        return WFP_ERR_INTERNAL;
    }
}

WFP_API int32_t WFP_CALL wfp_load_client_deriv_file(const char* path, wfp_deriv_array_t* out_deriv) {
    if (!path || !out_deriv) {
        set_error("invalid argument");
        return WFP_ERR_INVALID;
    }
    try {
        clear_error();
        auto cfg = wfp::ClientDerivConfig::load(path);
        out_deriv->client_id = cfg.client_id;
        for (size_t i = 0; i < 4; ++i) out_deriv->lanes[i] = cfg.deriv_array[i];
        return WFP_OK;
    } catch (const std::exception& ex) {
        set_error(ex.what());
        return WFP_ERR_IO;
    } catch (...) {
        set_error("unknown error");
        return WFP_ERR_INTERNAL;
    }
}

WFP_API wfp_server_t* WFP_CALL wfp_server_start(const char* listen_addr,
                                                const wfp_service_key_t* key,
                                                int32_t padding_profile,
                                                int32_t probe_mode,
                                                const char* decoy_addr,
                                                const char* exit_addr,
                                                int32_t circuit_only) {
    if (!listen_addr || !key) {
        set_error("listen_addr and key are required");
        return nullptr;
    }
    try {
        clear_error();
        wfp::ServerConfig cfg;
        cfg.listen_addr = listen_addr;
        cfg.keys.service_key = to_cpp_key(key);
        cfg.profile = to_padding(padding_profile);
        cfg.probe_mode = (probe_mode == WFP_PROBE_DECOY) ? wfp::ProbeMode::Decoy : wfp::ProbeMode::Silent;
        if (decoy_addr) cfg.decoy_addr = decoy_addr;
        if (exit_addr) cfg.exit_addr = exit_addr;
        cfg.circuit_only = (circuit_only != 0);
        auto h = new wfp_server_handle{wfp::start_server(cfg)};
        return h;
    } catch (const std::exception& ex) {
        set_error(ex.what());
        return nullptr;
    } catch (...) {
        set_error("unknown error");
        return nullptr;
    }
}

WFP_API int32_t WFP_CALL wfp_server_addr(const wfp_server_t* srv, char* buf, size_t buf_cap) {
    if (!srv || !srv->srv) {
        set_error("invalid server handle");
        return WFP_ERR_INVALID;
    }
    clear_error();
    return copy_cstr(srv->srv->addr(), buf, buf_cap);
}

WFP_API uint16_t WFP_CALL wfp_server_port(const wfp_server_t* srv) {
    if (!srv || !srv->srv) return 0;
    return srv->srv->port();
}

WFP_API size_t WFP_CALL wfp_server_active_sessions(const wfp_server_t* srv) {
    if (!srv || !srv->srv) return 0;
    return srv->srv->active_sessions();
}

WFP_API void WFP_CALL wfp_server_stop(wfp_server_t* srv) {
    if (!srv) return;
    try {
        if (srv->srv) srv->srv->shutdown();
    } catch (...) {
    }
    delete srv;
}

WFP_API wfp_session_t* WFP_CALL wfp_client_connect(const char* server_addr,
                                                   const wfp_deriv_array_t* deriv,
                                                   int32_t padding_profile,
                                                   const char* title,
                                                   int32_t timeout_ms) {
    if (!server_addr || !deriv) {
        set_error("server_addr and deriv are required");
        return nullptr;
    }
    try {
        clear_error();
        wfp::ClientConfig cfg;
        cfg.server_addr = server_addr;
        cfg.deriv.client_id = deriv->client_id;
        cfg.deriv.deriv_array = to_cpp_deriv(deriv);
        cfg.profile = to_padding(padding_profile);
        if (title) cfg.title = title;
        if (timeout_ms > 0) cfg.timeout_ms = timeout_ms;
        auto conn = wfp::connect_client(cfg);
        return new wfp_session_handle{std::move(conn.session)};
    } catch (const std::exception& ex) {
        set_error(ex.what());
        return nullptr;
    } catch (...) {
        set_error("unknown error");
        return nullptr;
    }
}

WFP_API int32_t WFP_CALL wfp_session_get_metrics(const wfp_session_t* sess, wfp_qos_snapshot_t* out_snap) {
    if (!sess || !sess->sess || !out_snap) {
        set_error("invalid argument");
        return WFP_ERR_INVALID;
    }
    try {
        clear_error();
        *out_snap = to_c_snap(wfp::snapshot_qos(*sess->sess->metrics()));
        return WFP_OK;
    } catch (const std::exception& ex) {
        set_error(ex.what());
        return WFP_ERR_INTERNAL;
    } catch (...) {
        set_error("unknown error");
        return WFP_ERR_INTERNAL;
    }
}

WFP_API int32_t WFP_CALL wfp_session_rekey(wfp_session_t* sess) {
    if (!sess || !sess->sess) {
        set_error("invalid session handle");
        return WFP_ERR_INVALID;
    }
    try {
        clear_error();
        sess->sess->trigger_rekey();
        return WFP_OK;
    } catch (const std::exception& ex) {
        set_error(ex.what());
        return WFP_ERR_INTERNAL;
    } catch (...) {
        set_error("unknown error");
        return WFP_ERR_INTERNAL;
    }
}

WFP_API void WFP_CALL wfp_session_close(wfp_session_t* sess) {
    if (!sess) return;
    try {
        if (sess->sess) sess->sess->close();
    } catch (...) {
    }
    delete sess;
}

WFP_API wfp_stream_t* WFP_CALL wfp_stream_open(wfp_session_t* sess, const char* target_host_port, int32_t proxy_flag) {
    if (!sess || !sess->sess || !target_host_port) {
        set_error("invalid argument");
        return nullptr;
    }
    try {
        clear_error();
        auto st = sess->sess->open_stream(target_host_port, proxy_flag != 0, false);
        return new wfp_stream_handle{std::move(st)};
    } catch (const std::exception& ex) {
        set_error(ex.what());
        return nullptr;
    } catch (...) {
        set_error("unknown error");
        return nullptr;
    }
}

WFP_API int32_t WFP_CALL wfp_stream_write(wfp_stream_t* stream, const uint8_t* data, size_t len) {
    if (!stream || !stream->stream || (!data && len > 0)) {
        set_error("invalid argument");
        return WFP_ERR_INVALID;
    }
    try {
        clear_error();
        if (len == 0) return 0;
        if (!stream->stream->write_all(data, len)) {
            set_error("stream write failed");
            return WFP_ERR_IO;
        }
        return static_cast<int32_t>(len);
    } catch (const std::exception& ex) {
        set_error(ex.what());
        return WFP_ERR_IO;
    } catch (...) {
        set_error("unknown error");
        return WFP_ERR_INTERNAL;
    }
}

WFP_API int32_t WFP_CALL wfp_stream_read(wfp_stream_t* stream, uint8_t* dst, size_t cap) {
    if (!stream || !stream->stream || (!dst && cap > 0)) {
        set_error("invalid argument");
        return WFP_ERR_INVALID;
    }
    try {
        clear_error();
        int n = stream->stream->read_some(dst, cap);
        if (n < 0) {
            set_error("stream read failed or reset");
            return WFP_ERR_IO;
        }
        return static_cast<int32_t>(n);
    } catch (const std::exception& ex) {
        set_error(ex.what());
        return WFP_ERR_IO;
    } catch (...) {
        set_error("unknown error");
        return WFP_ERR_INTERNAL;
    }
}

WFP_API void WFP_CALL wfp_stream_shutdown_write(wfp_stream_t* stream) {
    if (!stream || !stream->stream) return;
    try {
        stream->stream->shutdown_write();
    } catch (...) {
    }
}

WFP_API void WFP_CALL wfp_stream_close(wfp_stream_t* stream) {
    if (!stream) return;
    try {
        if (stream->stream) stream->stream->close();
    } catch (...) {
    }
    delete stream;
}

WFP_API wfp_circuit_t* WFP_CALL wfp_circuit_connect(const char* guard_addr,
                                                   const char* middle_addr,
                                                   const char* exit_addr,
                                                   const wfp_deriv_array_t* deriv,
                                                   int32_t padding_profile,
                                                   const char* title,
                                                   int32_t timeout_ms) {
    if (!guard_addr || !middle_addr || !exit_addr || !deriv) {
        set_error("invalid circuit arguments");
        return nullptr;
    }
    try {
        clear_error();
        wfp::ClientConfig cfg;
        cfg.deriv.client_id = deriv->client_id;
        cfg.deriv.deriv_array = to_cpp_deriv(deriv);
        cfg.profile = to_padding(padding_profile);
        if (title) cfg.title = title;
        if (timeout_ms > 0) cfg.timeout_ms = timeout_ms;
        std::array<std::string, 3> hops{guard_addr, middle_addr, exit_addr};
        auto ch = wfp::connect_circuit(hops, cfg);
        return new wfp_circuit_handle{std::move(ch)};
    } catch (const std::exception& ex) {
        set_error(ex.what());
        return nullptr;
    } catch (...) {
        set_error("unknown error");
        return nullptr;
    }
}

WFP_API wfp_session_t* WFP_CALL wfp_circuit_exit_session(wfp_circuit_t* circuit) {
    if (!circuit || !circuit->circuit) {
        set_error("invalid circuit handle");
        return nullptr;
    }
    clear_error();
    return new wfp_session_handle{circuit->circuit->exit_session()};
}

WFP_API void WFP_CALL wfp_circuit_close(wfp_circuit_t* circuit) {
    if (!circuit) return;
    try {
        if (circuit->circuit) circuit->circuit->close();
    } catch (...) {
    }
    delete circuit;
}

WFP_API wfp_socks5_t* WFP_CALL wfp_socks5_start(const char* listen_addr,
                                                wfp_session_t* sess,
                                                int32_t proxy_flag) {
    if (!listen_addr || !sess || !sess->sess) {
        set_error("invalid argument");
        return nullptr;
    }
    try {
        clear_error();
        auto s5 = wfp::start_socks5_proxy(listen_addr, sess->sess, proxy_flag != 0);
        return new wfp_socks5_handle{std::move(s5)};
    } catch (const std::exception& ex) {
        set_error(ex.what());
        return nullptr;
    } catch (...) {
        set_error("unknown error");
        return nullptr;
    }
}

WFP_API int32_t WFP_CALL wfp_socks5_addr(const wfp_socks5_t* s5, char* buf, size_t buf_cap) {
    if (!s5 || !s5->socks5) {
        set_error("invalid socks5 handle");
        return WFP_ERR_INVALID;
    }
    clear_error();
    return copy_cstr(s5->socks5->addr(), buf, buf_cap);
}

WFP_API void WFP_CALL wfp_socks5_stop(wfp_socks5_t* s5) {
    if (!s5) return;
    try {
        if (s5->socks5) s5->socks5->shutdown();
    } catch (...) {
    }
    delete s5;
}

WFP_API int32_t WFP_CALL wfp_run_qos_benchmark(uint64_t bytes_per_dir,
                                               size_t parallel_streams,
                                               int32_t padding_profile,
                                               wfp_bench_result_t* out_res) {
    if (!out_res) {
        set_error("out_res is null");
        return WFP_ERR_INVALID;
    }
    try {
        clear_error();
        auto r = wfp::run_duplex_qos_benchmark(bytes_per_dir, parallel_streams, to_padding(padding_profile));
        out_res->gate = to_c_gate(r.gate);
        out_res->elapsed_sec = r.elapsed_sec;
        out_res->tx_bytes = r.tx_bytes;
        out_res->rx_bytes = r.rx_bytes;
        out_res->tx_cells = r.tx_cells;
        out_res->rx_cells = r.rx_cells;
        out_res->dropped_cells = r.dropped_cells;
        out_res->deriv_verified = r.deriv_verified;
        out_res->server_crypto_ops = r.server_crypto_ops;
        return WFP_OK;
    } catch (const std::exception& ex) {
        set_error(ex.what());
        return WFP_ERR_INTERNAL;
    } catch (...) {
        set_error("unknown error");
        return WFP_ERR_INTERNAL;
    }
}

WFP_API wfp_stress_t* WFP_CALL wfp_stress_start(size_t parallel_streams, int32_t padding_profile) {
    try {
        clear_error();
        auto sh = wfp::start_sustained_qos_stress(parallel_streams, to_padding(padding_profile));
        return new wfp_stress_handle{std::move(sh)};
    } catch (const std::exception& ex) {
        set_error(ex.what());
        return nullptr;
    } catch (...) {
        set_error("unknown error");
        return nullptr;
    }
}

WFP_API int32_t WFP_CALL wfp_stress_poll(wfp_stress_t* stress, wfp_sustained_stats_t* out_stats) {
    if (!stress || !stress->stress || !out_stats) {
        set_error("invalid argument");
        return WFP_ERR_INVALID;
    }
    try {
        clear_error();
        auto st = stress->stress->poll_stats();
        out_stats->elapsed_sec = st.elapsed_sec;
        out_stats->inst_uplink_gbps = st.inst_uplink_gbps;
        out_stats->inst_downlink_gbps = st.inst_downlink_gbps;
        out_stats->snapshot = to_c_snap(st.snapshot);
        out_stats->cumulative_gate = to_c_gate(st.cumulative_gate);
        return WFP_OK;
    } catch (const std::exception& ex) {
        set_error(ex.what());
        return WFP_ERR_INTERNAL;
    } catch (...) {
        set_error("unknown error");
        return WFP_ERR_INTERNAL;
    }
}

WFP_API void WFP_CALL wfp_stress_stop(wfp_stress_t* stress) {
    if (!stress) return;
    try {
        if (stress->stress) stress->stress->stop();
    } catch (...) {
    }
    delete stress;
}

} // extern "C"
