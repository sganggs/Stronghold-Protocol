# SP-Shield —— Stronghold Protocol 的 WFP 加密传输层

`sp-shield` 是一个零第三方依赖的 Rust 命令行程序，把「明文 HTTP 源站」和「WFP（Weave Flow Protocol）加密隧道」接在一起：

- **client 模式**：在 `127.0.0.1:<本地端口>` 监听，每个本地 TCP 连接开一条 WFP 流到固定 target，做双向管道；
- **serve 模式**：启动 WFP 服务端，按客户端请求的 target 主动建连并桥接；
- 另外提供 `keygen`（密钥/DerivArray）、`qos`（库自带门限基准）、`probe`（健康检查）。

WFP 的 C ABI 来自依赖工程 `D:\DSh workspace\wfp-minimal`：

- 头文件：`dist/dynamic/include/wfp/wfp_c.h`（函数名/结构体以此为准）
- 运行库：`dist/dynamic/lib/windows-x64/wfp.dll`（547,328 bytes，sha256 `104ded7684d8e7c74fb986b4b557f72b2fb7bfa1e90d8765337aa67e0e9a2d23`）
- 实测版本：`wfp lib 0.7.0`，`ABI 0x00010000`

> 本目录所有结论都来自**单机 loopback** 实测（见第 7 节）。公网部署前请阅读第 10 节「已知限制」。

---

## 1. 拓扑

```
[浏览器]
   │  HTTPS / WSS（由边缘网关终结 TLS）
   ▼
[边缘 Node 网关]  ── 127.0.0.1:8081 ──▶  [sp-shield client]
                                              │
                                              │  WFP 加密（AES-256-GCM + DerivArray 认证）
                                              ▼
                                        [sp-shield serve]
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
| `Cargo.toml` | cargo bin 工程，edition 2021，`[dependencies]` 为空 |
| `src/main.rs` | 入口、全局 `--dll`/`--version`/`--help`、DLL 初始化、横幅 |
| `src/wfp.rs` | `LoadLibraryW`/`GetProcAddress` 运行时加载、全部 C ABI 结构体与函数指针、路径解析 |
| `src/args.rs` | 手写参数解析（`--flag value` 与 `--flag=value`） |
| `src/util.rs` | 日志、Ctrl+C、`icacls` 收紧 ACL、`host:port` 校验 |
| `src/commands.rs` | `keygen` / `serve` / `client` / `qos` / `probe` 实现 |
| `build.mjs` | `cargo build --release` + 复制 exe/dll 到 `bin/` + 打印版本/SHA-256；`--check` 只校验 |
| `e2e.mjs` | 真实端到端测试：源站 + keygen + serve + client + 32 并发 + 指标 + 断线重连 |
| `bin/` | 构建产物：`sp-shield.exe`、`wfp.dll`（由 `build.mjs` 生成，可随时重建） |

---

## 3. 构建

环境：Windows x64 + MSVC + Rust 1.100.1，Node 22（脚本用）。

```bat
cd "D:\DSh workspace\Stronghold-Protocol\native\sp-shield"
node build.mjs
```

等价的纯 cargo 构建：

```bat
cargo build --release
```

`build.mjs` 会：

1. 调 `cargo build --release`（不引入任何 crate）；
2. 把 `target\release\sp-shield.exe` 复制到 `bin\sp-shield.exe`；
3. 把 `wfp.dll` 复制到 `bin\wfp.dll`；
4. 打印三个文件的路径、大小、SHA-256，以及 `sp-shield --version`（含 WFP 版本与 ABI）。

实测输出（一次真实构建，哈希随构建变化）：

```
sp-shield.exe (bin)
  path   D:\DSh workspace\Stronghold-Protocol\native\sp-shield\bin\sp-shield.exe
  size   453.0 KiB (463872 bytes)
  sha256 4f49b13f7d7dc87a2ccec6c18ce756e08f8043f0688a3e8c68499c22f183a158
