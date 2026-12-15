# SP-Shield —— 从 HTTP 转发到 HTTPS 转发的低延迟无感加密

> 适用版本：本分支 0.4.3
> 本项目已完全脱机自包含：`SpherePassCrypto`（Ristretto255 三段握手）和 `wfp-minimal` 均已内嵌至仓库，且 WFP 隧道内置纯 Node.js 实现（零编译即可在全平台脱机运行）。

---

## 0. 一句话

SP-Shield 把「浏览器 ──明文 HTTP/WS──▶ 反向代理 ──明文──▶ 游戏服务器」改造成：

```
浏览器 ──TLS 1.3 的 HTTPS/WSS──▶ 游戏服务器（原生终止）
              │
              └─ SP-Seal：握手后每一帧 AES-256-GCM 密文，端到端越过任何 TLS 终止点
```

需要跨机部署时，再叠一层 **WFP 加密隧道**，让源站继续跑明文 HTTP（`HOST=127.0.0.1`），公网只看到边缘网关的
HTTPS：

```
浏览器 ──HTTPS/WSS──▶ 边缘网关 ──WFP（AES-256-GCM，多路复用）──▶ 隧道服务端 ──HTTP──▶ 源站
```

三种能力互相独立，可以只开其中一层：

| 层 | 解决的问题 | 开关 | 依赖 |
| --- | --- | --- | --- |
| **A. 原生 HTTPS/WSS** | 不再需要反代/tunnel 才能有 https；浏览器地址栏、`wss://`、HSTS、CA 信任（默认开启） | `SP_TLS=on\|off\|auto` | 仅 Node 内置 `node:https` + 自带 X.509 生成器 |
| **B. SP-Seal 端到端封包** | TLS 在代理处被解开时，游戏 JSON 仍然只有浏览器和游戏服务器看得懂 | `SP_SEAL=1`（默认开） | SpherePassCrypto → WebAssembly（浏览器与服务端同一份） |
| **C. WFP 加密转发** | 源站不必暴露公网、不必自己处理 TLS；跨机那一段是 WFP 隧道 | `SP_EDGE_TUNNEL=wfp` | 内置纯 Node.js WFP（默认零编译），或可选 `native/sp-shield` 原生边车 |

---

## 1. 改造前是什么样

- 游戏服务器只有 `node:http`，`docs/DEPLOY.md §2.4` 明确写着「服务器本身只提供 http，证书由代理 / 隧道负责」；
- 想给朋友 https 地址，要么 cloudflared 临时隧道（地址每次变），要么自己配 Caddy / Nginx；
- 反向代理或隧道会**终止 TLS**，游戏流量在代理进程里是明文 JSON：重连 token、房间状态、对局私有数据都可见；
- 局域网里通常是 `http://192.168.x.x:3000`，浏览器把它当不安全上下文：Service Worker / Cache Storage /
  素材导入都不可用（`docs/DEPLOY.md §2.5`）。

## 2. 改造后的能力边界

### 2.1 原生 HTTPS/WSS（A 层）

- 服务器自己监听 TLS，`url`、启动横幅、`/healthz`、启动脚本全部按 `https://` 输出；
- 客户端**零改动**：`public/js/net.js` 的 `defaultWsUrl()` 早就按 `location.protocol` 推导 `wss://`；
- 证书：首次启动自动生成一套**本地 CA + 叶证书**（ECDSA P-256）。CA 装进系统/浏览器信任库一次，
  之后 LAN 地址变化、证书续期都只换叶证书，不需要重新信任；
- 也支持 `SP_TLS_CERT` / `SP_TLS_KEY` 指向 Let's Encrypt 等外部证书，此时完全不碰本地 CA；
- `SP_TLS=on`（**默认**）：HTTPS/WSS，没有证书就在首次启动时生成；开始菜单 / `start-windows.bat` / `npm start` 都是 https；
- `SP_TLS=off` / 启动脚本选 `1) TLS off`：保持旧行为（反代/隧道终止 TLS 的部署必须用这个，否则代理到源站会打不进 TLS 监听）；
- `SP_TLS=auto`：只有已经存在证书或配置了外部证书才启用，不会在用户不知情时生成证书；
- 启动脚本选 `3) only WFP+SPC`：自动启动本机 HTTPS/WSS 网关和 WFP 两端；源站 `SP_TLS=off`、`SP_SEAL=1`，只监听回环地址（§3.3）。

