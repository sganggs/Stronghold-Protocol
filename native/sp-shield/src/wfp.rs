//! 运行时动态加载 WFP 共享库（Windows: LoadLibraryW/GetProcAddress; Unix: dlopen/dlsym）。
//!
//! 不使用静态导入库，避免运行库/链接器版本不匹配。
//! 所有结构体与函数签名以 `vendor/wfp-minimal/include/wfp/wfp_c.h` 为准。

#![allow(non_camel_case_types, non_snake_case, dead_code)]

use std::ffi::{c_char, c_void, CStr};
#[cfg(windows)]
use std::os::windows::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

pub const WFP_ABI_VERSION: u32 = 0x0001_0000;

pub const WFP_PADDING_OFF: i32 = 0;
pub const WFP_PADDING_BULK: i32 = 1;
pub const WFP_PADDING_BALANCED: i32 = 2;
pub const WFP_PADDING_INTERACTIVE: i32 = 3;

pub const WFP_PROBE_SILENT: i32 = 0;
pub const WFP_PROBE_DECOY: i32 = 1;

pub const WFP_OK: i32 = 0;

pub const ENV_DLL: &str = "SP_WFP_DLL";

#[repr(C)]
#[derive(Clone, Copy)]
pub struct wfp_service_key_t {
    pub bytes: [u8; 32],
}

impl Default for wfp_service_key_t {
    fn default() -> Self {
        Self { bytes: [0u8; 32] }
    }
}

#[repr(C)]
#[derive(Clone, Copy, Default, Debug)]
pub struct wfp_deriv_array_t {
    pub client_id: u64,
    pub lanes: [u64; 4],
}

#[repr(C)]
#[derive(Clone, Copy, Default, Debug)]
pub struct wfp_qos_snapshot_t {
    pub tx_bytes: u64,
    pub rx_bytes: u64,
    pub tx_cells: u64,
    pub rx_cells: u64,
    pub dropped_cells: u64,
    pub pad_bytes: u64,
    pub active_streams: u64,
    pub rekey_count: u64,
    pub deriv_ok: u64,
    pub deriv_fail: u64,
    pub server_crypto_ops: u64,
    pub rtt_us: u64,
}

#[repr(C)]
#[derive(Clone, Copy, Default, Debug)]
pub struct wfp_qos_gate_report_t {
    pub uplink_gbps: f64,
    pub downlink_gbps: f64,
    pub packet_loss_pct: f64,
    pub uplink_ok: i32,
    pub downlink_ok: i32,
    pub loss_ok: i32,
    pub passed: i32,
}

#[repr(C)]
#[derive(Clone, Copy, Default, Debug)]
pub struct wfp_bench_result_t {
    pub gate: wfp_qos_gate_report_t,
    pub elapsed_sec: f64,
    pub tx_bytes: u64,
    pub rx_bytes: u64,
    pub tx_cells: u64,
    pub rx_cells: u64,
    pub dropped_cells: u64,
    pub deriv_verified: u64,
    pub server_crypto_ops: u64,
}

#[cfg(windows)]
#[link(name = "kernel32")]
extern "system" {
    fn LoadLibraryW(lp_lib_file_name: *const u16) -> *mut c_void;
    fn GetProcAddress(h_module: *mut c_void, lp_proc_name: *const u8) -> *mut c_void;
}

#[cfg(unix)]
#[cfg_attr(target_os = "linux", link(name = "dl"))]
extern "C" {
    fn dlopen(filename: *const c_char, flags: i32) -> *mut c_void;
    fn dlsym(handle: *mut c_void, symbol: *const c_char) -> *mut c_void;
    fn dlerror() -> *const c_char;
}

#[cfg(windows)]
const DEFAULT_LIB_NAME: &str = "wfp.dll";
#[cfg(target_os = "macos")]
const DEFAULT_LIB_NAME: &str = "libwfp.dylib";
#[cfg(all(unix, not(target_os = "macos")))]
const DEFAULT_LIB_NAME: &str = "libwfp.so";

pub struct Api {
    pub version: unsafe extern "system" fn() -> *const c_char,
    pub abi_version: unsafe extern "system" fn() -> u32,
    pub last_error: unsafe extern "system" fn() -> *const c_char,