wfp.dll (bin)
  size   534.5 KiB (547328 bytes)
  sha256 104ded7684d8e7c74fb986b4b557f72b2fb7bfa1e90d8765337aa67e0e9a2d23
wfp.dll 来源: 内置默认路径 -> D:\DSh workspace\wfp-minimal\dist\dynamic\lib\windows-x64\wfp.dll
--- 版本 ---
sp-shield 0.1.0
wfp lib 0.7.0 ABI 0x00010000
wfp dll D:\DSh workspace\Stronghold-Protocol\native\sp-shield\bin\wfp.dll (来源: 可执行文件同目录)
```

只校验产物、不重新构建：

```bat
node build.mjs --check
```

它核对：`bin\sp-shield.exe` 与 `target\release\sp-shield.exe` 哈希一致、`bin\wfp.dll` 与源 DLL 哈希一致、`--version` 能加载 DLL 且 ABI 为 `0x00010000`。

### DLL 路径解析顺序

运行时按以下优先级查找 `wfp.dll`（实现见 `src/wfp.rs::resolve_dll_path`）：

1. `--dll <path>` 参数（全局选项，子命令前后都可以）；
2. 环境变量 `SP_WFP_DLL`；
3. 可执行文件同目录的 `wfp.dll`（`bin\wfp.dll`）。构建脚本默认从本项目同级的 `wfp-minimal\dist\dynamic\lib\windows-x64` 复制它。

前两项是**显式指定**：路径不存在会直接报错退出（exit 3），不会静默回退到别的 DLL。启动时始终打印实际加载的路径、来源、WFP 版本与 ABI 版本。

### 为什么动态加载而不是链接 `wfp.lib`

- 避免 MSVC 运行库（`/MD` vs `/MT`、调试/发布）不匹配导致的链接或加载失败；
- `wfp.dll` 可以单独升级/替换，不需要重新编译 `sp-shield`；
- 代价是运行期缺少导出符号时才会失败——`Api::load` 会逐个 `GetProcAddress` 并报出缺失的函数名。

---

## 4. 快速开始（本机）

```bat
cd "D:\DSh workspace\Stronghold-Protocol\native\sp-shield"

:: 1) 生成密钥（默认客户端 id=1）
bin\sp-shield.exe keygen --dir .\keys --client-id 1

:: 2) 起 WFP 服务端（端口 0 = 系统分配，就绪行打印实际地址）
bin\sp-shield.exe serve --listen 127.0.0.1:9443 --key .\keys\wfp-server.key

:: 3) 另开窗口：起 client，本地 127.0.0.1:8081 → 源站 127.0.0.1:3000
bin\sp-shield.exe client --server 127.0.0.1:9443 --deriv .\keys\wfp-client.deriv ^
    --local 127.0.0.1:8081 --target 127.0.0.1:3000

:: 4) 访问本地端口，等价于访问源站
curl http://127.0.0.1:8081/

