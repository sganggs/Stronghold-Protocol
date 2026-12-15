#ifndef WFP_C_API_H
#define WFP_C_API_H

#include <stddef.h>
#include <stdint.h>

#if defined(_WIN32)
  #define WFP_CALL __cdecl
  #if defined(WFP_BUILD_SHARED)
    #define WFP_API __declspec(dllexport)
  #else
    #define WFP_API
  #endif
#else
  #define WFP_CALL
  #if defined(WFP_BUILD_SHARED)
    #define WFP_API __attribute__((visibility("default")))
  #else
    #define WFP_API
  #endif
#endif

#ifdef __cplusplus
extern "C" {
#endif

#define WFP_ABI_VERSION 0x00010000u

/* Padding profiles */
#define WFP_PADDING_OFF         0
#define WFP_PADDING_BULK        1
#define WFP_PADDING_BALANCED    2
#define WFP_PADDING_INTERACTIVE 3

/* Probe resistance modes */
#define WFP_PROBE_SILENT 0
#define WFP_PROBE_DECOY  1

/* Status codes */
#define WFP_OK             0
#define WFP_ERR_INVALID   -1
#define WFP_ERR_IO        -2
#define WFP_ERR_CRYPTO    -3
#define WFP_ERR_HANDSHAKE -4
#define WFP_ERR_INTERNAL  -5

typedef struct wfp_server_handle  wfp_server_t;
typedef struct wfp_session_handle wfp_session_t;
typedef struct wfp_stream_handle  wfp_stream_t;
typedef struct wfp_circuit_handle wfp_circuit_t;
typedef struct wfp_socks5_handle  wfp_socks5_t;
typedef struct wfp_stress_handle  wfp_stress_t;

typedef struct wfp_service_key_t {
    uint8_t bytes[32];
} wfp_service_key_t;

typedef struct wfp_deriv_array_t {
    uint64_t client_id;
    uint64_t lanes[4];
} wfp_deriv_array_t;

typedef struct wfp_qos_snapshot_t {
    uint64_t tx_bytes;
    uint64_t rx_bytes;
    uint64_t tx_cells;
    uint64_t rx_cells;
    uint64_t dropped_cells;
    uint64_t pad_bytes;
    uint64_t active_streams;
    uint64_t rekey_count;
    uint64_t deriv_ok;
    uint64_t deriv_fail;
    uint64_t server_crypto_ops;
    uint64_t rtt_us;
} wfp_qos_snapshot_t;

typedef struct wfp_qos_gate_report_t {
    double  uplink_gbps;
    double  downlink_gbps;
    double  packet_loss_pct;
    int32_t uplink_ok;
    int32_t downlink_ok;
    int32_t loss_ok;
    int32_t passed;
} wfp_qos_gate_report_t;

typedef struct wfp_bench_result_t {
    wfp_qos_gate_report_t gate;
    double   elapsed_sec;
    uint64_t tx_bytes;
    uint64_t rx_bytes;
    uint64_t tx_cells;
    uint64_t rx_cells;
    uint64_t dropped_cells;
    uint64_t deriv_verified;
    uint64_t server_crypto_ops;
} wfp_bench_result_t;

typedef struct wfp_sustained_stats_t {
    double                elapsed_sec;
    double                inst_uplink_gbps;
    double                inst_downlink_gbps;
    wfp_qos_snapshot_t    snapshot;
    wfp_qos_gate_report_t cumulative_gate;
} wfp_sustained_stats_t;

/* Metadata & thread-local diagnostics */
WFP_API const char* WFP_CALL wfp_version(void);
WFP_API uint32_t    WFP_CALL wfp_abi_version(void);
WFP_API const char* WFP_CALL wfp_last_error(void);

/* Key & DerivArray lifecycle (zero-key client / server-only crypto) */
WFP_API int32_t WFP_CALL wfp_keygen_server(wfp_service_key_t* out_key);
WFP_API int32_t WFP_CALL wfp_issue_deriv_array(const wfp_service_key_t* key, uint64_t client_id, wfp_deriv_array_t* out_deriv);
WFP_API int32_t WFP_CALL wfp_verify_deriv_array(const wfp_deriv_array_t* deriv, const wfp_service_key_t* key);
WFP_API int32_t WFP_CALL wfp_save_server_key_file(const char* path, const wfp_service_key_t* key);
WFP_API int32_t WFP_CALL wfp_load_server_key_file(const char* path, wfp_service_key_t* out_key);
WFP_API int32_t WFP_CALL wfp_save_client_deriv_file(const char* path, const wfp_deriv_array_t* deriv);
WFP_API int32_t WFP_CALL wfp_load_client_deriv_file(const char* path, wfp_deriv_array_t* out_deriv);

/* Server (server-side AES-256-GCM + DerivArray verification) */
WFP_API wfp_server_t* WFP_CALL wfp_server_start(
    const char* listen_addr,
    const wfp_service_key_t* key,
    int32_t padding_profile,
    int32_t probe_mode,
    const char* decoy_addr,
    const char* exit_addr,
    int32_t circuit_only);
WFP_API int32_t  WFP_CALL wfp_server_addr(const wfp_server_t* srv, char* buf, size_t buf_cap);
WFP_API uint16_t WFP_CALL wfp_server_port(const wfp_server_t* srv);
WFP_API size_t   WFP_CALL wfp_server_active_sessions(const wfp_server_t* srv);
WFP_API void     WFP_CALL wfp_server_stop(wfp_server_t* srv);

/* Client session (zero secret key, embeds DerivArray) */
WFP_API wfp_session_t* WFP_CALL wfp_client_connect(
    const char* server_addr,
    const wfp_deriv_array_t* deriv,
    int32_t padding_profile,
    const char* title,
    int32_t timeout_ms);
WFP_API int32_t WFP_CALL wfp_session_get_metrics(const wfp_session_t* sess, wfp_qos_snapshot_t* out_snap);
WFP_API int32_t WFP_CALL wfp_session_rekey(wfp_session_t* sess);
WFP_API void    WFP_CALL wfp_session_close(wfp_session_t* sess);

/* Multiplexed full-duplex stream */
WFP_API wfp_stream_t* WFP_CALL wfp_stream_open(wfp_session_t* sess, const char* target_host_port, int32_t proxy_flag);
WFP_API int32_t       WFP_CALL wfp_stream_write(wfp_stream_t* stream, const uint8_t* data, size_t len);
WFP_API int32_t       WFP_CALL wfp_stream_read(wfp_stream_t* stream, uint8_t* dst, size_t cap);
WFP_API void          WFP_CALL wfp_stream_shutdown_write(wfp_stream_t* stream);
WFP_API void          WFP_CALL wfp_stream_close(wfp_stream_t* stream);

/* 3-hop anonymous circuit */
WFP_API wfp_circuit_t* WFP_CALL wfp_circuit_connect(
    const char* guard_addr,
    const char* middle_addr,
    const char* exit_addr,
    const wfp_deriv_array_t* deriv,
    int32_t padding_profile,
    const char* title,
    int32_t timeout_ms);
WFP_API wfp_session_t* WFP_CALL wfp_circuit_exit_session(wfp_circuit_t* circuit);
WFP_API void           WFP_CALL wfp_circuit_close(wfp_circuit_t* circuit);

/* Local SOCKS5 listener bound to an active WFP session */
WFP_API wfp_socks5_t* WFP_CALL wfp_socks5_start(const char* listen_addr, wfp_session_t* sess, int32_t proxy_flag);
WFP_API int32_t       WFP_CALL wfp_socks5_addr(const wfp_socks5_t* s5, char* buf, size_t buf_cap);
WFP_API void          WFP_CALL wfp_socks5_stop(wfp_socks5_t* s5);

/* Mandatory QoS threshold benchmark (>=2Gbps uplink/downlink, <=5% packet loss) */
WFP_API int32_t       WFP_CALL wfp_run_qos_benchmark(uint64_t bytes_per_dir, size_t parallel_streams, int32_t padding_profile, wfp_bench_result_t* out_res);
WFP_API wfp_stress_t* WFP_CALL wfp_stress_start(size_t parallel_streams, int32_t padding_profile);
WFP_API int32_t       WFP_CALL wfp_stress_poll(wfp_stress_t* stress, wfp_sustained_stats_t* out_stats);
WFP_API void          WFP_CALL wfp_stress_stop(wfp_stress_t* stress);

#ifdef __cplusplus
}
#endif

#endif /* WFP_C_API_H */