    pub keygen_server: unsafe extern "system" fn(*mut wfp_service_key_t) -> i32,
    pub issue_deriv_array:
        unsafe extern "system" fn(*const wfp_service_key_t, u64, *mut wfp_deriv_array_t) -> i32,
    pub verify_deriv_array:
        unsafe extern "system" fn(*const wfp_deriv_array_t, *const wfp_service_key_t) -> i32,
    pub save_server_key_file: unsafe extern "system" fn(*const c_char, *const wfp_service_key_t) -> i32,
    pub load_server_key_file: unsafe extern "system" fn(*const c_char, *mut wfp_service_key_t) -> i32,
    pub save_client_deriv_file:
        unsafe extern "system" fn(*const c_char, *const wfp_deriv_array_t) -> i32,
    pub load_client_deriv_file:
        unsafe extern "system" fn(*const c_char, *mut wfp_deriv_array_t) -> i32,

    pub server_start: unsafe extern "system" fn(
        *const c_char,
        *const wfp_service_key_t,
        i32,
        i32,
        *const c_char,
        *const c_char,
        i32,
    ) -> *mut c_void,
    pub server_addr: unsafe extern "system" fn(*const c_void, *mut c_char, usize) -> i32,
    pub server_port: unsafe extern "system" fn(*const c_void) -> u16,
    pub server_active_sessions: unsafe extern "system" fn(*const c_void) -> usize,
    pub server_stop: unsafe extern "system" fn(*mut c_void),

    pub client_connect: unsafe extern "system" fn(
        *const c_char,
        *const wfp_deriv_array_t,
        i32,
        *const c_char,
        i32,
    ) -> *mut c_void,
    pub session_get_metrics:
        unsafe extern "system" fn(*const c_void, *mut wfp_qos_snapshot_t) -> i32,
    pub session_rekey: unsafe extern "system" fn(*mut c_void) -> i32,
    pub session_close: unsafe extern "system" fn(*mut c_void),

    pub stream_open: unsafe extern "system" fn(*mut c_void, *const c_char, i32) -> *mut c_void,
    pub stream_write: unsafe extern "system" fn(*mut c_void, *const u8, usize) -> i32,
    pub stream_read: unsafe extern "system" fn(*mut c_void, *mut u8, usize) -> i32,
    pub stream_shutdown_write: unsafe extern "system" fn(*mut c_void),
    pub stream_close: unsafe extern "system" fn(*mut c_void),

    pub run_qos_benchmark:
        unsafe extern "system" fn(u64, usize, i32, *mut wfp_bench_result_t) -> i32,

    pub dll_path: PathBuf,
    pub dll_source: String,
}

// 函数指针都是裸指针大小的纯数据，PathBuf/String 也是 Send+Sync。
unsafe impl Send for Api {}
unsafe impl Sync for Api {}

static API: OnceLock<Api> = OnceLock::new();

/// DLL 路径解析顺序：
/// 1. `--dll <path>`
/// 2. 环境变量 `SP_WFP_DLL`
/// 3. 可执行文件同目录 `wfp.dll`
pub fn resolve_dll_path(explicit: Option<&str>) -> Result<(PathBuf, String), String> {
    let canon = |p: PathBuf| std::fs::canonicalize(&p).unwrap_or(p);

    if let Some(p) = explicit {
        if p.trim().is_empty() {
            return Err("--dll 取值为空".to_string());
        }
        let path = PathBuf::from(p);
        if !path.is_file() {
            return Err(format!("--dll 指定的文件不存在: {}", path.display()));
        }
        return Ok((canon(path), "--dll 参数".to_string()));
    }
    if let Ok(p) = std::env::var(ENV_DLL) {
        if !p.trim().is_empty() {
            let path = PathBuf::from(p);
            if !path.is_file() {
                return Err(format!(
                    "环境变量 {} 指向的文件不存在: {}",
                    ENV_DLL,
                    path.display()
                ));
            }
            return Ok((canon(path), format!("环境变量 {}", ENV_DLL)));
        }
    }

    let mut tried: Vec<String> = Vec::new();
    let mut candidates: Vec<(PathBuf, String)> = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push((dir.join(DEFAULT_LIB_NAME), "可执行文件同目录".to_string()));
        }
    }

    for (path, source) in candidates {
        if path.is_file() {
            return Ok((canon(path), source));
        }
        tried.push(format!("{} ({})", path.display(), source));
    }
    Err(format!(
        "未找到 {DEFAULT_LIB_NAME}，已尝试：\n  {}",
        tried.join("\n  ")
    ))
}

