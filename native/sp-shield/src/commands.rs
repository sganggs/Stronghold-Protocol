//! 子命令实现：keygen / serve / client / qos / probe。

use std::ffi::{c_void, CString};
use std::io::{Read, Write};
use std::net::{Shutdown, TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use crate::args;
use crate::util::{self, info, warn};
use crate::wfp::{
    self, api, wfp_bench_result_t, wfp_deriv_array_t, wfp_qos_snapshot_t, wfp_service_key_t,
    WFP_PADDING_BALANCED, WFP_PADDING_BULK, WFP_PADDING_INTERACTIVE, WFP_PADDING_OFF,
    WFP_PROBE_DECOY, WFP_PROBE_SILENT,
};

const COPY_BUF: usize = 64 * 1024;

pub fn run(cmd: &str, argv: &[String]) -> Result<(), String> {
    match cmd {
        "keygen" => keygen(argv),
        "serve" => serve(argv),
        "client" => client(argv),
        "qos" => qos(argv),
        "probe" => probe(argv),
        other => Err(format!("未知子命令: {other}")),
    }
}

// ---------------------------------------------------------------- helpers

fn cstring(s: &str, what: &str) -> Result<CString, String> {
    CString::new(s).map_err(|_| format!("{what} 中包含 NUL 字符: {s}"))
}

fn pad_from(s: &str) -> Result<i32, String> {
    match s {
        "off" => Ok(WFP_PADDING_OFF),
        "bulk" => Ok(WFP_PADDING_BULK),
        "balanced" => Ok(WFP_PADDING_BALANCED),
        "interactive" => Ok(WFP_PADDING_INTERACTIVE),
        other => Err(format!(
            "--padding 取值非法: {other}（可选 off|bulk|balanced|interactive）"
        )),
    }
}

fn padding_name(p: i32) -> &'static str {
    match p {
        WFP_PADDING_OFF => "off",
        WFP_PADDING_BULK => "bulk",
        WFP_PADDING_BALANCED => "balanced",
        WFP_PADDING_INTERACTIVE => "interactive",
        _ => "unknown",
    }
}

fn probe_from(s: &str) -> Result<i32, String> {
    match s {
        "silent" => Ok(WFP_PROBE_SILENT),
        "decoy" => Ok(WFP_PROBE_DECOY),
        other => Err(format!("--probe 取值非法: {other}（可选 silent|decoy）")),
    }
}

