//! Stronghold Protocol —— SP-Shield 传输子任务
//!
//! 拓扑:
//!   [浏览器] --HTTPS--> [边缘 Node 网关] --127.0.0.1:local--> [sp-shield client]
//!        ==WFP 加密==> [sp-shield serve] --TCP--> [明文 HTTP 源站]
//!
//! 本程序无第三方 crate，wfp.dll 运行时动态加载。

mod args;
mod commands;
mod util;
mod wfp;

use std::process::exit;

const VERSION: &str = env!("CARGO_PKG_VERSION");

fn main() {
    util::enable_utf8_console();
    let raw: Vec<String> = std::env::args().skip(1).collect();
    if raw.is_empty() {
        print_usage();
        return;
    }

    let (dll, rest) = match extract_global_dll(&raw) {
        Ok(v) => v,
        Err(e) => {
            eprintln!("sp-shield: error {e}");
            exit(2);
        }
    };
    if rest.is_empty() {
        print_usage();
        return;
    }

    let cmd = rest[0].as_str();
    let argv = &rest[1..];

    match cmd {
        "-h" | "--help" | "help" => {
            print_usage();
            return;
        }
        "-V" | "--version" | "version" => {
            match wfp::init(dll.as_deref()) {
                Ok(()) => print_version(),
                Err(e) => {
                    eprintln!("sp-shield: error 加载 wfp.dll 失败: {e}");
                    exit(3);
                }
            }
            return;
        }
        "keygen" | "serve" | "client" | "qos" | "probe" => {}
        other => {
            eprintln!("sp-shield: error 未知子命令: {other}");
            print_usage();
            exit(2);
        }
    }

    // 子命令级 --help 不需要加载 DLL。
    if argv.iter().any(|a| a == "--help" || a == "-h") {
        commands::print_help(cmd);
        return;
    }

    if let Err(e) = wfp::init(dll.as_deref()) {
        eprintln!("sp-shield: error 加载 wfp.dll 失败: {e}");
        eprintln!("sp-shield: 提示 可用 --dll <path> 或环境变量 SP_WFP_DLL 指定 DLL");
        exit(3);
    }
    util::install_ctrl_handler();
    print_banner();

    match commands::run(cmd, argv) {
        Ok(()) => {}
        Err(e) => {
            eprintln!("sp-shield: error {e}");
            exit(2);
        }
    }
}

/// 全局提取 `--dll <path>` / `--dll=<path>`（子命令前后都允许）。
fn extract_global_dll(raw: &[String]) -> Result<(Option<String>, Vec<String>), String> {
    let mut dll: Option<String> = None;
    let mut out: Vec<String> = Vec::with_capacity(raw.len());
    let mut i = 0usize;
    while i < raw.len() {
        let tok = &raw[i];
        if tok == "--dll" {
            if i + 1 >= raw.len() {
                return Err("--dll 缺少取值".to_string());
            }
            i += 1;
            if dll.is_some() {
                return Err("--dll 重复出现".to_string());
            }
            dll = Some(raw[i].clone());
            i += 1;
            continue;
        }
        if let Some(v) = tok.strip_prefix("--dll=") {
            if v.is_empty() {
                return Err("--dll 取值为空".to_string());
            }
            if dll.is_some() {
                return Err("--dll 重复出现".to_string());
            }
            dll = Some(v.to_string());
            i += 1;
            continue;
        }
        out.push(tok.clone());
        i += 1;
    }
    Ok((dll, out))
}

fn print_version() {
    println!("sp-shield {VERSION}");
    println!("wfp lib {} ABI 0x{:08x}", wfp::version_string(), wfp::abi_version());
    println!("wfp dll {} (来源: {})", wfp::dll_path_display(), wfp::dll_source());
}

fn print_banner() {
    println!("sp-shield: version {VERSION}");
    println!(
        "sp-shield: WFP lib {} ABI 0x{:08x} (dll: {}, 来源: {})",
        wfp::version_string(),
        wfp::abi_version(),
        wfp::dll_path_display(),
        wfp::dll_source()
    );
}

fn print_usage() {
    println!(
        r#"sp-shield {VERSION} —— Stronghold Protocol SP-Shield（WFP 加密传输隧道）

拓扑:
  浏览器 --HTTPS--> 边缘 Node 网关 --127.0.0.1:local--> sp-shield client
        ==WFP 加密==> sp-shield serve --TCP--> 明文 HTTP 源站

用法:
  sp-shield <子命令> [选项]
  sp-shield --dll <wfp.dll> <子命令> [选项]

子命令:
  keygen   生成服务端 ServiceKey 与客户端 DerivArray
  serve    启动 WFP 服务端（按客户端请求的 target 建连并桥接）
  client   本地 TCP 监听 → 每条连接一条 WFP 流 → 固定 target
  qos      运行库自带双向 QoS 门禁基准（≥2Gbps、≤5% 丢包）
  probe    健康检查：握手、开流、QoS 快照

全局选项:
  --dll <path>    指定 wfp.dll 路径（优先级最高）
  -h, --help      显示帮助
  -V, --version   显示 sp-shield 与 WFP 版本

DLL 解析顺序:
  1) --dll <path>
  2) 环境变量 SP_WFP_DLL
  3) 可执行文件同目录 wfp.dll

示例:
  sp-shield keygen --dir .\keys --client-id 1
  sp-shield serve --listen 127.0.0.1:9443 --key .\keys\wfp-server.key
  sp-shield client --server 127.0.0.1:9443 --deriv .\keys\wfp-client.deriv \
                   --local 127.0.0.1:8081 --target 127.0.0.1:3000
  sp-shield qos --bytes 67108864 --streams 4
  sp-shield probe --server 127.0.0.1:9443 --deriv .\keys\wfp-client.deriv

子命令帮助: sp-shield <子命令> --help
"#
    );
}