### 2.2 SP-Seal（B 层）

- 服务器在 `welcome` 里带 `seal: { v: 1, alg: "SP-v2/AES-256-GCM" }`；
- 浏览器（支持 WebAssembly 时）回一个三段握手：C1 → C2 → C3，双方各自算出 32 字节会话密钥；
- 之后**所有** WebSocket 帧（除了 TLS 层的 WS ping/pong）都是二进制密文帧；服务端回复同样加密；
- 帧内可选 `deflate-raw` 压缩（≥512 B 才尝试），带宽与改造前的 permessage-deflate 同一量级；
- 协商失败/浏览器不支持 WASM/CSP 拦截：客户端根本不发 C1，连接保持普通 JSON over TLS，**不会踢人、不会报错**；
- `SP_SEAL=0` 或 `startServer({ seal: false })` 整体关闭；旧客户端（不认识 `welcome.seal`）自动走明文协议。

### 2.3 WFP 加密转发（C 层）

- 内置纯 Node.js WFP 实现（`server/secure/wfp.js` + `scripts/wfp-tunnel.mjs`）**零编译、跨平台**，在未编译原生边车时由网关自动启用，与原生实现协议完全互通；
- 可选原生边车 `native/sp-shield`（基于内嵌 `vendor/wfp-minimal` 源码脱机编译，动态加载 `wfp.dll` / `libwfp.so` / `libwfp.dylib`）：
  - `client`：本地 TCP 监听 → 每条连接开一条 WFP 流到固定 target；
  - `serve`：WFP 服务端，按客户端的 target 主动建连；
  - `keygen` / `qos` / `probe`；
- `scripts/shield-edge.mjs`（`npm run edge`）是边缘网关：HTTPS/WSS 终止 + HTTP 代理 + WebSocket 原样隧道，
  上游可以是 `direct`（本机/同机容器）或 `wfp`（跨机加密隧道，`SP_WFP_IMPL=auto|native|node`）；
- 源站保持 `HOST=127.0.0.1` 明文 HTTP，由 WFP 服务端以 loopback 访问，公网只暴露边缘的 3443 与隧道的 9443。

---

## 3. 快速开始

### 3.1 单机 / 局域网：原生 HTTPS（最常见）

```powershell
npm install                 # 首次
npm run https               # 生成 .sp-shield/tls/ 的本地 CA + 叶证书，并打印信任命令
certutil -addstore -user Root ".sp-shield\tls\ca.pem"   # 只做一次（每台要访问的电脑）
$env:SP_TLS='on'; npm start
```

- 启动横幅会打印 `Local: https://localhost:3000`、`LAN: https://192.168.x.x:3000`；
- 想保留旧的 http 地址（老书签、别人给的 `http://ip:3000`）：`SP_TLS_REDIRECT_PORT=3080`，访问 3080 会 308 到 https；
- 只想本机玩、不想装 CA：`SP_TLS=on` 也能用，浏览器会提示一次自签名警告（点继续即可）。

### 3.2 有域名 / 反向代理

保持 `SP_TLS=off`，让 Caddy / Nginx / Cloudflare 终止 TLS，配置与 `docs/DEPLOY.md §2.4` 完全一致。
此时 B 层（SP-Seal）仍然生效：代理只看到二进制密文帧，看不到游戏 JSON。

### 3.3 单机自动启动 WFP+SPC

使用 Windows 启动脚本选 `3`，或运行 `npm run launch -- --tls wfp --port 3000`。默认**无需任何原生编译**：未检测到原生 `sp-shield` 时自动使用内置纯 Node.js WFP 引擎；若已通过 `npm run native:wfp` 构建原生边车则自动使用原生边车（可用 `SP_WFP_IMPL=node` 或 `native` 显式切换）。无需另开 `npm run edge`。

```
HTTPS/WSS 网关（默认 127.0.0.1:3000） → 本机 WFP 客户端 → 本机 WFP 服务端 → 回环 HTTP 游戏源站
```

