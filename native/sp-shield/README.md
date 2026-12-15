# SP-Shield —— Stronghold Protocol 的 WFP 加密传输层

Stronghold Protocol 提供两套**协议完全互通**的 WFP（Weave Flow Protocol）v0.7.0 传输实现：

1. **内置纯 Node.js 实现**（`server/secure/wfp.js` + `scripts/wfp-tunnel.mjs`）：**零编译、零原生依赖、跨平台（Windows / macOS / Linux / Docker）、克隆即跑**。`SP_EDGE_TUNNEL=wfp` 和启动选项 `3) only WFP+SPC` 在未构建原生边车时会自动启用该实现。
2. **原生 Rust + C++ 边车**（本目录 `native/sp-shield`）：动态加载由内嵌 `vendor/wfp-minimal` 编译出的共享库（Windows `wfp.dll` / Linux `libwfp.so` / macOS `libwfp.dylib`），全部源码均已内嵌至仓库，支持完全脱机构建。

核心子命令与能力：

- **client 模式**：在 `127.0.0.1:<本地端口>` 监听，每个本地 TCP 连接开一条 WFP 流到固定 target，做双向管道；
- **serve 模式**：启动 WFP 服务端，按客户端请求的 target 主动建连并桥接；
- 另外提供 `keygen`（密钥/DerivArray）、`probe`（健康检查），原生边车另提供 `qos`（库自带门限基准）。

WFP 的 C ABI 来自仓库内嵌的 `vendor/wfp-minimal`（MIT）：

- 头文件：`vendor/wfp-minimal/include/wfp/wfp_c.h`
- 协议版本：`wfp 0.7.0`，`ABI 0x00010000`

---

## 1. 拓扑

```
[浏览器]
   │  HTTPS / WSS（由边缘网关终结 TLS）
   ▼
[边缘 Node 网关]  ── 127.0.0.1:<local> ──▶  [WFP client（Node 内置或 sp-shield）]
                                                  │
                                                  │  WFP 加密（AES-256-GCM + DerivArray 认证）
                                                  ▼
                                            [WFP serve（Node 内置或 sp-shield）]
                                                  │  TCP（明文，仅走内网/回环）
                                                  ▼
                                         [源站 Node:3000]
```

- 浏览器只看到边缘网关的 HTTPS；网关把请求转发到 **本机 client 监听端口**。
- client 与 serve 之间是 WFP 加密隧道（公网只暴露 serve 的监听端口）。
- serve 到源站是普通 TCP，应保证这一段在内网/回环，或源站自己再套 TLS。
- 一条本地连接对应一条 WFP 流；连接关闭 → 流关闭，互不干扰。

---

## 2. 文件清单

| 路径 | 说明 |
| --- | --- |
| `../../server/secure/wfp.js` | 纯 Node.js WFP v0.7.0 协议实现（脱机零编译，与原生 ABI 0x00010000 互通） |
| `../../scripts/wfp-tunnel.mjs` | 纯 Node.js WFP 命令行入口（`keygen` / `serve` / `client` / `probe`） |
| `Cargo.toml` | cargo bin 工程，edition 2021，`[dependencies]` 为空 |
| `vendor/wfp-minimal/` | 内嵌的 WFP C++ 核心源码与 `wfp_c.h` |
| `src/main.rs` | 原生边车入口、全局 `--dll`/`--version`/`--help`、共享库初始化、横幅 |
| `src/wfp.rs` | 跨平台动态加载（Windows `LoadLibraryW` / Unix `dlopen`）、C ABI 结构体与路径解析 |
| `src/args.rs` | 手写参数解析（`--flag value` 与 `--flag=value`） |
| `src/util.rs` | 日志、信号处理、权限收紧（Windows `icacls` / Unix `chmod 0600`）、`host:port` 校验 |
| `src/commands.rs` | `keygen` / `serve` / `client` / `qos` / `probe` 实现 |
| `build.mjs` | 脱机构建脚本：`cargo build --release --offline` + 编译 `vendor/wfp-minimal` 并复制到 `bin/`；`--check` 只校验 |
| `e2e.mjs` | 端到端测试：支持原生边车，也支持 `--node`（或未编译时自动回退）测试纯 Node.js 链路 |
| `bin/` | 构建产物目录（由 `build.mjs` 生成，可随时重建） |

