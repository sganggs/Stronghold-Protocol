//! 日志、Ctrl+C、Windows ACL 收紧等杂项。

use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::OnceLock;

/// 全局停止标志（Ctrl+C / Ctrl+Break）。
pub static STOP: AtomicBool = AtomicBool::new(false);

static CTRL_COUNT: AtomicU32 = AtomicU32::new(0);
static WAKE_ADDR: OnceLock<String> = OnceLock::new();

pub fn stopping() -> bool {
    STOP.load(Ordering::SeqCst)
}

/// 注册本地监听地址，供 Ctrl+C 处理函数自我唤醒阻塞中的 accept。
pub fn set_wake_addr(addr: &str) {
    let _ = WAKE_ADDR.set(addr.to_string());
}

pub fn info(msg: impl AsRef<str>) {
    println!("sp-shield: {}", msg.as_ref());
}

pub fn warn(msg: impl AsRef<str>) {
    eprintln!("sp-shield: warn {}", msg.as_ref());
}

#[cfg(windows)]
unsafe extern "system" fn ctrl_handler(_ctrl_type: u32) -> i32 {
    let n = CTRL_COUNT.fetch_add(1, Ordering::SeqCst);
    STOP.store(true, Ordering::SeqCst);
    if n >= 1 {
        // 第二次 Ctrl+C：交还系统默认处理，确保进程一定能退出。
        return 0;
    }
    if let Some(addr) = WAKE_ADDR.get() {
        if let Ok(sa) = addr.parse::<std::net::SocketAddr>() {
            let sa = if sa.ip().is_unspecified() {
                std::net::SocketAddr::from((std::net::Ipv4Addr::LOCALHOST, sa.port()))
            } else {
                sa
            };
            let _ = std::net::TcpStream::connect_timeout(&sa, std::time::Duration::from_millis(300));
        }
    }
    1 // 已处理，阻止默认终止
}

#[cfg(windows)]
extern "system" {
    fn SetConsoleCtrlHandler(
        handler: Option<unsafe extern "system" fn(u32) -> i32>,
        add: i32,
    ) -> i32;
    fn SetConsoleOutputCP(w_code_page_id: u32) -> i32;
    fn SetConsoleCP(w_code_page_id: u32) -> i32;
}

/// 让控制台按 UTF-8 显示中文（仅影响当前控制台，尽力而为）。
#[cfg(windows)]
pub fn enable_utf8_console() {
    unsafe {
        SetConsoleOutputCP(65001);
        SetConsoleCP(65001);
    }
}

#[cfg(unix)]
pub fn enable_utf8_console() {}

#[cfg(windows)]
pub fn install_ctrl_handler() {
    unsafe {
        SetConsoleCtrlHandler(Some(ctrl_handler), 1);
    }
}

#[cfg(unix)]
extern "C" fn unix_sig_handler(_sig: i32) {
    let n = CTRL_COUNT.fetch_add(1, Ordering::SeqCst);
    STOP.store(true, Ordering::SeqCst);
    if n >= 1 {
        std::process::exit(130);
    }
    if let Some(addr) = WAKE_ADDR.get() {
        if let Ok(sa) = addr.parse::<std::net::SocketAddr>() {
            let sa = if sa.ip().is_unspecified() {
                std::net::SocketAddr::from((std::net::Ipv4Addr::LOCALHOST, sa.port()))
            } else {
                sa
            };
            let _ = std::net::TcpStream::connect_timeout(&sa, std::time::Duration::from_millis(300));
        }
    }
}

#[cfg(unix)]
extern "C" {
    fn signal(sig: i32, handler: usize) -> usize;
}

#[cfg(unix)]
pub fn install_ctrl_handler() {
    const SIGINT: i32 = 2;
    const SIGTERM: i32 = 15;
    unsafe {
        signal(SIGINT, unix_sig_handler as usize);
        signal(SIGTERM, unix_sig_handler as usize);
    }
}

/// 尽力收紧 Windows ACL：去掉继承、只保留当前用户 / SYSTEM / Administrators。
/// 非 NTFS 或权限不足时返回 Err（调用方只告警，不失败）。
#[cfg(windows)]
pub fn tighten_acl(path: &Path) -> Result<(), String> {
    let p = path.to_string_lossy().to_string();
    let user = std::env::var("USERNAME").map_err(|_| "无法读取环境变量 USERNAME".to_string())?;

    let rm = std::process::Command::new("icacls")
        .arg(&p)
        .arg("/inheritance:r")
        .output()
        .map_err(|e| format!("无法运行 icacls: {e}"))?;
    if !rm.status.success() {
        return Err(format!(
            "icacls /inheritance:r 失败: {}",
            String::from_utf8_lossy(&rm.stderr).trim()
        ));
    }

    let grant = format!("{user}:F");
    let g = std::process::Command::new("icacls")
        .arg(&p)
        .arg("/grant:r")
        .arg(grant)
        .arg("SYSTEM:F")
        .arg("*S-1-5-32-544:F")
        .arg("/Q")
        .output()
        .map_err(|e| format!("无法运行 icacls: {e}"))?;
    if !g.status.success() {
        return Err(format!(
            "icacls /grant:r 失败: {}",
            String::from_utf8_lossy(&g.stderr).trim()
        ));
    }
    Ok(())
}

#[cfg(unix)]
pub fn tighten_acl(path: &Path) -> Result<(), String> {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600))
        .map_err(|e| format!("chmod 0600 失败: {e}"))
}

/// 解析 `host:port`（要求显式端口；IPv6 请用 `[::1]:port`）。
pub fn is_host_port(s: &str) -> bool {
    let (host, port) = match s.rsplit_once(':') {
        Some(v) => v,
        None => return false,
    };
    if host.is_empty() || port.is_empty() {
        return false;
    }
    if port.parse::<u16>().is_err() {
        return false;
    }
    true
}