`--host` / `HOST` 指定网关监听 IP，`--port` / `PORT` 指定网关端口。内部三处监听由系统分配回环端口。每次启动在 `.sp-shield/local/` 下生成独立临时密钥，正常关闭时清理。启动器通过网关验证 `/healthz`，成功后打印「WFP 全链路自检通过」。响应头 `X-SP-Transport: https+wfp` 表示经过 WFP 网关；JSON 中的 `secure.tls: false` 描述内部源站，`secure.seal.enabled` 应为 `true`。

**FRP 回源**：确认服务商支持 WebSocket 升级，并按提供的线路选用：

- HTTPS 回源：目标为 `https://127.0.0.1:3000`（FRP 客户端与游戏同机时）。由回源客户端信任网关证书的签发 CA，或配置服务商认可且名称匹配的证书。
- TLS 透传：目标为网关端口，由网关通过 `SP_TLS_CERT` / `SP_TLS_KEY` 提供与公网域名匹配的证书。
- 如果公网入口终止 TLS 后只支持明文 HTTP 回源，不能直接接这个 HTTPS 端口。此类入口可使用选项 1，或向服务商申请 HTTPS 回源。单机 WFP 只覆盖本地网关到游戏源站，不改变 FRP 公网段的协议。

### 3.4 跨机：边缘网关 + WFP 隧道

源站机器（只监听 loopback；原生命令可替换为 `node scripts/wfp-tunnel.mjs` 实现零编译运行）：

```powershell
npm install
# 可选：若需原生 C++ 加速边车，执行 node native/sp-shield/build.mjs；否则将下列 sp-shield 替换为 node scripts/wfp-tunnel.mjs
node scripts/wfp-tunnel.mjs keygen --dir .sp-shield/tunnel
$env:HOST='127.0.0.1'; $env:SP_TLS='off'; npm start   # 源站仍然是明文 HTTP:3000（WFP 隧道自己加密）
node scripts/wfp-tunnel.mjs serve --listen 0.0.0.0:9443 --key .sp-shield/tunnel/wfp-server.key
```

边缘机器（公网）：

```powershell
# 把源站的 wfp-client.deriv 拷过来，放到 .sp-shield/tunnel/
$env:SP_EDGE_TUNNEL='wfp'
$env:SP_WFP_SERVER='<源站公网地址>:9443'
$env:SP_EDGE_PORT='3443'
$env:SP_EDGE_REDIRECT='3080'
npm run edge
```

浏览器访问 `https://<边缘>:3443`。源站不需要公网 IP，也不需要证书；边缘到源站那一段是 WFP 的 AES-256-GCM 隧道。
WFP 的吞吐/丢包门限可以用 `sp-shield.exe qos` 自检（库要求 ≥2 Gbps、丢包 ≤5%）。

---

## 4. HTTPS/WSS 细节

### 4.1 文件与生命周期

```
.sp-shield/tls/
├── ca.pem        本地 CA 证书（0644，可下载 /sp-shield-ca.crt）
├── ca-key.pem    CA 私钥（0600，绝不外发、绝不进任何发布包）
├── cert.pem      叶证书（0644）
├── key.pem       叶私钥（0600）
└── meta.json     SAN 列表、有效期、指纹
```

- CA：`CA:TRUE`、`keyCertSign/cRLSign`，10 年；
- 叶证书：`serverAuth`、`CA:FALSE`，397 天（Apple/Chrome 对公开证书的上限，私有 CA 也照此执行以免踩坑）；
- 叶证书到期前 30 天自动重签，CA 不变；
- SAN 默认覆盖：`localhost`、主机名、`127.0.0.1`、`::1`、所有非内部网卡地址（LAN / Tailscale / ZeroTier），
  额外域名用 `SP_TLS_HOSTS=a.example,b.example` 追加；
- 叶子自动重签的条件：过期在即、SAN 覆盖不全、不是当前 CA 签发的；
- 本地 CA 只在「快过期（<120 天）」时轮换，轮换后所有客户端都要重新信任。