---

## 3. 构建原生边车（可选，脱机自包含）

若只需脱机运行游戏与 WFP 隧道，**无需执行本节构建**（内置纯 Node.js 实现已自动接管）。需要原生 C++ 硬件加速吞吐或 `qos` 基准时再构建：

环境要求：Rust 工具链 + CMake 或 C++20 编译器（Windows MSVC / Linux `g++` / macOS `clang++`）+ Node 22+。

```bash
cd native/sp-shield
node build.mjs
```

`build.mjs` 会完全脱机完成以下步骤：

1. 执行 `cargo build --release --offline`（无任何第三方 crate）；
2. 从内嵌 `vendor/wfp-minimal` 编译共享库（`wfp.dll` / `libwfp.so` / `libwfp.dylib`）；
3. 将可执行文件与共享库复制到 `bin/` 并核对 SHA-256；
4. 运行 `sp-shield --version` 验证 `ABI 0x00010000`。

只校验已有产物、不重新构建：

```bash
node native/sp-shield/build.mjs --check
```

### 共享库路径解析顺序

原生 `sp-shield` 运行时按以下优先级查找 `wfp.dll` / `libwfp.so` / `libwfp.dylib`（见 `src/wfp.rs::resolve_dll_path`）：

1. `--dll <path>` 参数（全局选项，子命令前后都可以）；
2. 环境变量 `SP_WFP_DLL`；
3. 可执行文件同目录（`bin/`）。

前两项为显式指定，路径不存在会直接报错退出（exit 3）。

---

## 4. 快速开始

### 方式 A：纯 Node.js（零编译，任意系统）

```bash
# 1) 生成密钥（默认客户端 id=1）
node scripts/wfp-tunnel.mjs keygen --dir ./keys --client-id 1

# 2) 起 WFP 服务端
node scripts/wfp-tunnel.mjs serve --listen 127.0.0.1:9443 --key ./keys/wfp-server.key

# 3) 另开窗口：起 client，本地 127.0.0.1:8081 → 源站 127.0.0.1:3000
node scripts/wfp-tunnel.mjs client --server 127.0.0.1:9443 --deriv ./keys/wfp-client.deriv \
    --local 127.0.0.1:8081 --target 127.0.0.1:3000

# 4) 健康检查
node scripts/wfp-tunnel.mjs probe --server 127.0.0.1:9443 --deriv ./keys/wfp-client.deriv
```

### 方式 B：原生边车（需先 `node native/sp-shield/build.mjs`）

```bash
cd native/sp-shield

# 1) 生成密钥
./bin/sp-shield keygen --dir ./keys --client-id 1

# 2) 起 WFP 服务端
./bin/sp-shield serve --listen 127.0.0.1:9443 --key ./keys/wfp-server.key

# 3) 另开窗口：起 client
./bin/sp-shield client --server 127.0.0.1:9443 --deriv ./keys/wfp-client.deriv \
    --local 127.0.0.1:8081 --target 127.0.0.1:3000

# 4) 健康检查 / QoS
./bin/sp-shield probe --server 127.0.0.1:9443 --deriv ./keys/wfp-client.deriv
./bin/sp-shield qos --bytes 67108864 --streams 4
```

脚本可识别的就绪行（stdout，逐行、无前缀缩进）：

```
sp-shield: serve ready 127.0.0.1:9443
sp-shield: client ready 127.0.0.1:8081
```

---

## 5. 子命令

所有子命令都支持 `--help`（中文说明）。参数既可用 `--flag value`，也可用 `--flag=value`。

退出码：`0` 成功；`2` 参数/运行错误；`3` 共享库加载或导出失败。

### 5.1 `keygen` —— 生成密钥

```bash
sp-shield keygen --dir <目录> [--client-id N]
```

- `<目录>/wfp-server.key`：服务端 ServiceKey（32 字节，JSON 十六进制），**必须保密**；
- `<目录>/wfp-client.deriv`：客户端 DerivArray（`client_id` + 4 条 64-bit lane，JSON），可下发给网关。

### 5.2 `serve` —— WFP 服务端

