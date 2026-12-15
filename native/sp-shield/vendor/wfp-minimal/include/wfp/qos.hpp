#pragma once

#include <atomic>
#include <cstdint>
#include <string>

namespace wfp {

/// Mandatory performance and reliability thresholds.
inline constexpr double kMinUplinkGbps = 2.0;
inline constexpr double kMinDownlinkGbps = 2.0;
inline constexpr double kMaxPacketLossPct = 5.0;

struct QosMetrics {
    std::atomic<uint64_t> tx_bytes{0};
    std::atomic<uint64_t> rx_bytes{0};
    std::atomic<uint64_t> tx_cells{0};
    std::atomic<uint64_t> rx_cells{0};
    std::atomic<uint64_t> dropped_cells{0};
    std::atomic<uint64_t> pad_bytes{0};
    std::atomic<uint64_t> active_streams{0};
    std::atomic<uint64_t> rekey_count{0};
    std::atomic<uint64_t> deriv_ok{0};
    std::atomic<uint64_t> deriv_fail{0};
    std::atomic<uint64_t> server_crypto_ops{0};
    std::atomic<uint64_t> rtt_us{0};
};

struct QosSnapshot {
    uint64_t tx_bytes = 0;
    uint64_t rx_bytes = 0;
    uint64_t tx_cells = 0;
    uint64_t rx_cells = 0;
    uint64_t dropped_cells = 0;
    uint64_t pad_bytes = 0;
    uint64_t active_streams = 0;
    uint64_t rekey_count = 0;
    uint64_t deriv_ok = 0;
    uint64_t deriv_fail = 0;
    uint64_t server_crypto_ops = 0;
    uint64_t rtt_us = 0;
};

inline QosSnapshot snapshot_qos(const QosMetrics& m) {
    QosSnapshot s;
    s.tx_bytes = m.tx_bytes.load(std::memory_order_relaxed);
    s.rx_bytes = m.rx_bytes.load(std::memory_order_relaxed);
    s.tx_cells = m.tx_cells.load(std::memory_order_relaxed);
    s.rx_cells = m.rx_cells.load(std::memory_order_relaxed);
    s.dropped_cells = m.dropped_cells.load(std::memory_order_relaxed);
    s.pad_bytes = m.pad_bytes.load(std::memory_order_relaxed);
    s.active_streams = m.active_streams.load(std::memory_order_relaxed);
    s.rekey_count = m.rekey_count.load(std::memory_order_relaxed);
    s.deriv_ok = m.deriv_ok.load(std::memory_order_relaxed);
    s.deriv_fail = m.deriv_fail.load(std::memory_order_relaxed);
    s.server_crypto_ops = m.server_crypto_ops.load(std::memory_order_relaxed);
    s.rtt_us = m.rtt_us.load(std::memory_order_relaxed);
    return s;
}

struct QosGateReport {
    double uplink_gbps = 0.0;
    double downlink_gbps = 0.0;
    double packet_loss_pct = 0.0;
    bool uplink_ok = false;
    bool downlink_ok = false;
    bool loss_ok = false;
    bool passed = false;

    std::string summary() const;
};

inline QosGateReport evaluate_qos_gate(uint64_t tx_payload_bytes,
                                       uint64_t rx_payload_bytes,
                                       uint64_t sent_cells,
                                       uint64_t dropped_cells,
                                       double elapsed_sec) {
    QosGateReport r;
    double dt = elapsed_sec > 1e-6 ? elapsed_sec : 1e-6;
    r.uplink_gbps = (static_cast<double>(tx_payload_bytes) * 8.0) / 1e9 / dt;
    r.downlink_gbps = (static_cast<double>(rx_payload_bytes) * 8.0) / 1e9 / dt;
    uint64_t total_cells = sent_cells + dropped_cells;
    r.packet_loss_pct = total_cells > 0
                            ? (static_cast<double>(dropped_cells) * 100.0 / static_cast<double>(total_cells))
                            : 0.0;
    r.uplink_ok = r.uplink_gbps >= kMinUplinkGbps;
    r.downlink_ok = r.downlink_gbps >= kMinDownlinkGbps;
    r.loss_ok = r.packet_loss_pct <= kMaxPacketLossPct;
    r.passed = r.uplink_ok && r.downlink_ok && r.loss_ok;
    return r;
}

inline std::string QosGateReport::summary() const {
    char buf[256];
    std::snprintf(
        buf, sizeof(buf),
        "Uplink=%.2f Gbps (%s >=%.1f) | Downlink=%.2f Gbps (%s >=%.1f) | Loss=%.3f%% (%s <=%.1f%%) -> GATE: %s",
        uplink_gbps, uplink_ok ? "OK" : "FAIL", kMinUplinkGbps,
        downlink_gbps, downlink_ok ? "OK" : "FAIL", kMinDownlinkGbps,
        packet_loss_pct, loss_ok ? "OK" : "FAIL", kMaxPacketLossPct,
        passed ? "PASS" : "FAIL");
    return std::string(buf);
}

} // namespace wfp