`cert.pem`/`key.pem`/`ca.pem` 都在 `.sp-shield/` 下，**不在** `data/`、`public/`、`shared/` 任何静态挂载里，
不会被 HTTP 提供；只有 `ca.pem` 通过 `GET /sp-shield-ca.crt` 主动给出（它本来就是公开材料）。

### 4.2 协议与头

- `minVersion: TLSv1.2`，优先 1.3（老电视/老浏览器仍能连）；
- 每个进程随机 48 字节 session ticket key：重启后旧 ticket 失效，但重连仍然只要 1 RTT；
- HSTS 只在**真正由本进程终止 TLS** 时发送：`Strict-Transport-Security: max-age=15552000`；
  反代终止 TLS 的部署由反代自己发，服务器不抢（`SP_TLS=off`）；
- `ALPN: http/1.1`（HTTP/2 仍然交给反代，和改造前的建议一致）。

### 4.3 HTTP → HTTPS 重定向

`SP_TLS_REDIRECT_PORT=<port>` 时额外监听一个明文端口，所有请求 308 到 `https://<host>:<https端口><原路径?query>`：

- 308 保留方法与请求体（浏览器对 POST/重定向更友好）；
- 如果请求头已有 `X-Forwarded-Proto: https`（说明前面还有一层 TLS 终止），返回 400 而不是重定向，避免重定向环；
- 默认关闭：端口必须显式给，避免和别的服务抢端口。

---

## 5. SP-Seal 协议规范（v1）

### 5.1 为什么需要

TLS 只保护到第一个终止点。以下部署里，游戏 JSON 在代理进程中是明文：

- cloudflared / ngrok / frp 等隧道；
- Nginx / Caddy 反代；
- 云厂商 LB、Kubernetes Ingress；
- 同机上的任何抓包进程。

SP-Seal 让密钥只存在于**浏览器标签页**和**游戏服务器进程**内。代理即使被攻破，拿到的也只有二进制密文帧
（以及握手前的 hello/welcome，见 §7.2）。

### 5.2 帧格式

所有 SP-Seal 帧都是 WebSocket **二进制**消息，首字节 `0x53`（`'S'`），因此与 JSON 文本帧互不混淆：

```
握手帧   [0x53][0x01][phase: 1|2|3][32 字节 SpherePass 块]
数据帧   [0x53][0x02][flags: u8][seq: u64 BE][ciphertext || tag(16)]
         flags bit0 = 明文先做过 deflate-raw 压缩
         头部 11 字节同时作为 AEAD 的 AAD
         nonce = 4 字节方向盐 || seq(u64 BE)
```

- 发送序号从 0 开始，严格递增；接收端要求 `seq == 期望值`，否则整条通道 fail-closed（不丢帧、不乱序）；
- 两个方向独立密钥：`c2s` / `s2c`，通过 HKDF-SHA256 从会话密钥派生，带方向标签，反射攻击无法解密；
- 单帧明文上限 128 KiB（服务器 WS `maxPayload` 192 KiB，留出头部/压缩膨胀余量）。

### 5.3 握手

```
浏览器                                  游戏服务器
  │  hello {name, token, version}  ────────▶│
  │◀──────── welcome {..., seal:{v:1}}      │
  │  [0x53 01 01 C1]                ────────▶│  服务器生成临时 keypair，C2 = E_s * C1
  │◀──────────────── [0x53 01 02 C2]        │
  │  [0x53 01 03 C3]                ────────▶│  K_s = D_s * C3
  │  之后所有帧 = AES-256-GCM 密文            │  之后所有帧 = AES-256-GCM 密文
```

- `C1/C2/C3` 是 SpherePassCrypto v2（Ristretto255）三段协议的 32 字节块，每步在本机实测 <100 µs；
- 两端的临时密钥都来自 `crypto.getRandomValues` / `crypto.randomBytes`，**每次连接全新**，无长期密钥；
- 会话密钥不直接当 AES key：`HKDF(sessionKey || transcriptMAC, salt=SHA256(C1||C2||C3), info="stronghold/sp-seal/v1/<方向>")`
  派生 44 字节（32 key + 12 盐），把整套握手记录绑定进密钥；
- 服务器在 `welcome` 之后才接受 C1；C1 之前的文本帧照常处理（TLS 保护），不阻塞登录；
- 握手期间客户端发出的应用帧由通道排队，C3 之后按原顺序加密发出（`test/secure/seal.test.mjs` 覆盖）。