#[cfg(windows)]
fn wide(path: &Path) -> Vec<u16> {
    path.as_os_str().encode_wide().chain(std::iter::once(0)).collect()
}

#[cfg(windows)]
unsafe fn open_library(path: &Path) -> Result<*mut c_void, String> {
    let w = wide(path);
    let lib = LoadLibraryW(w.as_ptr());
    if lib.is_null() {
        return Err(format!(
            "LoadLibraryW 失败: {}（os error {}）",
            path.display(),
            std::io::Error::last_os_error()
        ));
    }
    Ok(lib)
}

#[cfg(unix)]
unsafe fn open_library(path: &Path) -> Result<*mut c_void, String> {
    use std::os::unix::ffi::OsStrExt;
    let cpath = std::ffi::CString::new(path.as_os_str().as_bytes())
        .map_err(|_| format!("非法库路径: {}", path.display()))?;
    const RTLD_NOW: i32 = 2;
    let lib = dlopen(cpath.as_ptr(), RTLD_NOW);
    if lib.is_null() {
        let err = dlerror();
        let msg = if err.is_null() {
            "unknown dlopen error".to_string()
        } else {
            CStr::from_ptr(err).to_string_lossy().into_owned()
        };
        return Err(format!("dlopen 失败: {} ({msg})", path.display()));
    }
    Ok(lib)
}

#[cfg(windows)]
unsafe fn symbol<T: Copy>(lib: *mut c_void, name: &str) -> Result<T, String> {
    let cname = std::ffi::CString::new(name).map_err(|_| format!("非法导出名: {name}"))?;
    let proc = GetProcAddress(lib, cname.as_ptr() as *const u8);
    if proc.is_null() {
        return Err(format!("{DEFAULT_LIB_NAME} 缺少导出函数: {name}"));
    }
    Ok(std::mem::transmute_copy::<*mut c_void, T>(&proc))
}

#[cfg(unix)]
unsafe fn symbol<T: Copy>(lib: *mut c_void, name: &str) -> Result<T, String> {
    let cname = std::ffi::CString::new(name).map_err(|_| format!("非法导出名: {name}"))?;
    let proc = dlsym(lib, cname.as_ptr());
    if proc.is_null() {
        return Err(format!("{DEFAULT_LIB_NAME} 缺少导出函数: {name}"));
    }
    Ok(std::mem::transmute_copy::<*mut c_void, T>(&proc))
}

macro_rules! load_api {
    ($lib:expr, $path:expr, $src:expr, $( $name:literal => $field:ident : $ty:ty ),* $(,)?) => {
        Ok(Api {
            dll_path: $path,
            dll_source: $src,
            $( $field: unsafe { symbol::<$ty>($lib, $name)? }, )*
        })
    };
}