:: 5) 健康检查 / QoS
bin\sp-shield.exe probe --server 127.0.0.1:9443 --deriv .\keys\wfp-client.deriv
bin\sp-shield.exe qos --bytes 67108864 --streams 4
```

脚本可识别的就绪行（stdout，逐行、无前缀缩进）：

```
sp-shield: serve ready 127.0.0.1:9443
sp-shield: client ready 127.0.0.1:8081
```

`client ready` 在**首次 WFP 会话建立成功后**才打印，所以看到它就可以安全地发请求。

---

## 5. 子命令

所有子命令都支持 `--help`（中文说明）。参数既可用 `--flag value`，也可用 `--flag=value`；未知参数会报错退出。

退出码：`0` 成功；`2` 参数/运行错误；`3` `wfp.dll` 加载或导出失败。`qos` 即使门禁 FAIL 也返回 0（报告里给出 `gate=FAIL`）。

### 5.1 `keygen` —— 生成密钥

```bat
sp-shield keygen --dir <目录> [--client-id N]
```

| 参数 | 说明 |
| --- | --- |
| `--dir <目录>` | 输出目录，不存在会自动创建 |
| `--client-id N` | 为哪个客户端签发 DerivArray，默认 `1` |

生成两个文件（由 WFP 库自带 `wfp_save_server_key_file` / `wfp_save_client_deriv_file` 写入）：

- `<目录>/wfp-server.key`：服务端 ServiceKey（32 字节，JSON 十六进制），**必须保密**；
- `<目录>/wfp-client.deriv`：客户端 DerivArray（`client_id` + 4 条 64-bit lane，JSON），可下发给网关。

生成后用 `wfp_verify_deriv_array` 自检，再尽力用 `icacls` 收紧 ACL（见第 6 节）。输出示例：

```
sp-shield: keygen done client_id=1
sp-shield: server key   D:\...\keys\wfp-server.key
sp-shield: client deriv D:\...\keys\wfp-client.deriv
sp-shield: acl tightened D:\...\keys\wfp-server.key (仅当前用户 / SYSTEM / Administrators)
sp-shield: keygen result client_id=1 server_key=... client_deriv=...
```

### 5.2 `serve` —— WFP 服务端

```bat
sp-shield serve --listen <ip:port> --key <wfp-server.key> [选项]
```

| 参数 | 说明 |
| --- | --- |
| `--listen <ip:port>` | 监听地址；端口 `0` 由系统分配，就绪行打印实际地址 |
| `--key <path>` | 服务端密钥文件 |
| `--exit <host:port>` | 建议的默认出口目标（仅通告，见下方限制） |
| `--padding <mode>` | `off` / `bulk` / `balanced` / `interactive`，默认 `balanced` |
| `--probe <mode>` | `silent` / `decoy`，默认 `silent` |
| `--decoy <addr>` | decoy 模式下的诱饵地址（非 decoy 模式会被忽略并告警） |
| `--circuit-only` | 只接受带 circuit 代理标志的流 |

行为：

- 启动后打印 `sp-shield: serve ready <实际地址>`，随后阻塞；
- 每 100 ms 轮询活跃会话数，变化时打印 `sp-shield: serve sessions N`；
- `Ctrl+C` 优雅停止：先 `wfp_server_stop`，再打印 `sp-shield: serve stopped`；
- 第二次 `Ctrl+C` 交还系统默认处理，保证进程一定能退出。

#### `--exit` 的真实语义（重要）

阅读 `wfp_c.h` 与 `src/core/transport.cpp` 后确认：`exit_addr` 只是让服务端在握手响应（H2）里**通告**一个 `addr_block`；服务端处理新流的 `on_open` 是固定实现——

```cpp
// wfp-minimal/src/core/transport.cpp
OpenStreamFn on_open = [circuit_only, block_priv](stream, target, proxy) {
    if (circuit_only && !proxy) return false;
    if (!parse_host_port(target, th, tp)) return false;
    auto target_chan = tcp_connect_channel_checked(th, tp, 5000, block_priv);
    ...
};
```

**它直接连客户端请求的任意 target，C ABI 没有 target 回调、白名单或策略钩子**，`wfp_client_connect` 也不会读取响应里的 `addr_block`。所以本程序：

- 把 `--exit` 原样传给 `wfp_server_start`（保留库的语义：通告建议出口）；
- 启动时在 stderr 明确告警「仅建议默认目标，无法拒绝其它 target」；
- **不假装**已经强制限制。

如果需要真正的出口限制，可执行的做法：

1. 用 Windows 防火墙把 `sp-shield.exe` 的出站限制到指定远端 IP/端口（示例见 §10）；
2. 把 serve 部署在单独的内网/容器里，只放通到源站的那一条路由；
3. 不用 `wfp_server_start` 的默认桥接，改用 `wfp_socks5_*` 或自行实现 C++ 服务端，把 policy 写进 `on_open`。

### 5.3 `client` —— 本地监听 + 每条连接一条 WFP 流

```bat
sp-shield client --server <host:port> --deriv <wfp-client.deriv> \
                 --local <ip:port> --target <host:port> [选项]