fn sleep_sliced(ms: u64) {
    let end = Instant::now() + Duration::from_millis(ms);
    while Instant::now() < end {
        if util::stopping() {
            return;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

fn server_addr_string(srv: *mut c_void, fallback: &str) -> String {
    let mut buf = [0i8; 256];
    let rc = unsafe { (api().server_addr)(srv, buf.as_mut_ptr(), buf.len()) };
    if rc >= 0 {
        unsafe { std::ffi::CStr::from_ptr(buf.as_ptr()) }
            .to_string_lossy()
            .into_owned()
    } else {
        fallback.to_string()
    }
}

fn zero_key(k: &mut wfp_service_key_t) {
    for b in k.bytes.iter_mut() {
        *b = 0;
    }
}

// ---------------------------------------------------------------- keygen

fn keygen(argv: &[String]) -> Result<(), String> {
    let a = args::parse(argv, &["dir", "client-id"], &["help"])?;
    if a.has("help") {
        print_help("keygen");
        return Ok(());
    }
    let dir = PathBuf::from(a.require("dir")?);
    let client_id: u64 = a.num_or("client-id", 1u64)?;

    std::fs::create_dir_all(&dir)
        .map_err(|e| format!("创建目录失败 {}: {e}", dir.display()))?;
    if !dir.to_string_lossy().is_ascii() {
        warn("密钥目录路径包含非 ASCII 字符：WFP 的 save/load 使用 ANSI 文件 API，写入可能失败");
    }

    let key_path = dir.join("wfp-server.key");
    let deriv_path = dir.join("wfp-client.deriv");
    let key_path_s = key_path.to_string_lossy().to_string();
    let deriv_path_s = deriv_path.to_string_lossy().to_string();
    let key_c = cstring(&key_path_s, "服务端密钥路径")?;
    let deriv_c = cstring(&deriv_path_s, "客户端 DerivArray 路径")?;

    let mut key = wfp_service_key_t::default();
    let rc = unsafe { (api().keygen_server)(&mut key) };
    if rc != 0 {
        return Err(format!("wfp_keygen_server 失败 (rc={rc}): {}", wfp::last_error()));
    }

    let mut deriv = wfp_deriv_array_t::default();
    let rc = unsafe { (api().issue_deriv_array)(&key, client_id, &mut deriv) };
    if rc != 0 {
        zero_key(&mut key);
        return Err(format!(
            "wfp_issue_deriv_array 失败 (rc={rc}): {}",
            wfp::last_error()
        ));
    }

    // 自检：DerivArray 必须能被服务端密钥验证通过。
    let verified = unsafe { (api().verify_deriv_array)(&deriv, &key) };
    if verified != 1 {
        zero_key(&mut key);
        return Err(format!(
            "DerivArray 自检失败：wfp_verify_deriv_array 返回 {verified}（期望 1）"
        ));
    }

    let rc = unsafe { (api().save_server_key_file)(key_c.as_ptr(), &key) };
    if rc != 0 {
        zero_key(&mut key);
        return Err(format!(
            "wfp_save_server_key_file 失败 (rc={rc}): {}",
            wfp::last_error()
        ));
    }
    let rc = unsafe { (api().save_client_deriv_file)(deriv_c.as_ptr(), &deriv) };
    if rc != 0 {
        zero_key(&mut key);
        return Err(format!(
            "wfp_save_client_deriv_file 失败 (rc={rc}): {}",
            wfp::last_error()
        ));
    }
    zero_key(&mut key);

    info(format!("keygen done client_id={client_id}"));
    info(format!("server key   {key_path_s}"));
    info(format!("client deriv {deriv_path_s}"));

    for p in [&key_path, &deriv_path] {
        match util::tighten_acl(p) {
            Ok(()) => info(format!(
                "acl tightened {} (仅当前用户 / SYSTEM / Administrators)",
                p.display()
            )),
            Err(e) => warn(format!("收紧 ACL 失败 {}: {e}", p.display())),
        }
    }
    println!(
        "sp-shield: keygen result client_id={} server_key={} client_deriv={}",
        client_id, key_path_s, deriv_path_s
    );
    Ok(())
}

// ---------------------------------------------------------------- serve

fn serve(argv: &[String]) -> Result<(), String> {
    let a = args::parse(
        argv,
        &["listen", "key", "exit", "padding", "probe", "decoy"],
        &["circuit-only", "help"],
    )?;
    if a.has("help") {
        print_help("serve");
        return Ok(());
    }
    let listen = a.require("listen")?.to_string();
    if !util::is_host_port(&listen) {
        return Err(format!("--listen 必须是 host:port，收到: {listen}"));
    }
    let key_path = PathBuf::from(a.require("key")?);
    let padding = pad_from(a.get("padding").unwrap_or("balanced"))?;
    let probe_mode = probe_from(a.get("probe").unwrap_or("silent"))?;
    let decoy = a.get("decoy").map(|s| s.to_string());
    let exit = a.get("exit").map(|s| s.to_string());
    let circuit_only = a.has("circuit-only");

    if let Some(e) = &exit {
        if !util::is_host_port(e) {
            return Err(format!("--exit 必须是 host:port，收到: {e}"));
        }
    }
    if decoy.is_some() && probe_mode != WFP_PROBE_DECOY {
        warn("--decoy 仅在 --probe decoy 时生效");
    }

    let mut key = wfp_service_key_t::default();
    let key_c = cstring(&key_path.to_string_lossy(), "服务端密钥路径")?;
    let rc = unsafe { (api().load_server_key_file)(key_c.as_ptr(), &mut key) };
    if rc != 0 {
        return Err(format!(
            "加载服务端密钥失败 {} (rc={rc}): {}",
            key_path.display(),
            wfp::last_error()
        ));
    }

    let listen_c = cstring(&listen, "--listen")?;
    let decoy_c = match &decoy {
        Some(d) => Some(cstring(d, "--decoy")?),
        None => None,
    };
    let exit_c = match &exit {
        Some(e) => Some(cstring(e, "--exit")?),
        None => None,
    };

    let srv = unsafe {
        (api().server_start)(
            listen_c.as_ptr(),
            &key,
            padding,
            probe_mode,
            decoy_c.as_ref().map_or(std::ptr::null(), |c| c.as_ptr()),
            exit_c.as_ref().map_or(std::ptr::null(), |c| c.as_ptr()),
            if circuit_only { 1 } else { 0 },
        )
    };
    zero_key(&mut key);
    if srv.is_null() {
        return Err(format!("wfp_server_start 失败: {}", wfp::last_error()));
    }

    let actual = server_addr_string(srv, &listen);
    info(format!("serve ready {actual}"));
    info(format!(
        "serve config padding={} probe={} circuit_only={} key={}",
        padding_name(padding),
        if probe_mode == WFP_PROBE_DECOY { "decoy" } else { "silent" },
        circuit_only,
        key_path.display()
    ));
    if let Some(e) = &exit {
        warn(format!(
            "--exit {e} 仅作为建议默认目标：wfp_c.h 的服务端桥接是固定 on_open 实现，\
             C ABI 不提供 target 回调/白名单，无法拒绝客户端请求的其它 target；\
             如需强制限制请在网络层用防火墙或改用 wfp_socks5_* + 自建策略"
        ));
    }

    let mut last_sessions = usize::MAX;
    while !util::stopping() {
        std::thread::sleep(Duration::from_millis(100));
        let n = unsafe { (api().server_active_sessions)(srv) };
        if n != last_sessions {
            info(format!("serve sessions {n}"));
            last_sessions = n;
        }
    }

    info("serve stopping");
    unsafe { (api().server_stop)(srv) };
    info("serve stopped");
    Ok(())
}

// ---------------------------------------------------------------- client

struct Session {
    ptr: *mut c_void,
}

unsafe impl Send for Session {}
unsafe impl Sync for Session {}

impl Drop for Session {
    fn drop(&mut self) {
        unsafe { (api().session_close)(self.ptr) };
    }
}

struct Hub {
    slot: Mutex<Option<Arc<Session>>>,
    cv: Condvar,
}

impl Hub {
    fn new() -> Self {
        Self {
            slot: Mutex::new(None),
            cv: Condvar::new(),
        }
    }

    fn get(&self) -> Option<Arc<Session>> {
        self.slot.lock().unwrap().clone()
    }

    fn set(&self, s: Arc<Session>) {
        *self.slot.lock().unwrap() = Some(s);
        self.cv.notify_all();
    }

    fn take_if(&self, ptr: *mut c_void) -> Option<Arc<Session>> {
        let mut g = self.slot.lock().unwrap();
        let same = g.as_ref().map(|s| s.ptr == ptr).unwrap_or(false);
        let out = if same { g.take() } else { None };
        self.cv.notify_all();
        out
    }

    fn wait_for(&self, dur: Duration) -> Option<Arc<Session>> {
        let deadline = Instant::now() + dur;
        let mut g = self.slot.lock().unwrap();
        loop {
            if let Some(s) = g.as_ref() {
                return Some(s.clone());
            }
            let now = Instant::now();
            if now >= deadline {
                return None;
            }
            let (ng, _) = self.cv.wait_timeout(g, deadline - now).unwrap();
            g = ng;
        }
    }
}

struct ConnGuard {
    active: Arc<AtomicUsize>,
}

impl Drop for ConnGuard {
    fn drop(&mut self) {
        self.active.fetch_sub(1, Ordering::SeqCst);
    }
}

fn client(argv: &[String]) -> Result<(), String> {
    let a = args::parse(
        argv,
        &[
            "server",
            "deriv",
            "local",
            "target",
            "padding",
            "timeout-ms",
            "max-conns",
            "title",
            "metrics-interval-ms",
        ],
        &["help"],
    )?;
    if a.has("help") {
        print_help("client");
        return Ok(());
    }
    let server = a.require("server")?.to_string();
    if !util::is_host_port(&server) {
        return Err(format!("--server 必须是 host:port，收到: {server}"));
    }
    let deriv_path = PathBuf::from(a.require("deriv")?);
    let local = a.require("local")?.to_string();
    if !util::is_host_port(&local) {
        return Err(format!("--local 必须是 host:port，收到: {local}"));
    }
    let target = a.require("target")?.to_string();
    if !util::is_host_port(&target) {
        return Err(format!("--target 必须是 host:port，收到: {target}"));
    }
    let padding = pad_from(a.get("padding").unwrap_or("balanced"))?;
    let timeout_ms: i32 = a.num_or("timeout-ms", 10_000i32)?;
    if timeout_ms <= 0 {
        return Err("--timeout-ms 必须为正数".to_string());
    }
    let max_conns: usize = a.num_or("max-conns", 256usize)?;
    if max_conns == 0 {
        return Err("--max-conns 必须大于 0".to_string());
    }
    let metrics_ms: u64 = a.num_or("metrics-interval-ms", 5_000u64)?;
    let title = a.get("title").unwrap_or("sp-shield/0.1").to_string();

    let mut deriv = wfp_deriv_array_t::default();
    let deriv_c = cstring(&deriv_path.to_string_lossy(), "客户端 DerivArray 路径")?;
    let rc = unsafe { (api().load_client_deriv_file)(deriv_c.as_ptr(), &mut deriv) };
    if rc != 0 {
        return Err(format!(
            "加载客户端 DerivArray 失败 {} (rc={rc}): {}",
            deriv_path.display(),
            wfp::last_error()
        ));
    }
    info(format!(
        "client deriv loaded client_id={} file={}",
        deriv.client_id,
        deriv_path.display()
    ));

    let listener = TcpListener::bind(&local)
        .map_err(|e| format!("本地监听失败 {local}: {e}"))?;
    let bound = listener
        .local_addr()
        .map_err(|e| format!("读取本地监听地址失败: {e}"))?;
    let bound_s = bound.to_string();
    util::set_wake_addr(&bound_s);
    info(format!("client listening {bound_s}"));

    let hub = Arc::new(Hub::new());

    // 会话监管线程：断线指数退避重连（1s → 2s → ... → 30s 上限）。
    {
        let hub = hub.clone();
        let server = server.clone();
        let title = title.clone();
        let bound_s = bound_s.clone();
        std::thread::spawn(move || {
            supervise(hub, server, deriv, padding, timeout_ms, title, bound_s);
        });
    }

    if metrics_ms > 0 {
        let hub = hub.clone();
        std::thread::spawn(move || metrics_loop(hub, metrics_ms));
    }

    let active = Arc::new(AtomicUsize::new(0));
    let peak = Arc::new(AtomicUsize::new(0));
    let accepted = Arc::new(AtomicU64::new(0));
    let target = Arc::new(cstring(&target, "--target")?);

    for conn in listener.incoming() {
        if util::stopping() {
            break;
        }
        let conn = match conn {
            Ok(c) => c,
            Err(e) => {
                if util::stopping() {
                    break;
                }
                warn(format!("accept 失败: {e}"));
                std::thread::sleep(Duration::from_millis(100));
                continue;
            }
        };
        if util::stopping() {
            break;
        }

        let n = active.fetch_add(1, Ordering::SeqCst) + 1;
        if n > max_conns {
            active.fetch_sub(1, Ordering::SeqCst);
            drop(conn);
            warn(format!(
                "并发连接已达上限 {max_conns}，拒绝新连接（不进入 WFP 隧道）"
            ));
            continue;
        }
        peak.fetch_max(n, Ordering::SeqCst);
        accepted.fetch_add(1, Ordering::SeqCst);

        let guard = ConnGuard {
            active: active.clone(),
        };
        let hub = hub.clone();
        let target = target.clone();
        std::thread::spawn(move || {
            let _guard = guard;
            handle_conn(conn, hub, target);
        });
    }

    info("client stopping");
    hub.take_all();
    std::thread::sleep(Duration::from_millis(300));
    info(format!(
        "client stopped accepted={} peak_conns={}",
        accepted.load(Ordering::SeqCst),
        peak.load(Ordering::SeqCst)
    ));
    Ok(())
}

impl Hub {
    fn take_all(&self) {
        let mut g = self.slot.lock().unwrap();
        *g = None;
        self.cv.notify_all();
    }
}

fn supervise(
    hub: Arc<Hub>,
    server: String,
    deriv: wfp_deriv_array_t,
    padding: i32,
    timeout_ms: i32,
    title: String,
    local_addr: String,
) {
    let server_c = match cstring(&server, "--server") {
        Ok(c) => c,
        Err(e) => {
            warn(e);
            return;
        }
    };
    let title_c = match cstring(&title, "--title") {
        Ok(c) => c,
        Err(_) => CString::new("sp-shield").unwrap(),
    };
    let mut backoff = 1_000u64;
    let mut attempt: u32 = 0;
    let mut first = true;

    loop {
        if util::stopping() {
            return;
        }
        attempt += 1;
        let t0 = Instant::now();
        let ptr = unsafe {
            (api().client_connect)(
                server_c.as_ptr(),
                &deriv,
                padding,
                title_c.as_ptr(),
                timeout_ms,
            )
        };
        if ptr.is_null() {
            let err = wfp::last_error();
            if util::stopping() {
                return;
            }
            warn(format!(
                "WFP 连接失败（第 {attempt} 次）: {err}；{} ms 后重试",
                backoff
            ));
            sleep_sliced(backoff);
            backoff = backoff.saturating_mul(2).min(30_000);
            continue;
        }

        let sess = Arc::new(Session { ptr });
        let handshake_ms = t0.elapsed().as_millis() as u64;
        hub.set(sess.clone());
        backoff = 1_000;

        if first {
            first = false;
            info(format!("client ready {local_addr}"));
        }
        info(format!(
            "client session established handshake_ms={handshake_ms} attempt={attempt}"
        ));

        // 保持会话直到被某个连接线程判定为失效。
        loop {
            if util::stopping() {
                return;
            }
            std::thread::sleep(Duration::from_millis(200));
            let alive = hub
                .get()
                .map(|s| Arc::ptr_eq(&s, &sess))
                .unwrap_or(false);
            if !alive {
                break;
            }
        }
        drop(hub.take_if(ptr));
        drop(sess);
        if util::stopping() {
            return;
        }
        info("client session lost; reconnecting");
        attempt = 0;
    }
}

fn metrics_loop(hub: Arc<Hub>, interval_ms: u64) {
    let mut next = Instant::now() + Duration::from_millis(interval_ms);
    loop {
        if util::stopping() {
            return;
        }
        std::thread::sleep(Duration::from_millis(200));
        if Instant::now() < next {
            continue;
        }
        next = Instant::now() + Duration::from_millis(interval_ms);
        let sess = match hub.get() {
            Some(s) => s,
            None => continue,
        };
        let mut snap = wfp_qos_snapshot_t::default();
        let rc = unsafe { (api().session_get_metrics)(sess.ptr, &mut snap) };
        if rc == 0 {
            println!(
                "sp-shield: metrics tx_bytes={} rx_bytes={} tx_cells={} rx_cells={} \
                 dropped_cells={} pad_bytes={} streams={} rekey_count={} rtt_us={} \
                 deriv_ok={} deriv_fail={}",
                snap.tx_bytes,
                snap.rx_bytes,
                snap.tx_cells,
                snap.rx_cells,
                snap.dropped_cells,
                snap.pad_bytes,
                snap.active_streams,
                snap.rekey_count,
                snap.rtt_us,
                snap.deriv_ok,
                snap.deriv_fail
            );
        }
    }
}

fn handle_conn(mut local: TcpStream, hub: Arc<Hub>, target: Arc<CString>) {
    let _ = local.set_nodelay(true);

    let sess = match hub.wait_for(Duration::from_secs(10)) {
        Some(s) => s,
        None => {
            if !util::stopping() {
                warn("10s 内没有可用的 WFP 会话，丢弃本地连接");
            }
            return;
        }
    };

    let stream = unsafe { (api().stream_open)(sess.ptr, target.as_ptr(), 0) };
    if stream.is_null() {
        let err = wfp::last_error();
        drop(hub.take_if(sess.ptr));
        if !util::stopping() {
            warn(format!("wfp_stream_open({}) 失败: {err}", target.to_string_lossy()));
        }
        return;
    }

    let sptr = stream as usize;
    let up_local = match local.try_clone() {
        Ok(s) => s,
        Err(e) => {
            warn(format!("try_clone 本地连接失败: {e}"));
            unsafe { (api().stream_close)(stream) };
            return;
        }
    };

    // 上行：本地 → WFP 流；读到 EOF 时半关闭流写方向。
    let up = std::thread::spawn(move || {
        let mut lp = up_local;
        let mut buf = vec![0u8; COPY_BUF];
        loop {
            match lp.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    let rc =
                        unsafe { (api().stream_write)(sptr as *mut c_void, buf.as_ptr(), n) };
                    if rc < 0 {
                        break;
                    }
                }
                Err(ref e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(_) => break,
            }
        }
        unsafe { (api().stream_shutdown_write)(sptr as *mut c_void) };
    });

    // 下行在本线程：流 → 本地；结束后 shutdown 本地并回收上行线程。
    let mut buf = vec![0u8; COPY_BUF];
    loop {
        let n = unsafe { (api().stream_read)(stream, buf.as_mut_ptr(), buf.len()) };
        if n <= 0 {
            break;
        }
        if local.write_all(&buf[..n as usize]).is_err() {
            break;
        }
    }
    let _ = local.shutdown(Shutdown::Both);
    let _ = up.join();
    unsafe { (api().stream_close)(stream) };
}

// ---------------------------------------------------------------- qos

fn qos(argv: &[String]) -> Result<(), String> {
    let a = args::parse(
        argv,
        &["bytes", "streams", "padding"],
        &["help"],
    )?;
    if a.has("help") {
        print_help("qos");
        return Ok(());
    }
    let bytes: u64 = a.num_or("bytes", 64u64 * 1024 * 1024)?;
    if bytes == 0 {
        return Err("--bytes 必须大于 0".to_string());
    }
    let streams: usize = a.num_or("streams", 4usize)?;
    if streams == 0 {
        return Err("--streams 必须大于 0".to_string());
    }
    let padding = pad_from(a.get("padding").unwrap_or("balanced"))?;

    info(format!(
        "qos benchmark start bytes_per_dir={bytes} streams={streams} padding={}",
        padding_name(padding)
    ));
    let mut res = wfp_bench_result_t::default();
    let t0 = Instant::now();
    let rc = unsafe { (api().run_qos_benchmark)(bytes, streams, padding, &mut res) };
    if rc != 0 {
        return Err(format!(
            "wfp_run_qos_benchmark 失败 (rc={rc}): {}",
            wfp::last_error()
        ));
    }
    let wall_ms = t0.elapsed().as_millis() as u64;
    let g = res.gate;
    info(format!(
        "qos uplink   {:.3} Gbps (threshold >=2.000, ok={})",
        g.uplink_gbps, g.uplink_ok
    ));
    info(format!(
        "qos downlink {:.3} Gbps (threshold >=2.000, ok={})",
        g.downlink_gbps, g.downlink_ok
    ));
    info(format!(
        "qos loss     {:.3} % (threshold <=5.000, ok={})",
        g.packet_loss_pct, g.loss_ok
    ));
    info(format!(
        "qos gate={} elapsed_sec={:.3} wall_ms={}",
        if g.passed != 0 { "PASS" } else { "FAIL" },
        res.elapsed_sec,
        wall_ms
    ));
    info(format!(
        "qos traffic tx_bytes={} rx_bytes={} tx_cells={} rx_cells={} dropped_cells={}",
        res.tx_bytes, res.rx_bytes, res.tx_cells, res.rx_cells, res.dropped_cells
    ));
    info(format!(
        "qos crypto deriv_verified={} server_crypto_ops={}",
        res.deriv_verified, res.server_crypto_ops
    ));
    println!(
        "sp-shield: qos result gate={} uplink_gbps={:.3} downlink_gbps={:.3} loss_pct={:.3}",
        if g.passed != 0 { "PASS" } else { "FAIL" },
        g.uplink_gbps,
        g.downlink_gbps,
        g.packet_loss_pct
    );
    Ok(())
}

// ---------------------------------------------------------------- probe

fn probe(argv: &[String]) -> Result<(), String> {
    let a = args::parse(
        argv,
        &["server", "deriv", "target", "padding", "timeout-ms"],
        &["help"],
    )?;
    if a.has("help") {
        print_help("probe");
        return Ok(());
    }
    let server = a.require("server")?.to_string();
    if !util::is_host_port(&server) {
        return Err(format!("--server 必须是 host:port，收到: {server}"));
    }
    let deriv_path = PathBuf::from(a.require("deriv")?);
    let target = a.get("target").unwrap_or("127.0.0.1:1").to_string();
    if !util::is_host_port(&target) {
        return Err(format!("--target 必须是 host:port，收到: {target}"));
    }
    let padding = pad_from(a.get("padding").unwrap_or("balanced"))?;
    let timeout_ms: i32 = a.num_or("timeout-ms", 10_000i32)?;

    let mut deriv = wfp_deriv_array_t::default();
    let deriv_c = cstring(&deriv_path.to_string_lossy(), "客户端 DerivArray 路径")?;
    let rc = unsafe { (api().load_client_deriv_file)(deriv_c.as_ptr(), &mut deriv) };
    if rc != 0 {
        return Err(format!(
            "加载客户端 DerivArray 失败 {} (rc={rc}): {}",
            deriv_path.display(),
            wfp::last_error()
        ));
    }
    let server_c = cstring(&server, "--server")?;
    let title = cstring("sp-shield-probe", "--title")?;

    let t0 = Instant::now();
    let sess = unsafe {
        (api().client_connect)(server_c.as_ptr(), &deriv, padding, title.as_ptr(), timeout_ms)
    };
    let handshake_ms = t0.elapsed().as_millis() as u64;
    if sess.is_null() {
        return Err(format!("wfp_client_connect 失败: {}", wfp::last_error()));
    }
    info(format!(
        "probe handshake ok handshake_ms={handshake_ms} server={server} client_id={}",
        deriv.client_id
    ));

    let target_c = cstring(&target, "--target")?;
    let t1 = Instant::now();
    let stream = unsafe { (api().stream_open)(sess, target_c.as_ptr(), 0) };
    let stream_open_ms = t1.elapsed().as_millis() as u64;
    let stream_result = if stream.is_null() {
        format!("rejected: {}", wfp::last_error())
    } else {
        unsafe { (api().stream_close)(stream) };
        "opened".to_string()
    };
    info(format!(
        "probe stream target={target} open_ms={stream_open_ms} result={stream_result}"
    ));

    let mut snap = wfp_qos_snapshot_t::default();
    let mrc = unsafe { (api().session_get_metrics)(sess, &mut snap) };
    if mrc == 0 {
        info(format!(
            "probe metrics tx_bytes={} rx_bytes={} tx_cells={} rx_cells={} rekey_count={} rtt_us={} deriv_ok={} deriv_fail={}",
            snap.tx_bytes,
            snap.rx_bytes,
            snap.tx_cells,
            snap.rx_cells,
            snap.rekey_count,
            snap.rtt_us,
            snap.deriv_ok,
            snap.deriv_fail
        ));
    } else {
        warn(format!("wfp_session_get_metrics 返回 {mrc}"));
    }

    unsafe { (api().session_close)(sess) };
    let total_ms = t0.elapsed().as_millis() as u64;
    info(format!("probe ok total_ms={total_ms}"));
    Ok(())
}

// ---------------------------------------------------------------- help

pub fn print_help(cmd: &str) {
    match cmd {
        "keygen" => println!(
            r#"sp-shield keygen —— 生成服务端 ServiceKey 与客户端 DerivArray

用法:
  sp-shield keygen --dir <目录> [--client-id N]

参数:
  --dir <目录>       输出目录（不存在会自动创建）
  --client-id N      为哪个客户端签发 DerivArray，默认 1

生成:
  <目录>/wfp-server.key    服务端 ServiceKey（务必保密）
  <目录>/wfp-client.deriv  客户端 DerivArray（可下发给网关）

说明:
  密钥用 WFP 库自带 wfp_save_server_key_file / wfp_save_client_deriv_file 写入，
  随后尽力用 icacls 收紧 ACL（仅当前用户 / SYSTEM / Administrators）。
"#
        ),
        "serve" => println!(
            r#"sp-shield serve —— 启动 WFP 服务端，按客户端请求的 target 主动建连并桥接

用法:
  sp-shield serve --listen <ip:port> --key <wfp-server.key> [选项]

参数:
  --listen <ip:port>   监听地址，端口写 0 表示由系统分配（就绪行会打印实际地址）
  --key <path>         服务端密钥文件（keygen 生成）
  --exit <host:port>   建议的默认出口目标（仅通告给客户端，见下方限制）
  --padding <mode>     off | bulk | balanced | interactive，默认 balanced
  --probe <mode>       silent | decoy，默认 silent
  --decoy <addr>       decoy 模式下探测流量的诱饵地址
  --circuit-only       只接受 circuit 代理标志的流（增强模式）

输出:
  sp-shield: serve ready <实际地址>     ← 脚本可据此识别就绪

限制（重要）:
  wfp_c.h 的服务端桥接是固定 on_open 实现：客户端请求哪个 target 就连哪个，
  C ABI 没有 target 回调/白名单，因此 --exit 只能作为握手响应里通告的
  “建议默认目标”，不能强制拒绝其它 target。要强制限制请用防火墙/私网隔离。
"#
        ),
        "client" => println!(
            r#"sp-shield client —— 本地 TCP 监听 → 每条连接一条 WFP 流 → 固定 target

用法:
  sp-shield client --server <host:port> --deriv <wfp-client.deriv> \
                   --local <ip:port> --target <host:port> [选项]

参数:
  --server <host:port>    WFP 服务端地址
  --deriv <path>          客户端 DerivArray 文件
  --local <ip:port>       本地监听地址，端口 0 表示随机（就绪行打印实际地址）
  --target <host:port>    固定目标（明文 HTTP 源站，如 127.0.0.1:3000）
  --padding <mode>        off | bulk | balanced | interactive，默认 balanced
  --timeout-ms N          握手超时，默认 10000
  --max-conns N           最大并发本地连接，默认 256（超限直接关闭）
  --title <str>           握手标题（默认 sp-shield/0.1）
  --metrics-interval-ms N 指标打印间隔，默认 5000，0 表示关闭

输出:
  sp-shield: client listening <本地地址>
  sp-shield: client ready <本地地址>     ← 首次 WFP 会话建立后打印
  sp-shield: metrics tx_bytes=... tx_cells=... rekey_count=...

行为:
  每个本地连接调用 wfp_stream_open(sess, target, 0)，两线程双向拷贝，
  半关闭用 wfp_stream_shutdown_write；会话断开后按 1s→2s→…→30s 指数退避重连，
  本地监听不停，重连成功后新连接使用新会话。
"#
        ),
        "qos" => println!(
            r#"sp-shield qos —— 运行 WFP 库自带的双向 QoS 门禁基准

用法:
  sp-shield qos [--bytes N] [--streams N] [--padding <mode>]

参数:
  --bytes N       每个方向传输字节数，默认 67108864 (64 MiB)
  --streams N     并行流数，默认 4
  --padding <mode> off | bulk | balanced | interactive，默认 balanced

门禁: 上下行均 ≥ 2 Gbps 且丢包 ≤ 5% 记 PASS。
基准内部自建回声服务端，不依赖外部 serve。
"#
        ),
        "probe" => println!(
            r#"sp-shield probe —— 健康检查：握手、开流、QoS 快照

用法:
  sp-shield probe --server <host:port> --deriv <wfp-client.deriv> [选项]

参数:
  --server <host:port>  WFP 服务端地址
  --deriv <path>        客户端 DerivArray 文件
  --target <host:port>  探测用 target，默认 127.0.0.1:1（预期被拒绝/连不上）
  --padding <mode>      off | bulk | balanced | interactive，默认 balanced
  --timeout-ms N        握手超时，默认 10000

输出: 握手耗时、开流耗时、tx/rx cells、rekey_count、rtt_us。
"#
        ),
        _ => println!("未知子命令: {cmd}"),
    }
}