impl Api {
    fn load(path: PathBuf, source: String) -> Result<Api, String> {
        let lib = unsafe { open_library(&path)? };
        load_api!(lib, path, source,
            "wfp_version" => version: unsafe extern "system" fn() -> *const c_char,
            "wfp_abi_version" => abi_version: unsafe extern "system" fn() -> u32,
            "wfp_last_error" => last_error: unsafe extern "system" fn() -> *const c_char,
            "wfp_keygen_server" => keygen_server: unsafe extern "system" fn(*mut wfp_service_key_t) -> i32,
            "wfp_issue_deriv_array" => issue_deriv_array: unsafe extern "system" fn(*const wfp_service_key_t, u64, *mut wfp_deriv_array_t) -> i32,
            "wfp_verify_deriv_array" => verify_deriv_array: unsafe extern "system" fn(*const wfp_deriv_array_t, *const wfp_service_key_t) -> i32,
            "wfp_save_server_key_file" => save_server_key_file: unsafe extern "system" fn(*const c_char, *const wfp_service_key_t) -> i32,
            "wfp_load_server_key_file" => load_server_key_file: unsafe extern "system" fn(*const c_char, *mut wfp_service_key_t) -> i32,
            "wfp_save_client_deriv_file" => save_client_deriv_file: unsafe extern "system" fn(*const c_char, *const wfp_deriv_array_t) -> i32,
            "wfp_load_client_deriv_file" => load_client_deriv_file: unsafe extern "system" fn(*const c_char, *mut wfp_deriv_array_t) -> i32,
            "wfp_server_start" => server_start: unsafe extern "system" fn(*const c_char, *const wfp_service_key_t, i32, i32, *const c_char, *const c_char, i32) -> *mut c_void,
            "wfp_server_addr" => server_addr: unsafe extern "system" fn(*const c_void, *mut c_char, usize) -> i32,
            "wfp_server_port" => server_port: unsafe extern "system" fn(*const c_void) -> u16,
            "wfp_server_active_sessions" => server_active_sessions: unsafe extern "system" fn(*const c_void) -> usize,
            "wfp_server_stop" => server_stop: unsafe extern "system" fn(*mut c_void),
            "wfp_client_connect" => client_connect: unsafe extern "system" fn(*const c_char, *const wfp_deriv_array_t, i32, *const c_char, i32) -> *mut c_void,
            "wfp_session_get_metrics" => session_get_metrics: unsafe extern "system" fn(*const c_void, *mut wfp_qos_snapshot_t) -> i32,
            "wfp_session_rekey" => session_rekey: unsafe extern "system" fn(*mut c_void) -> i32,
            "wfp_session_close" => session_close: unsafe extern "system" fn(*mut c_void),
            "wfp_stream_open" => stream_open: unsafe extern "system" fn(*mut c_void, *const c_char, i32) -> *mut c_void,
            "wfp_stream_write" => stream_write: unsafe extern "system" fn(*mut c_void, *const u8, usize) -> i32,
            "wfp_stream_read" => stream_read: unsafe extern "system" fn(*mut c_void, *mut u8, usize) -> i32,
            "wfp_stream_shutdown_write" => stream_shutdown_write: unsafe extern "system" fn(*mut c_void),
            "wfp_stream_close" => stream_close: unsafe extern "system" fn(*mut c_void),
            "wfp_run_qos_benchmark" => run_qos_benchmark: unsafe extern "system" fn(u64, usize, i32, *mut wfp_bench_result_t) -> i32,
        )
    }
}

/// 加载并初始化全局 API（幂等）。
pub fn init(explicit: Option<&str>) -> Result<(), String> {
    if API.get().is_some() {
        return Ok(());
    }
    let (path, source) = resolve_dll_path(explicit)?;
    let api = Api::load(path, source)?;
    let abi = unsafe { (api.abi_version)() };
    if abi != WFP_ABI_VERSION {
        eprintln!(
            "sp-shield: warn WFP ABI 版本不匹配: dll=0x{:08x} 期望=0x{:08x}",
            abi, WFP_ABI_VERSION
        );
    }
    API.set(api)
        .map_err(|_| "WFP API 重复初始化".to_string())?;
    Ok(())
}

pub fn api() -> &'static Api {
    API.get().expect("WFP API 尚未初始化")
}

pub fn version_string() -> String {
    unsafe {
        let p = (api().version)();
        if p.is_null() {
            return "unknown".to_string();
        }
        CStr::from_ptr(p).to_string_lossy().into_owned()
    }
}

pub fn abi_version() -> u32 {
    unsafe { (api().abi_version)() }
}

pub fn last_error() -> String {
    unsafe {
        let p = (api().last_error)();
        if p.is_null() {
            return String::new();
        }
        let s = CStr::from_ptr(p).to_string_lossy().into_owned();
        if s.is_empty() {
            "（库未提供详细错误）".to_string()
        } else {
            s
        }
    }
}

pub fn dll_path() -> &'static Path {
    &api().dll_path
}

pub fn dll_source() -> &'static str {
    &api().dll_source
}

/// 打印用路径：去掉 Windows canonicalize 产生的 `\\?\` 前缀。
pub fn dll_path_display() -> String {
    let s = api().dll_path.to_string_lossy().to_string();
    s.strip_prefix(r"\\?\").unwrap_or(&s).to_string()
}