### 5.4 压缩

- 明文 ≥512 B 时尝试 `deflate-raw`，压缩后 +8 B 仍小于原文才采用（flag 置位）；
- 浏览器用 `CompressionStream('deflate-raw')`，Node 用 `zlib.deflateRaw`；
- 不支持 `CompressionStream` 的浏览器：`compress=false`，纯加密，功能不受影响；
- 服务端实测：`m.public` 这类重复键多的 JSON 压缩率与改造前的 permessage-deflate 接近（见 §8）。

### 5.5 运行环境要求

SP-Seal 依赖 WebCrypto（`crypto.subtle`）和 WebAssembly。浏览器只在**安全上下文**里提供 WebCrypto：
`https://` 页面、`localhost`、`127.0.0.1` 都满足；`http://192.168.x.x:3000` 这种局域网明文地址**不会**启用
SP-Seal（客户端会静默跳过握手，游戏照常运行，只是没有端到端加密）。所以想要 B 层的部署，请至少启用 A 层
（`npm start` 默认就是 HTTPS）或用反代提供 https。

### 5.6 降级与兼容

- 服务器只在 WASM 核心加载成功时才在 `welcome` 里广告 `seal`；加载失败只打一行 warning；
- 客户端只在 `welcome.seal.v >= 1` 时启动握手；`?seal=off` 可强制明文（抓包对比/排障）；
- 握手任何一步失败：通道标记 failed，队列里的帧以明文补发，连接继续（不重连、不弹错）；
- **已经激活之后**再失败（AEAD tag 校验失败、序号断裂）：不再降级为明文，服务器主动以 1002 关闭该 socket、
  客户端立即重连并重新协商（`test/secure/seal.test.mjs` 的 "closed, never downgraded" 用例）；
- 旧客户端不认识 `welcome.seal`，继续收发文本帧；服务器对两种帧都接受，因此可以灰度混跑。

---

## 6. WFP 加密转发

### 6.1 组件

| 组件 | 作用 |
| --- | --- |
| `server/secure/wfp.js` | 纯 Node.js WFP v0.7.0 协议实现（零编译、跨平台、与原生边车互通） |
| `scripts/wfp-tunnel.mjs` | 纯 Node.js WFP 命令行（`keygen`/`serve`/`client`/`probe`） |
| `native/sp-shield` | 可选 Rust 原生边车，动态加载内嵌 `vendor/wfp-minimal` 编译的共享库 |
| `scripts/shield-edge.mjs` | 边缘网关：本地 CA/外部证书的 HTTPS/WSS、HTTP 代理、WS 原始字节隧道、可选 WFP 上游 |
| `wfp` 共享库/纯 Node + 密钥 | WFP 的 AES-256-GCM 会话与客户端凭据 |

### 6.2 密钥

- `sp-shield keygen --dir .sp-shield/tunnel` 生成：
  - `wfp-server.key`（32 字节 ServiceKey，仅服务端持有）；
  - `wfp-client.deriv`（`client_id` + 4×u64 DerivArray，客户端持有，不含 ServiceKey）；
- 文件权限：边车会尝试 `icacls` 收紧到当前用户；私钥文件不要进版本库/发布包；
- 轮换：重新 `keygen` 并同时替换两端文件，旧客户端立即失效（WFP 握手校验 DerivArray）。

### 6.3 数据路径

```
浏览器 ──HTTPS/WSS──▶ 边缘网关（TLS 终止 + HSTS）
                        │  HTTP/1.1 或 WS 原始字节
                        ▼
                 127.0.0.1:<临时端口>（sp-shield client）
                        │  WFP：H1/H2 握手 → C-Cell/S-Cell（AES-256-GCM，REKEY）
                        ▼
                 <源站>:9443（sp-shield serve）
                        │  TCP 127.0.0.1:3000
                        ▼
                 源站游戏服务器（明文 HTTP，HOST=127.0.0.1）
```