```

| 参数 | 说明 |
| --- | --- |
| `--server <host:port>` | WFP 服务端地址 |
| `--deriv <path>` | 客户端 DerivArray 文件 |
| `--local <ip:port>` | 本地监听地址；端口 `0` 随机，就绪行打印实际地址 |
| `--target <host:port>` | 固定目标（明文 HTTP 源站） |
| `--padding <mode>` | 同上，默认 `balanced` |
| `--timeout-ms N` | 握手超时，默认 `10000` |
| `--max-conns N` | 最大并发本地连接，默认 `256`；超限直接关闭并告警 |
| `--title <str>` | 握手标题，默认 `sp-shield/0.1` |
| `--metrics-interval-ms N` | 指标打印间隔，默认 `5000`，`0` 关闭 |

每个连接的处理：

1. 从会话管理器取当前 WFP 会话（重连期间最多等 10 s）；
2. `wfp_stream_open(sess, target, 0)`；失败则判定会话失效并触发重连；
3. 两个线程做双向拷贝：本地→流（读到 EOF 时 `wfp_stream_shutdown_write`）、流→本地（结束时 `shutdown(SHUT_BOTH)` 唤醒另一侧）；
4. 关闭流、回收线程、释放会话引用。

重连策略：会话失效后按 **1 s → 2 s → 4 s … → 30 s** 指数退避；本地监听不断，重连成功后新连接使用新会话。日志：

```
sp-shield: client listening 127.0.0.1:8081
sp-shield: client ready 127.0.0.1:8081
sp-shield: client session established handshake_ms=1 attempt=1
sp-shield: client session lost; reconnecting
sp-shield: metrics tx_bytes=... rx_bytes=... tx_cells=... rx_cells=... rekey_count=... streams=... rtt_us=...
```

`Ctrl+C`：停止 accept、清空会话、最多等 300 ms 让在途连接收尾，打印 `client stopped accepted=N peak_conns=M`。

### 5.4 `qos` —— 库自带双向门限基准

```bat
sp-shield qos [--bytes N] [--streams N] [--padding <mode>]
```

默认每个方向 64 MiB、4 条并行流。门禁：上下行均 ≥ **2 Gbps** 且丢包 ≤ **5%**。

本机实测（一次真实运行）：

```
sp-shield: qos benchmark start bytes_per_dir=67108864 streams=4 padding=balanced
sp-shield: qos uplink   9.697 Gbps (threshold >=2.000, ok=1)
sp-shield: qos downlink 9.697 Gbps (threshold >=2.000, ok=1)
sp-shield: qos loss     0.000 % (threshold <=5.000, ok=1)
sp-shield: qos gate=PASS elapsed_sec=0.055 wall_ms=64
sp-shield: qos traffic tx_bytes=67108864 rx_bytes=67108864 tx_cells=4420 rx_cells=4428 dropped_cells=0
sp-shield: qos crypto deriv_verified=4420 server_crypto_ops=8848
sp-shield: qos result gate=PASS uplink_gbps=9.697 downlink_gbps=9.697 loss_pct=0.000
```

> 该基准在库内部自建回声服务端 + 多条会话，**不经过** `serve`/`client`，测的是 WFP 协议栈本身；9.4–9.8 Gbps 是 loopback 内存拷贝量级，不代表公网能力。

### 5.5 `probe` —— 健康检查

```bat
sp-shield probe --server <host:port> --deriv <wfp-client.deriv> [--target <host:port>] [--padding <mode>] [--timeout-ms N]
```

默认打开一个到 `127.0.0.1:1` 的流（预期被拒绝/连不上），用于验证「握手 + 开流 + 会话仍活着」，并打印握手耗时、开流耗时、`tx/rx cells`、`rekey_count`、`rtt_us`：

```
sp-shield: probe handshake ok handshake_ms=1 server=127.0.0.1:9443 client_id=1
sp-shield: probe stream target=127.0.0.1:1 open_ms=0 result=rejected: ...
sp-shield: probe metrics tx_bytes=0 rx_bytes=0 tx_cells=1 rx_cells=1 rekey_count=0 rtt_us=0 ...
sp-shield: probe ok total_ms=12
```

`--target` 可指向真实源站，用于确认出口链路可达（结果为 `opened`）。

---

## 6. 密钥文件与权限

- 服务端密钥：`{"service_key": "<64 hex chars>"}`（32 字节）；
- 客户端凭证：`{"client_id": N, "deriv_array": ["<16 hex>", ...]}`（4 条 lane）。

写文件用 WFP 库的 `CreateFileA(..., 0 sharing, ...)`，创建后本程序调用 `icacls`：

```
icacls <file> /inheritance:r
icacls <file> /grant:r <当前用户>:F SYSTEM:F *S-1-5-32-544:F /Q
```

即去掉继承 ACE，只保留当前用户 / SYSTEM / Administrators 完全控制。**这是尽力而为**：非 NTFS、权限不足或被安全软件拦截时会在 stderr 告警，但密钥仍然生成（不会因此失败）。

实践建议：

- `wfp-server.key` 只留在 serve 主机，不要进版本库、不要随镜像分发；
- `wfp-client.deriv` 每个网关实例一个 `client_id`，泄露时重新 `keygen` 并替换 serve 的 key（旧 deriv 立即失效）；
- 目录本身也建议收紧（本程序只处理两个文件）；
- 路径含非 ASCII 字符时 WFP 的 ANSI 文件 API 可能失败，本程序会提前告警——请用纯 ASCII 路径。

---

## 7. 端到端测试（e2e.mjs）

```bat
node e2e.mjs            :: 完整链路
node e2e.mjs --with-qos :: 额外跑 qos
node e2e.mjs --keep     :: 保留临时目录便于排查
```

它会：

1. 用 `node:http` 在随机端口起源站（返回固定文本 + 回显请求头）；
2. `keygen` 到临时目录；
3. `serve --listen 127.0.0.1:0`，从 `serve ready` 行解析真实端口；
4. `client --local 127.0.0.1:0`，从 `client ready` 行解析真实本地端口；
5. 单请求经隧道，断言 200、响应与直连**字节一致**、请求头回显正确；
6. 32 并发请求，断言全部 200；统计吞吐、avg/p50/p95/max；
7. 直连基线（同源站、同并发）作对照；
8. keep-alive 单连接 20 个请求，测稳态转发延迟；
9. 从 client 日志解析 `tx_cells / rx_cells / rekey_count / tx_bytes / rx_bytes / pad_bytes`；
10. 跑一次 `probe`（新会话 + 真实 target）；
11. 停掉 serve 再原地址重启，验证 client **自动重连**并恢复 200；
12. 断言 serve/client 的 stderr 无 `error`/`panic`；
13. 失败返回非 0 并打印原因；子进程、源站、临时目录全部清理。

### 一次真实运行（完整输出）

> 以下为一次真实运行；并发/延迟数字随机器负载约有 ±10% 波动（另几次实测：1315–1387 req/s，avg 18.3–18.9 ms，p95 21.4–22.6 ms，keep-alive avg 0.75–0.94 ms）。

```
[1] HTTP 源站就绪 127.0.0.1:59715（固定文本 + 回显请求头）
[PASS] keygen 生成 wfp-server.key — 88 bytes
[PASS] keygen 生成 wfp-client.deriv — 140 bytes
[PASS] 客户端 deriv 文件可解析
[2] serve 就绪 127.0.0.1:59716（padding=balanced）
[3] client 就绪 127.0.0.1:59717 → target 127.0.0.1:59715
[PASS] 隧道 HTTP 状态 200 — status=200
[PASS] 隧道与直连响应字节一致 — 166 bytes
[PASS] 源站固定文本正确 — stronghold-sp-shield-e2e-ok
[PASS] 请求头回显正确 — x-sp-test=tunnel-echo
[PASS] 响应头 x-origin 正确
[4] 单请求经隧道成功：status=200 bytes=166 耗时=9.2ms
[5] 并发 32 个请求 ...
[PASS] 32 并发全部 200 且内容正确 — ok=32/32
[6] 并发结果 wall=24.3ms avg=18.9ms p50=18.6ms p95=22.6ms max=22.7ms 吞吐=1315.0 req/s 0.21 MB/s bytes=5100
[6b] 直连基线 wall=12.3ms avg=11.2ms p95=11.4ms （隧道/直连延迟比 1.69x）
[PASS] keep-alive 20 个请求全部 200
[6c] keep-alive 单连接 20 请求：avg=0.75ms p50=0.55ms p95=1.10ms（稳态转发延迟）
[PASS] 指标 tx_cells > 0 — tx_cells=121
[PASS] 指标 rx_cells > 0 — rx_cells=121
[PASS] 指标 tx_bytes > 0 — tx_bytes=4465
[7] WFP 指标 tx_cells=121 rx_cells=121 rekey_count=0 tx_bytes=4465 rx_bytes=18169 pad_bytes=5576 dropped_cells=0
[8] sp-shield: probe handshake ok handshake_ms=1 server=127.0.0.1:59716 client_id=1
    sp-shield: probe metrics tx_bytes=0 rx_bytes=0 tx_cells=1 rx_cells=1 rekey_count=0 rtt_us=0 deriv_ok=0 deriv_fail=0