```bash
sp-shield serve --listen <ip:port> --key <wfp-server.key> [选项]
```

常用选项：`--padding off|bulk|balanced|interactive`（默认 `balanced`）、`--probe silent|decoy`、`--decoy <addr>`、`--exit <host:port>`（仅在 H2 通告建议出口，不做强制拦截）、`--circuit-only`。

### 5.3 `client` —— 本地监听 + 每条连接一条 WFP 流

```bash
sp-shield client --server <host:port> --deriv <wfp-client.deriv> \
                 --local <ip:port> --target <host:port> [选项]
```

常用选项：`--padding <mode>`、`--timeout-ms N`（默认 `10000`）、`--max-conns N`（默认 `256`）、`--title <str>`、`--metrics-interval-ms N`（默认 `5000`，`0` 关闭）。会话失效后按指数退避自动重连。

### 5.4 `qos` —— 原生库自带双向门限基准

```bash
sp-shield qos [--bytes N] [--streams N] [--padding <mode>]
```

门禁：上下行均 ≥ **2 Gbps** 且丢包 ≤ **5%**。

### 5.5 `probe` —— 健康检查

```bash
sp-shield probe --server <host:port> --deriv <wfp-client.deriv> [--target <host:port>] [--padding <mode>] [--timeout-ms N]
```

---

## 6. 密钥文件与权限

- 服务端密钥：`{"service_key": "<64 hex chars>"}`（32 字节）；
- 客户端凭证：`{"client_id": N, "deriv_array": ["<16 hex>", ...]}`（4 条 lane）。
- Windows 下原生边车会调用 `icacls` 尽力收紧 ACL；Unix 与纯 Node.js 模式设置文件权限 `0600`。
- `wfp-server.key` 只留在 serve 主机，不要进版本库或分发包；建议路径仅使用纯 ASCII 字符。

---

## 7. 端到端测试（e2e.mjs）

```bash
node native/sp-shield/e2e.mjs            # 自动使用原生边车，未构建时自动回退至内置 Node WFP
node native/sp-shield/e2e.mjs --node     # 强制测试内置纯 Node.js WFP 链路
node native/sp-shield/e2e.mjs --with-qos # 额外跑原生 qos 基准
node native/sp-shield/e2e.mjs --keep     # 保留临时目录便于排查
```

验证内容：

1. 随机端口 `node:http` 源站 → `keygen` → `serve` → `client`；
2. 单请求响应字节一致性、请求头回显；
3. 32 并发短连接吞吐与延迟 + keep-alive 稳态延迟；
4. `metrics` 与 `probe` 健康检查；
5. 停止 `serve` 并原地址重启后的自动断线重连。

---

## 8. 与 Stronghold 网关集成

`scripts/shield-edge.mjs` 已原生集成两种模式（通过 `SP_WFP_IMPL=auto|native|node` 控制，默认 `auto`）：

- 未编译原生边车时，自动调用 `server/secure/wfp.js` 在进程内完成 WFP 隧道连接；
- 已编译原生边车且 `SP_WFP_IMPL` 为 `auto` 或 `native` 时，拉起 `bin/sp-shield` 子进程。

---

## 9. 日志与已知限制

stdout 就绪/指标行：

```
sp-shield: serve ready <addr>
sp-shield: serve sessions <N>
sp-shield: client listening <addr>
sp-shield: client ready <addr>
sp-shield: client session established handshake_ms=<n> attempt=<n>
sp-shield: client session lost; reconnecting
sp-shield: metrics tx_bytes=... rx_bytes=... tx_cells=... rx_cells=... dropped_cells=... pad_bytes=... streams=... rekey_count=... rtt_us=...
sp-shield: client stopped accepted=<n> peak_conns=<n>
```

已知限制：

1. `--exit` 不做强制出口白名单；需要限制出站目标时请配置防火墙或容器/内网隔离（例如 Windows 下对目标可执行文件设置 `New-NetFirewallRule` 出站策略）。
2. 只支持 TCP 字节流；无 UDP/QUIC。
3. WFP 使用预共享密钥 / DerivArray 认证，公网部署仍建议在边缘网关启用外层 HTTPS/WSS（默认已开启）。