- 隧道里的每一条本地连接对应一条 WFP 流（多路复用，单会话最多 1024 路）；
- 源站看到的客户端地址是隧道服务端的 loopback，边缘通过 `X-Forwarded-For` 传真实地址；`TRUST_PROXY=auto`
  会信任来自 loopback 的转发头，因此按 IP 的连接/房间限制仍然有效；
- 边缘的 `/sp-shield-ca.crt` 与 HSTS 由边缘自己提供，源站保持 `SP_TLS=off`。

---

## 7. 安全分析

### 7.1 保护范围

| 威胁 | 改造前 | A 层后 | A+B 后 |
| --- | --- | --- | --- |
| 同一 Wi-Fi 抓包（无 TLS 终止） | 明文 | 不可读 | 不可读 |
| 反向代理/隧道运营方读取游戏 JSON | 可读 | 可读 | **不可读**（密文帧） |
| 代理进程被攻破后窃取重连 token | 可 | 可 | 部分（见 7.2） |
| 中间人篡改游戏帧 | 可 | TLS 内不可 | 不可（AEAD tag） |
| 重放旧帧 | 可 | 可（应用层无序号） | 不可（严格 seq） |
| 激活后强制降级为明文 | — | — | 不可（连接直接关闭并重连） |
| 降级到明文协议 | — | — | 攻击者无法伪造 `welcome.seal`（在 TLS 内） |

### 7.2 已知边界（必须知道）

1. **握手前的 hello / welcome 是明文**（仍在 TLS 内）。`welcome.token` 因此对 TLS 终止者可见。后续帧全部加密。
   下一步计划：seal 激活后由服务器在密文通道里重新签发 token（协议 v2）。
2. **SP 三段握手本身不认证身份**（它是匿名的密钥交换，类似 ECDH）。身份认证来自它所在的 TLS 通道：
   浏览器只与 `wss://` 同源地址握手。没有 TLS 的裸 ws 部署（不推荐）上，主动 MITM 可以两头各握一次手。
3. **WASM 与 JS 不是常数时间**。Ristretto255 的标量乘在 WASM 里是常数时间实现（移植 Rust 代码），但浏览器
   JIT/缓存侧信道不在本项目的威胁模型内；这不是面向主动本地攻击者的场景。
4. **服务端进程内存里始终有会话密钥**，能读进程内存的攻击者可以解密；SP-Seal 不防本机 root/管理员。
5. **浏览器不信任本地 CA 时**，用户必须点过一次「继续访问」，此后才是无警告的 https。
6. **WFP 的 Suite 0x05 握手不含非对称密钥交换**：隧道适合放在可信网络
   （专线/VPN/同机）或叠加 TLS 的链路上；公网裸跑 WFP 时，本项目建议同时在边缘启用 HTTPS（本方案默认如此），
   隧道两端的密钥文件按主机密钥管理。
7. **性能**：SP-Seal 的加密/压缩在浏览器主线程（WebCrypto 异步），大帧会增加约 0.1–1 ms；服务器侧每帧一次
   AES-GCM + 可能的 deflate。见 §8 实测数据。

### 7.3 会话密钥生命周期

- 每次 WebSocket 连接一套新密钥（含重连）；连接关闭即丢弃；
- 不做跨连接复用（没有 session ticket 式恢复），避免「恢复密钥泄露 → 旧流量可解」；
- 当前不做周期性 rekey：单连接帧序号 2^64 空间，实际对局远达不到；后续可在 `m.public` 间隔插入 rekey 帧。

---

## 8. 性能（实测）

> 测试机：Windows 11，Node 22.23.2，Chrome/Edge 同机；数据来自 `npm run test:secure` 与
> `native/sp-shield/e2e.mjs`，每项取中位数。