[PASS] probe 握手成功
[PASS] probe 开流成功（target 可达）
[9] 停止 serve 并原地址重启，验证 client 自动重连 ...
[PASS] client 断线后自动重连并恢复转发 — 尝试 2 次, 恢复耗时 504ms
[PASS] client 记录了会话丢失并重连 — ... client session lost; reconnecting ...
[9b] 重连成功：恢复耗时 504ms，serve 重启后继续转发 HTTP 200
[PASS] serve stderr 无 error/panic — stderr 无输出
[PASS] client stderr 无 error/panic — stderr 无输出

=== E2E PASS ===
并发 32: 1315.0 req/s, avg 18.9 ms, p95 22.6 ms, 0.21 MB/s
直连基线: avg 11.2 ms, p95 11.4 ms
WFP: tx_cells=121 rx_cells=121 rekey_count=0
断线重连: 504 ms 恢复
probe: probe handshake ok handshake_ms=1 server=127.0.0.1:59716 client_id=1
总耗时 2.29 s
```

数字解读：

| 指标 | 数值 | 说明 |
| --- | --- | --- |
| keep-alive 稳态延迟 | **avg 0.75 ms / p95 1.10 ms** | 业务真正关心的转发延迟（复用一条浏览器连接） |
| 32 并发吞吐 | **1315 req/s**（24.3 ms 跑完 32 个） | 每个请求都新建本地连接 → 新建一条 WFP 流 |
| 32 并发 avg / p95 | 18.9 ms / 22.6 ms | 主要成本是「建连 + 开流」的握手 RTT，不是转发 |
| 直连基线 avg | 11.2 ms | 同一台机器、同并发的纯 Node 建连成本 |
| 断线重连 | 504 ms | 从 serve 重启到下一个请求成功 |
| tx/rx cells | 121 / 121 | 含握手、控制帧、padding（`pad_bytes=5576`） |

> 32 并发里每个 HTTP 请求都是短连接，所以 avg≈建连延迟；浏览器/网关复用连接时延迟回落到亚毫秒级。

---

## 8. 与 Stronghold 网关集成

`client` 只是在本地开一个普通 TCP 端口，任何 HTTP 反向代理都能接：

```js
// 边缘网关：浏览器请求 → 本机 sp-shield client（127.0.0.1:8081）
import http from 'node:http';

