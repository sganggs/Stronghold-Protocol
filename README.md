# 卫戍协议：盟约 · Stronghold Protocol（加密通信与离线可用改进分支）

本仓库基于上游项目 [sganggs/Stronghold-Protocol](https://github.com/sganggs/Stronghold-Protocol)（《明日方舟》季节性自走棋塔防玩法「卫戍协议：盟约」非官方同人复刻）维护，重点针对**端到端加密联机、原生 HTTPS/WSS、WFP 加密转发、全脱机零编译运行、战斗引擎单包预载与故障接管、实时诊断**进行了系统性改造。

![version](https://img.shields.io/badge/version-0.4.3-2ea44f)
![license](https://img.shields.io/badge/code%20license-GPL--3.0--or--later-blue)
![node](https://img.shields.io/badge/node-22%20%7C%2024-339933)

> [!IMPORTANT]
> - 本项目为玩家自制**非官方同人作品**，与上海鹰角网络科技有限公司（Hypergryph）、Yostar 及其关联方无任何关系；游戏美术、音频、角色与数据等素材版权归原权利人所有，不适用 GPL-3.0 许可证，仅供学习交流与个人非商业使用，**严禁任何形式的盈利**。完整声明见 [NOTICE.md](NOTICE.md) 与 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。
> - 游戏完整玩法与系统规则请参阅 [玩法指南](docs/PLAYING.md) 与 [部署指南](docs/DEPLOY.md)；历史版本记录见 [CHANGELOG.md](CHANGELOG.md)。

English summary: [below](#english).

---

## 本次 Fork 的主要变更

当前版本 0.4.3：相较上游原版，本分支围绕**传输安全、脱机自包含、首战加载稳定性与可观测性**实施了以下核心改动：

### 1. SP-Shield 原生 HTTPS / WSS（A 层）
- **开箱即用 TLS 1.2 / 1.3**：服务端内置手写 DER / X.509 证书签发器（[server/secure/x509.js](server/secure/x509.js)、[server/secure/tls.js](server/secure/tls.js)），默认 `SP_TLS=on` 在首次启动时于 `.sp-shield/tls/` 自动生成本地 ECDSA P-256 CA 与叶证书（覆盖 `localhost`、本机局域网 / VPN 地址及 `SP_TLS_HOSTS`），并提供 `/sp-shield-ca.crt` 供局域网设备一键安装信任。
- **灵活模式与外部证书**：支持 `SP_TLS=on|off|auto`、`SP_TLS_CERT` / `SP_TLS_KEY` 外部证书、`SP_TLS_REDIRECT_PORT` 明文 308 重定向，以及 `Strict-Transport-Security`（仅由本进程终止 TLS 时发送）。
- **统一启动向导**：[scripts/launch.mjs](scripts/launch.mjs) 与 [scripts/tlsMode.mjs](scripts/tlsMode.mjs) 在交互启动时提供三种模式选择：`1) TLS off`（反代/隧道终结 TLS）、`2) TLS on`（原生 HTTPS/WSS，默认）、`3) only WFP+SPC`（自动拉起本机回环源站 + WFP 隧道 + HTTPS/WSS 边缘网关）。另提供 `npm run https` 证书管理命令（[scripts/enable-https.mjs](scripts/enable-https.mjs)）。

### 2. SP-Seal 端到端加密通道（B 层）
- **穿透 TLS 终止点的 WebSocket 加密**：即便在反向代理或内网穿透工具终止 TLS 的部署下，[server/secure/seal.js](server/secure/seal.js) 与 [shared/secure/spSeal.js](shared/secure/spSeal.js) 仍在浏览器标签页与游戏服务器之间建立端到端加密通道，代理只能看到密文帧。
- **SpherePassCrypto v2 WASM 握手 + AES-256-GCM**：[shared/secure/spCore.js](shared/secure/spCore.js) 在浏览器和 Node.js 中加载同一份 `public/wasm/sp-core.wasm` 执行 Ristretto255 三段握手（C1 → C2 → C3），经 HKDF-SHA256 绑定握手记录摘要后派生双向 `c2s` / `s2c` 密钥，支持 ≥512 B 帧的 `deflate-raw` 压缩与严格递增序号校验。
- **Fail-Closed 安全降级边界**：未激活前不兼容旧客户端可回退明文，但**一旦激活后**发生任何 AEAD tag 或序号异常，服务端立即以 `1002` 关闭连接并触发客户端重连重协商，绝不降级为明文。

### 3. WFP 加密隧道与全脱机零本机依赖改造（C 层）
- **内置纯 Node.js [WFP](https://github.com/Zara-NULL/WFP) v0.7.0 引擎（零编译跨平台脱机运行）**：新增 [server/secure/wfp.js](server/secure/wfp.js) 与命令行工具 [scripts/wfp-tunnel.mjs](scripts/wfp-tunnel.mjs)，以纯 Node.js 内置模块实现 RFC 7693 BLAKE2s-256、DerivArray 鉴权、H1/H2 握手、双向密钥棘轮、C-Cell / S-Cell AES-256-GCM 多路复用流控与断线自动重连，与原生 C++ WFP（[Zara-NULL/WFP](https://github.com/Zara-NULL/WFP)）协议字节级互通。
- **边缘网关自动切换**：[scripts/shield-edge.mjs](scripts/shield-edge.mjs)（`npm run edge`）支持 `SP_WFP_IMPL=auto|native|node`（默认 `auto`）。在未构建原生二进制或无 C++/Rust 工具链的环境下，自动无缝使用内置纯 Node.js WFP，不再依赖预编译二进制或系统 DLL，Windows / macOS / Linux / Docker 克隆后即可脱机运行 `only WFP+SPC` 与 `wfp` 边缘转发。
- **原生源码内嵌仓库（无外部路径依赖）**：
  - 将 `SpherePassCrypto` 核心源码内嵌至 [native/sp-wasm/vendor/spherepass_crypto](native/sp-wasm/vendor/spherepass_crypto/Cargo.toml)，[native/sp-wasm/build.mjs](native/sp-wasm/build.mjs) 使用 `cargo build --release --target wasm32-unknown-unknown --offline` 脱机重建 WASM。
  - 将 `wfp-minimal` 核心源码内嵌至 [native/sp-shield/vendor/wfp-minimal](native/sp-shield/vendor/wfp-minimal/CMakeLists.txt)，改造 [native/sp-shield/src/wfp.rs](native/sp-shield/src/wfp.rs)、[native/sp-shield/src/util.rs](native/sp-shield/src/util.rs) 与 [native/sp-shield/build.mjs](native/sp-shield/build.mjs) 支持 Windows（`LoadLibraryW`）与 Unix（`dlopen`）跨平台脱机构建与动态加载。
  - 全部代码与文档已移除对外部同级目录及本机路径的依赖；安全方案细节见 [docs/SHIELD.md](docs/SHIELD.md)。

### 4. 战斗引擎单包预载、故障接管与实时诊断
- **单包构建与完整性校验**：[server/http/simBundle.js](server/http/simBundle.js) 在服务器启动前使用 `esbuild` 将纯 ESM 战斗模拟打包为带内容哈希的 `/sim/engine-<hash>.js`，浏览器端（[public/js/battle/simLoader.js](public/js/battle/simLoader.js)）校验 SHA-256、版本号与 `KITS` / `MODULES` 注册表完整性，防止半加载或版本混用。
- **会话级后台预载**：[public/js/sessionPreload.js](public/js/sessionPreload.js) 在 SP-Seal 首帧握手确认后触发后台预载（优先加载战斗引擎与模拟数据，再拉取全局素材），进入对局时自动暂停素材下载，断线重连复用本页缓存；临时缓存按页面标签隔离。
- **战斗加载异常自动接管**：[public/js/battle/engine.js](public/js/battle/engine.js)、[public/js/battle/runner.js](public/js/battle/runner.js) 与 [server/match/match/reports.js](server/match/match/reports.js) 联动，当客户端初始化失败或超过 10 秒超时时发送 `b.unavailable` 请求服务端自动接管演算，不阻塞同盟对局进程。
- **全链路实时诊断**：[public/js/diag.js](public/js/diag.js) 与设置页「问题反馈」整合通信层（TLS / SP-Seal 状态）、模拟层（引擎加载与接管记录）、渲染层（WebGL / Spine）和预载层实时状态，方便一键复制排错。

---

## 快速开始

### 脱机 / 源码运行（仅需 Node.js 22 或 24 LTS）

```bash
git clone https://github.com/Zara-NULL/Stronghold-Protocol-Encrypted-Communication-Improvement.git
cd Stronghold-Protocol-Encrypted-Communication-Improvement
npm install        # 安装依赖并复制前端库到 public/vendor
npm run setup      # 若已自备素材可加 --no-assets --no-local 完全离线启动
npm start          # 默认启动原生 HTTPS/WSS：https://localhost:3000（SP-Seal 默认开启）
```

其他常用启动方式：

```bash
npm run launch -- --tls wfp --port 3000   # 启动模式 3：only WFP+SPC（自动网关 + WFP + 源站）
npm run https                             # 预生成本地 CA 与叶证书并查看信任命令
SP_TLS=off npm start                      # 明文 HTTP（放在 Caddy / Nginx / 隧道后面时使用）
SP_EDGE_TUNNEL=wfp SP_WFP_SERVER=<host>:9443 npm run edge   # 独立 HTTPS/WSS + WFP 边缘网关
```

Windows 用户也可直接运行 `scripts\start-windows.bat`，macOS / Linux 用户运行 `./scripts/start.sh`。

### 常用环境变量

| 环境变量 | 默认 | 说明 |
|---|---|---|
| `PORT` | `3000` | 监听端口 |
| `HOST` | `::` | 监听地址（双栈）；`0.0.0.0` 仅 IPv4；`127.0.0.1` 仅本机 |
| `SP_TLS` | `on` | `on`（自动本地 CA）/ `off`（反代终结 TLS）/ `auto`（已有证书才启用） |
| `SP_TLS_CERT` / `SP_TLS_KEY` | 空 | 外部 PEM 证书与私钥路径（启用后不使用本地 CA） |
| `SP_TLS_REDIRECT_PORT` | 关 | 额外监听明文端口并以 308 跳转至 HTTPS |
| `SP_SEAL` | 开 | 设为 `0` / `off` / `false` / `no` 关闭 SP-Seal 端到端加密 |
| `SP_WFP_IMPL` | `auto` | WFP 隧道实现：`auto`（有原生边车用原生，否则用内置 Node WFP）/ `native` / `node` |
| `SP_EDGE_TUNNEL` | `direct` | 边缘网关上游模式：`direct` 或 `wfp` |
| `SP_COMBAT` | `client` | `client`（浏览器模拟战斗）或 `server`（服务端模拟） |
| `TRUST_PROXY` | `auto` | `auto` 信任本机/内网代理转发头；`1` 总是；`0` 从不 |

---

## 测试与脱机原生构建

```bash
npm run test:secure                     # TLS、SP-Seal、WASM 核心、边缘网关、WFP 互通与故障接管测试
node native/sp-shield/e2e.mjs --node    # 纯 Node.js WFP 端到端链路测试（零编译）
npm test                                # 全量单元与集成测试
npm run lint                            # ESLint 检查
npm run typecheck                       # TypeScript checkJs 检查
npm run check:imports                   # 前后端导入边界检查
```

可选脱机重建原生组件（需 Rust 工具链；`native:wfp` 另需 CMake 或 C++20 编译器）：

```bash
npm run native:wasm                     # 脱机重建 public/wasm/sp-core.wasm
npm run native:wfp                      # 脱机重建原生 sp-shield 边车与 WFP 共享库
```

---

## 文档导航

| 文档 | 内容 |
|---|---|
| [docs/SHIELD.md](docs/SHIELD.md) | SP-Shield 架构与运维：HTTPS/WSS、SP-Seal 协议规范、WFP 隧道与安全边界 |
| [CHANGELOG.md](CHANGELOG.md) | 各版本更新记录（含 0.4.3 与上游历代版本） |
| [docs/DEPLOY.md](docs/DEPLOY.md) | 部署指南：开服、局域网、反向代理、Docker、Windows 服务与排错 |
| [docs/PLAYING.md](docs/PLAYING.md) | 完整玩法指南：流程、经济、招募、晋升、联防、盟约、最终攻势与结算 |
| [docs/PLUGINS.md](docs/PLUGINS.md) · [docs/PLUGIN-GUIDE.md](docs/PLUGIN-GUIDE.md) | 插件系统参考与中文工作台入门 |
| [docs/WINDOWS.md](docs/WINDOWS.md) | Windows 零安装便携包说明 |
| [native/sp-wasm/README.md](native/sp-wasm/README.md) · [native/sp-shield/README.md](native/sp-shield/README.md) | WASM 密码核与 WFP 传输层技术说明 |
| [docs/DESIGN.md](docs/DESIGN.md) · [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | 架构契约与代码地图（英文） |
| [docs/SIM.md](docs/SIM.md) · [docs/META.md](docs/META.md) · [docs/DATA.md](docs/DATA.md) | 战斗模拟、对局经济与游戏数据说明（英文） |
| [docs/ASSETS.md](docs/ASSETS.md) · [docs/I18N.md](docs/I18N.md) · [docs/PACKS.md](docs/PACKS.md) · [docs/BALANCE.md](docs/BALANCE.md) | 素材管线、多语言包与平衡模型（英文） |
| [docs/research/00-INDEX.md](docs/research/00-INDEX.md) · [test/golden/README.md](test/golden/README.md) | 官方规则调研记录与黄金测试语料说明 |
| [CONTRIBUTING.md](CONTRIBUTING.md) · [Releases](../../releases/latest) | 参与贡献与发布包下载 |

---

## English

This fork builds on [sganggs/Stronghold-Protocol](https://github.com/sganggs/Stronghold-Protocol) (an unofficial fan-made browser recreation of Arknights *Stronghold Protocol: Alliance*, co-op for 1–4 players on Node.js 22/24). Key changes in this fork:

- **SP-Shield Native HTTPS/WSS (`server/secure/x509.js`, `tls.js`)**: Built-in local ECDSA P-256 CA + leaf certificate provisioning, `/sp-shield-ca.crt` download, HSTS, optional HTTP-to-HTTPS 308 redirect, and `SP_TLS=on|off|auto`.
- **SP-Seal End-to-End Encryption (`shared/secure/spCore.js`, `spSeal.js`, `server/secure/seal.js`)**: Browser-to-origin AES-256-GCM framing over WebSockets using a SpherePassCrypto v2 Ristretto255 three-pass handshake compiled to `public/wasm/sp-core.wasm`, preventing TLS-terminating proxies from reading game frames (fail-closed once active).
- **Zero-Compile Offline [WFP](https://github.com/Zara-NULL/WFP) Tunnel & Self-Contained Builds (`server/secure/wfp.js`, `scripts/wfp-tunnel.mjs`)**: Pure Node.js wire-compatible WFP v0.7.0 implementation (zero native toolchain needed on Windows/macOS/Linux/Docker), plus vendored in-repo sources (`native/sp-wasm/vendor/spherepass_crypto`, `native/sp-shield/vendor/wfp-minimal`) with offline builds and zero local-machine path dependencies.
- **Bundled Sim Engine, Session Preloading & Takeover (`server/http/simBundle.js`, `public/js/sessionPreload.js`, `public/js/diag.js`)**: `esbuild`-bundled browser simulation verified by SHA-256 and registry checks, SP-Seal-triggered background preloading, automatic server takeover (`b.unavailable`) on client init failure/timeout, and unified transport/sim/render diagnostics.