| 项目 | 数值 | 说明 |
| --- | --- | --- |
| SP 三段握手单步（WASM + JS 桥接） | init 294–400 µs，respond 254–449 µs，peel 256–358 µs，finish 257–336 µs | 1000 次均值；`test/secure/sp-core.test.mjs` 实测（同机有负载时取上限） |
| SP 三段握手总计（WASM） | **1.06–1.54 ms** | 原生 x86_64 同代码参考值 47–54 µs/步、总计 ~197 µs；WASM 慢约 5 倍，用于连接建立完全够用 |
| 浏览器握手激活 | **17 ms** | 同机 Edge：welcome → C1/C2/C3 → `client active`，含 3 帧 RTT、WebCrypto HKDF 与密钥导入 |
| 每帧 AES-256-GCM（node:crypto，1 KiB） | **7.1 µs** | 不含压缩；浏览器 WebCrypto 为异步，数量级相同 |
| 22 KB JSON 帧：deflate + 加密 + 解密 + inflate | **0.34 ms** | 服务端 Node 实测；其中 deflate 0.195 ms |
| 压缩后帧大小 | `m.public` 13,855 B → **1,743 B（12.6%）**；`b.snap` 5,692 B → **574 B（10.1%）** | 与改造前的 permessage-deflate 同一量级；密文本身不可压缩，所以先压缩再加密 |
| WFP 32 并发（短连接） | **1,387 req/s**，avg 18.3 ms，p95 21.4 ms | 每条连接新建一条 WFP 流，成本主要在握手 |
| WFP keep-alive 稳态 | **avg 0.75 ms，p95 1.08 ms** | 浏览器实际是长连接，这一行更接近真实体验 |
| WFP QoS 门限 | 上下行 **9.849 Gbps**，丢包 **0%** | `sp-shield qos`，库要求 ≥2 Gbps / ≤5% |
| 隧道断线重连 | **505 ms** 恢复 | serve 原地重启，client 自动重连后继续转发 |
| 边缘网关 direct / wfp 同机延迟 | direct < 1 ms；wfp ≈ 1–2 ms（含隧道封装） | loopback 端到端，不含浏览器渲染 |

---

## 9. 运维手册

### 9.1 环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `SP_TLS` | `on` | `on`（默认，没有证书就生成）/ `auto`（有证书才开）/ `off`（反代/隧道自己终止 TLS） |
| `SP_TLS_CERT` / `SP_TLS_KEY` | — | 外部证书（PEM），设置后不使用本地 CA |
| `SP_TLS_DIR` | `.sp-shield/tls` | 本地 CA/叶证书目录 |
| `SP_TLS_HOSTS` | — | 追加 SAN（逗号/空格分隔） |
| `SP_TLS_REDIRECT_PORT` | 关 | 明文端口，308 到 https |
| `SP_SEAL` | 开 | `0/off/false/no` 关闭 SP-Seal |
| `SP_EDGE_PORT` | `3443` | 边缘网关 HTTPS 端口 |
| `SP_EDGE_HOST` | `::` | 边缘绑定地址 |
| `SP_EDGE_REDIRECT` | 关 | 边缘的 http→https 端口 |
| `SP_EDGE_TUNNEL` | `direct` | `direct` / `wfp` |
| `SP_EDGE_ORIGIN` | `http://127.0.0.1:3000` | direct 模式的源站 |
| `SP_EDGE_TARGET` | `127.0.0.1:3000` | WFP 服务端建连目标 |
| `SP_WFP_SERVER` | — | WFP 服务端地址（wfp 模式必填） |
| `SP_WFP_DERIV` | `.sp-shield/tunnel/wfp-client.deriv` | 客户端 DerivArray |
| `SP_WFP_IMPL` | `auto` | `auto`（有原生边车用原生，否则用内置 Node WFP）/ `native` / `node` |
| `SP_WFP_DLL` | 自动查找 | 原生边车 `wfp` 共享库路径 |

### 9.2 `/healthz`

新增 `secure` 字段（永远不含密钥材料）：

```json
{
  "secure": {
    "tls": true, "mode": "on", "selfSigned": true,
    "fingerprint": "AA:BB:…", "notAfter": "Jan 13 17:40:42 2028 GMT", "ca": true,
    "seal": {
      "enabled": true, "version": 1, "errors": null,
      "active": 3, "handshaking": 0,
      "framesIn": 812, "framesOut": 1044, "bytesIn": 91234, "bytesOut": 120034
    }
  }
}
```

`?traffic=1` 的规则不变（只对本机/内网开放）。