const proxy = http.createServer((req, res) => {
  const upstream = http.request(
    { host: '127.0.0.1', port: 8081, path: req.url, method: req.method, headers: req.headers },
    (ur) => {
      res.writeHead(ur.statusCode ?? 502, ur.headers);
      ur.pipe(res);
    }
  );
  upstream.on('error', () => {
    res.writeHead(502, { 'content-type': 'text/plain' });
    res.end('shield upstream error');
  });
  req.pipe(upstream);
});

proxy.listen(8443); // 外层再套 HTTPS/WSS
```

要点：

- 网关只连 `127.0.0.1`，不要对外暴露 client 的监听端口；
- 浏览器侧的 HTTPS/WSS 由网关终结，WFP 只负责网关→源站这一段；
- 源站看到的 `Host`、`X-Forwarded-*` 由网关按需改写。

---

## 9. 日志与运维

stdout（正常信息，供脚本匹配）：

```
sp-shield: serve ready <addr>
sp-shield: serve sessions <N>
sp-shield: client listening <addr>
sp-shield: client ready <addr>
sp-shield: client session established handshake_ms=<n> attempt=<n>
sp-shield: client session lost; reconnecting
sp-shield: metrics tx_bytes=... rx_bytes=... tx_cells=... rx_cells=... dropped_cells=... pad_bytes=... streams=... rekey_count=... rtt_us=... deriv_ok=... deriv_fail=...
sp-shield: client stopped accepted=<n> peak_conns=<n>
```

stderr（异常/告警，均为单行 `sp-shield: warn ...` 或 `sp-shield: error ...`）：

- `error` 表示致命失败（参数、DLL、密钥、启动失败）；
- `warn` 表示可恢复（重连尝试、并发超限、ACL 收紧失败、无可用会话）。

建议：

- 用 `probe`（或 `--target` 指向源站）做存活探针，失败重启 client；
- 采集 `metrics` 行做容量监控，重点看 `tx_cells`、`dropped_cells`、`rekey_count`、`rtt_us`；
- `--max-conns` 要 ≥ 网关的并发连接上限；超限会被直接关闭（日志有 warn）。

---

## 10. 已知限制

1. **`--exit` 不能强制限制 target**（详见 §5.2）。C ABI 的服务端桥接没有策略钩子；需要强制限制时用防火墙/网络隔离/自研服务端。可执行的防火墙示例（只允许 serve 进程连到源站 `10.0.0.5:3000`）：

   ```powershell
   New-NetFirewallRule -DisplayName "sp-shield egress" -Direction Outbound -Program "D:\...\bin\sp-shield.exe" -RemoteAddress 10.0.0.5 -RemotePort 3000 -Action Allow
   New-NetFirewallRule -DisplayName "sp-shield egress block" -Direction Outbound -Program "D:\...\bin\sp-shield.exe" -Action Block
   ```

2. **只支持 TCP**：`wfp_stream_*` 是字节流；没有 UDP/QUIC。HTTP/2 或 WebSocket 可以跑在 TCP 之上，但本工具不做协议解析。
3. **单 target**：一个 client 实例只转发到一个 `--target`；多个源站就起多个 client（不同本地端口），或等后续加路由表。
4. **公网必须加外层 TLS**：WFP 有加密与握手认证，但它的身份是**预共享密钥/DerivArray**，没有证书、没有 PKI、没有吊销列表；浏览器到网关的 HTTPS/WSS 仍必须由外层提供。不要把 serve 的裸端口直接暴露给不可信网络。
5. **单机结论**：第 7 节所有数字都是 loopback（本机内存路径），不代表公网带宽/延迟；公网表现取决于两端 RTT、丢包和 TCP 拥塞控制。
6. **线程模型**：每条本地连接 1 个处理线程 + 1 个上行线程 + 2×64 KiB 缓冲；`--max-conns 256` 最坏约 512 线程。高并发场景请调低上限或改造为异步模型。
7. **Windows only**：动态加载用 `LoadLibraryW/GetProcAddress`，Ctrl+C 用 `SetConsoleCtrlHandler`，ACL 用 `icacls`。Linux 需要换 `dlopen` 并重写信号处理（WFP 本身有 `linux-x64` 产物，但本目录的代码未适配）。
8. **ANSI 路径**：WFP 的 save/load 用 ANSI 文件 API，非 ASCII 路径可能失败（已提前告警）。
9. **重连是「按需」的**：没有流量时不会主动探测旧会话是否已死；下一个连接触发 `wfp_stream_open` 失败后才进入重连（实测恢复约 0.5 s，含一次失败请求）。
10. **没有鉴权/限流/审计**：client 端口对同机进程完全开放；生产环境需要外层网关做认证、限流与访问日志。
11. **WFP 版本绑定**：当前按 ABI `0x00010000`（库 0.7.0）实现；ABI 不匹配时启动会告警，函数签名变化需要同步修改 `src/wfp.rs`。
12. **未做安全审计**：本目录是传输子任务的可运行实现与验证，不构成安全认证结论。

---

## 11. 复现实验记录

```bat
:: 构建
node build.mjs
node build.mjs --check

