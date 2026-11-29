# agy-plugins-mgr · Antigravity 插件管理器

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.4.0-brightgreen.svg)](https://nodejs.org/)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-0%20(Node%20Built--ins)-orange.svg)](#技术与安全说明)
[![Languages](https://img.shields.io/badge/i18n-简中%20%7C%20繁中%20%7C%20EN-purple.svg)](#界面语言)

**简体中文** · [English](README.en.md)

**agy-plugins-mgr** 是面向 **Google Antigravity 桌面客户端** 的独立开源插件管理器，遵循 Antigravity 原生插件与 Sidecar 规范构建，**无需修改 `app.asar`**、**零外部 npm 依赖**。支持第三方插件一键导入、实时热启停、原生 Sidecar 面板、原生设置页融合以及左侧边栏快捷固定直开。

---

## 核心功能

- **标准 Antigravity 原生插件（零侵入）**
  - 直接安装至 `~/.gemini/config/plugins/agy-plugins-mgr/`，由 Antigravity 内置 Language Server 按 `sidecar.json` 自动管理生命周期，不修改客户端安装包，不破坏 macOS 签名，无惧版本升级。
- **双模式原生界面入口**
  - **Sidecar 原生侧栏面板**：通过 `has_web_ui: true` 注册，无需开启调试端口即可直接在 Antigravity 侧栏使用全部插件管理功能。
  - **宿主原生设置融合与左侧边栏图钉固定**：当客户端开启本地 CDP 时，自动在 Antigravity 原生设置页注入「插件管理」标签；点击右上角图钉即可固定到左侧边栏「项目列表」上方，点击后直接在右侧主工作区全幅打开（状态持久化保存）。
- **统一管理用户插件与内置插件**
  - **用户 / 市场插件**（`~/.gemini/config/plugins/`）：支持搜索筛选（全部 / 已启用 / 已停用 / 内置）、查看组件明细（Skills / Agents / Rules / Hooks / MCP / Sidecar）、一键打开目录、实时启停与二次确认卸载。
  - **内置插件**（`~/.gemini/antigravity/builtin/plugins/`）：支持查看与启停，严格禁止误删内置插件目录。
- **实时热切换与离线原子回退**
  - 优先通过 Antigravity 本地 Language Server（`GetAllPlugins` / `JetboxWriteState` / `UpdateCustomization`）实现实时热启停；停用 `agy-powertools` 时自动销毁其残留前端注入界面。
  - 当 Language Server 暂不可用时，自动回退到本地文件系统扫描，并以带文件锁的原子写入方式更新 `~/.gemini/config/config.json`。
- **第三方插件一键安装**
  - **npm 包**：支持 `pkg` / `@scope/pkg@version`，默认使用 **npm 官方源**（`registry.npmjs.org`），可一键切换 **国内镜像**（`registry.npmmirror.com`）或 **自定义私有源**（自动按域名读取 `~/.npmrc` 中的 `_authToken`）。
  - **Git / GitHub / Gitee 仓库**：支持 `owner/repo` 简写或完整 HTTPS / SSH 仓库链接。
  - **压缩包与本地目录**：支持 `.zip` / `.tgz` / `.tar.gz`（本地或远程 URL）及本地插件文件夹导入（提供系统原生目录选择器），内置路径穿越防护与清单校验。

---

## 快速安装

### 环境要求

- **Node.js `>= 22.4.0`**
- **Antigravity 桌面客户端**

### 方式一：通过 Git 仓库安装（推荐）

```bash
# GitHub
git clone https://github.com/TristGek/agy-plugins-mgr.git
cd agy-plugins-mgr

# Windows PowerShell
.\install.ps1

# macOS / Linux
chmod +x install.sh && ./install.sh
```

> 或直接执行跨平台命令：`node scripts/install.mjs`。
> 也可以直接克隆到 Antigravity 插件目录：`git clone https://github.com/TristGek/agy-plugins-mgr.git ~/.gemini/config/plugins/agy-plugins-mgr`，随后重启 Antigravity 即可生效。

### 方式二：让 AI Agent 自动安装（适合 Antigravity / Cursor / Claude Code 等）

直接把下面这句话发给你的 AI 编程助手即可完成克隆、安装与自检：

```text
请从 https://github.com/TristGek/agy-plugins-mgr.git 克隆并安装 Antigravity 插件管理器 agy-plugins-mgr：
1. 将仓库克隆到临时目录（或直接克隆至 ~/.gemini/config/plugins/agy-plugins-mgr）；
2. 在仓库目录运行 node scripts/install.mjs 完成安装与启用；
3. 运行 node scripts/check.mjs 校验完整性，并告知我是否需要重启 Antigravity。
```

### 方式三：通过已安装的插件管理器直接导入

直接粘贴本仓库地址即可一键安装：

```text
https://github.com/TristGek/agy-plugins-mgr.git
```

---

## 卸载

```bash
# Windows PowerShell
.\uninstall.ps1

# macOS / Linux
./uninstall.sh

# 或跨平台命令
node scripts/uninstall.mjs
```

---

## 界面语言

内置三语实时切换（设置持久化保存至 `~/.gemini/config/agy-plugins-mgr.json`）：

- **简体中文 (`zh-CN`)**
- **繁體中文 (`zh-TW`)**
- **English (`en`)**

---

## 项目结构

```text
agy-plugins-mgr/
├── plugin.json                    # Antigravity 标准插件清单
├── package.json                   # 项目元信息与校验脚本（零依赖）
├── assets/logo.svg                # 插件图标
├── sidecars/manager/
│   ├── sidecar.json               # Sidecar 声明（自动启动 + Web UI）
│   └── main.mjs                   # Sidecar 主入口
├── lib/
│   ├── ls-client.mjs              # Language Server RPC 与 CDP 发现客户端
│   ├── plugins-service.mjs        # 插件列表/热启停/卸载/第三方导入核心服务
│   ├── http-server.mjs            # 本地回环 API 与 Sidecar Web UI 服务
│   └── cdp-bridge.mjs             # 原生设置页与侧栏图钉 CDP 挂载桥接
├── ui/
│   ├── i18n.js                    # 简中 / 繁中 / English 三语词典
│   ├── styles.css                 # 原生自适应样式
│   ├── plugins-ui.js              # 「插件管理」完整交互与导入弹窗
│   └── host-mount.js              # 宿主设置页融合与侧栏图钉挂载逻辑
├── scripts/
│   ├── install.mjs                # 跨平台安装脚本
│   ├── uninstall.mjs              # 跨平台卸载脚本
│   └── check.mjs                  # 静态完整性校验脚本
├── install.ps1 / install.sh       # 一键安装入口
├── uninstall.ps1 / uninstall.sh   # 一键卸载入口
└── LICENSE                        # MIT 开源许可证
```

---

## 技术与安全说明

- **零外部依赖**：全部基于 Node.js 22+ 内置模块实现，无 `node_modules`。
- **回环鉴权隔离**：本地 API 仅监听 `127.0.0.1`，采用恒定时间 Token 校验（`crypto.timingSafeEqual`）与回环白名单 CORS。
- **严格路径边界**：打开插件目录、卸载用户插件与压缩包解压均校验目录归属，禁止路径穿越，严格禁止卸载内置插件。
- **凭据安全**：读取 `~/.npmrc` 私有源 `_authToken` 时仅在内存中按主机匹配，不落盘、不输出日志。

---

## 开源协议

本项目基于 **[MIT License](LICENSE)** 开源。