### 9.3 排错

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 浏览器证书警告 | CA 未安装 | `npm run https` 打印的 `certutil` 命令；或访问 `/sp-shield-ca.crt` 手动安装 |
| `https://ip:3000` 打不开、`http://` 也被拒 | 开了 `SP_TLS=on` 但用 http 访问 | 用 https，或开 `SP_TLS_REDIRECT_PORT` |
| 反代 502 / `ERR_SSL_HTTP_REQUEST` | 源站开了 TLS，反代仍按 http 转发 | 反代场景设 `SP_TLS=off` |
| `welcome.seal` 存在但 `healthz.seal.active=0` | WASM 未加载 / CSP 拦截 / 浏览器不支持 | 看浏览器 console；`?seal=off` 对比；检查 `/wasm/sp-core.wasm` 200 |
| 边缘 502 | WFP 隧道/源站不可达 | `sp-shield probe`；看边车 stderr；`SP_EDGE_TUNNEL=direct` 先验证网关 |
| `sp-shield client` 起不来 | 找不到 `wfp.dll` 或 deriv 文件 | `--dll` / `SP_WFP_DLL`；`keygen` 是否在源站跑过 |

---

## 10. 测试与验收

```powershell
npm run test:secure        # TLS、证书、重定向、edge、SP-Seal 协议
node native/sp-wasm/build.mjs --check
node native/sp-shield/build.mjs --check
node native/sp-shield/e2e.mjs     # 源站 + keygen + serve + client + 32 并发
```

验收清单：

- [ ] `node --test test/secure/` 全绿；
- [ ] `GET https://<host>:3000/healthz` 返回 200，带 HSTS，`secure.tls=true`；
- [ ] `wss://` 连接收到 `welcome.seal`，`/healthz` 的 `seal.active` 增长；
- [ ] 断开 WASM（`?seal=off` 或删除 `public/wasm/sp-core.wasm`）后页面仍能正常游戏；
- [ ] `SP_SEAL=0` 时 `welcome.seal` 不存在；
- [ ] 边缘 `direct` 模式能代理页面和 `/ws`；
- [ ] 边缘 `wfp` 模式下 `sp-shield probe` QoS 通过、32 并发 HTTP 200；
- [ ] 真实浏览器（Edge/Chrome headless）能完成握手：`test/secure/browser.test.mjs` 的 `sealActive=true`；
- [ ] `test/secure/wfp-edge.test.mjs` 的 https → 网关 → WFP → 明文源站全链路 200。

---

## 11. 文件地图

```
server/secure/
├── x509.js           手写 DER/X.509：本地 CA、叶证书、SAN、fingerprint
├── tls.js            SP_TLS 模式、证书生命周期、https 选项、308 监听、HSTS
├── seal.js           服务端 SP-Seal 通道表、能力开关、/healthz 计数
└── wfp.js            纯 Node.js WFP v0.7.0 协议与隧道引擎（零编译、跨平台）
shared/secure/
├── spCore.js         SpherePassCrypto WASM 加载器（浏览器 fetch / Node fs）
└── spSeal.js         帧格式、握手状态机、HKDF、AES-GCM、压缩、降级
native/sp-wasm/       Rust wrapper crate（内嵌 vendor/spherepass_crypto）+ build.mjs → public/wasm/sp-core.wasm
native/sp-shield/     可选 Rust WFP 边车（内嵌 vendor/wfp-minimal）+ build.mjs + e2e.mjs
scripts/
├── enable-https.mjs  npm run https
├── shield-edge.mjs   npm run edge
└── wfp-tunnel.mjs    纯 Node.js WFP CLI（keygen/serve/client/probe）
test/secure/          tls / seal / edge / sp-core / wfp-edge 测试
```

---

## 12. 后续路线

1. **SP-Seal v2**：seal 激活后在密文通道内重新签发 token；加入 rekey 帧与 0-RTT 恢复；
2. **WFP 内嵌**：把 SP 三段握手与 WFP 的 ServiceKey 派生打通（当前两者是独立层，WFP 用自身密钥）；
3. **HTTP/2 / HTTP/3 边缘**：边缘网关接 `http2`/`quic`，减少首屏模块请求的往返；
4. **跨平台边车**：Linux 构建（`libwfp.so`）、容器镜像、K8s ingress；
5. **证书自动化**：DNS-01 / HTTP-01 申请 Let's Encrypt，替代本地 CA。