:: 端到端
node e2e.mjs
node e2e.mjs --with-qos

:: QoS（单独）
bin\sp-shield.exe qos --bytes 67108864 --streams 4
```

本次实测（2026-12-13，Windows x64，Rust 1.100.1，Node 22.23.2，WFP 0.7.0 / ABI 0x00010000）：

- `cargo build --release`：成功，0 warning；
- `e2e.mjs`：**E2E PASS**，全部断言通过，总耗时 2.29 s；
- 32 并发：1315 req/s，avg 18.9 ms，p95 22.6 ms；
- keep-alive 稳态：avg 0.75 ms，p95 1.10 ms；
- 断线重连：504 ms 恢复；
- `qos`：uplink 9.697 Gbps / downlink 9.697 Gbps / loss 0.000% / **PASS**（多次运行在 9.4–9.9 Gbps 之间）。

---

## 12. 故障排查

| 现象 | 原因/处理 |
| --- | --- |
| `加载 wfp.dll 失败: --dll 指定的文件不存在` | 显式路径写错；去掉 `--dll` 用默认解析，或修正路径 |
| `wfp.dll 缺少导出函数: xxx` | DLL 版本过旧/非预期构建；用 `build.mjs --check` 核对 sha256 |
| `ABI 版本不匹配` 告警 | DLL 与 `wfp_c.h` 不是同一版本，按头文件重新构建 |
| `加载服务端密钥失败` | 路径错误，或 key 文件被 ACL 改成当前用户不可读 |
| `wfp_client_connect` 失败 | serve 未起、端口不通、deriv 与 server key 不配对（重新 keygen） |
| `wfp_stream_open(...) 失败` | 目标不可达、serve 侧被 `circuit_only` 拒绝、会话刚断（会自动重连） |
| `并发连接已达上限` | 调大 `--max-conns` 或降低网关并发 |
| `client` 一直没有 `ready` | serve 不可达；看 stderr 的 `WFP 连接失败（第 N 次）` 与退避时间 |
| `icacls ... 失败` | 非 NTFS/权限不足；手动 `icacls` 或忽略（不影响功能） |
| 端口被占用 | `--listen`/`--local` 改端口或写 0 让系统分配 |
