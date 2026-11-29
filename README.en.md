# agy-plugins-mgr · Antigravity Plugins Manager

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.4.0-brightgreen.svg)](https://nodejs.org/)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-0%20(Node%20Built--ins)-orange.svg)](#security--architecture)
[![Languages](https://img.shields.io/badge/i18n-zh--CN%20%7C%20zh--TW%20%7C%20EN-purple.svg)](#languages)

[简体中文](README.md) · **English**

**agy-plugins-mgr** is a standalone, open-source **Plugins Manager** for **Google Antigravity Desktop**, built natively on Antigravity's official Plugin & Sidecar specification. **No `app.asar` patching** and **zero external npm dependencies**.

---

## Features

- **Native Antigravity Plugin (Non-Invasive)**
  - Installs cleanly into `~/.gemini/config/plugins/agy-plugins-mgr/`. Managed automatically by Antigravity's Language Server via `sidecar.json` without modifying `app.asar` or breaking code signatures.
- **Dual UI Entry Points**
  - **Sidecar Web UI**: Registered via `has_web_ui: true` so it works out of the box in Antigravity's side pane even without CDP.
  - **Native Settings & Sidebar Pin (via CDP)**: Injects a native **Plugins Manager** tab into Antigravity's Settings modal and supports one-click pinning above the **Projects** list in the left sidebar to open directly in the right-hand main workspace.
- **Manage User & Built-in Plugins**
  - Search & filter (`All` / `Enabled` / `Disabled` / `Built-in`), inspect components (`Skills`, `Agents`, `Rules`, `Hooks`, `MCP`, `Sidecar`), open plugin folders, live-toggle, and safely uninstall user plugins (built-in plugins are protected from deletion).
- **Live Hot-Toggling & Atomic Offline Fallback**
  - Uses Antigravity Language Server RPCs (`GetAllPlugins`, `JetboxWriteState`, `UpdateCustomization`) for live updates (including immediate frontend cleanup when disabling `agy-powertools`), falling back to file-locked atomic updates to `~/.gemini/config/config.json` when offline.
- **Third-Party Plugin Installer**
  - **npm**: Supports `pkg` / `@scope/pkg@version`, defaulting to the **npm Official Registry** (`registry.npmjs.org`), with one-click switching to **China Mirror** (`registry.npmmirror.com`) or **Custom Registry** (auto-reads `_authToken` from `~/.npmrc`).
  - **Git / GitHub / Gitee**: Accepts `owner/repo` shorthand or full HTTPS / SSH URLs.
  - **Archives & Local Folders**: Supports `.zip` / `.tgz` / `.tar.gz` (local or remote URL) and local directories with native OS folder picker.

---

## Quick Install

### Prerequisites

- **Node.js `>= 22.4.0`**
- **Google Antigravity Desktop**

### Install from Git

```bash
git clone https://github.com/TristGek/agy-plugins-mgr.git
cd agy-plugins-mgr

# Windows PowerShell
.\install.ps1

# macOS / Linux
chmod +x install.sh && ./install.sh
```

Or run `node scripts/install.mjs` directly on any platform.

### Install via AI Agent (Antigravity / Cursor / Claude Code)

Send the following prompt directly to your AI coding agent:

```text
Clone and install the Antigravity Plugins Manager from https://github.com/TristGek/agy-plugins-mgr.git:
1. Clone the repo (or clone directly into ~/.gemini/config/plugins/agy-plugins-mgr);
2. Run `node scripts/install.mjs` inside the repository to install and enable the plugin;
3. Run `node scripts/check.mjs` to verify integrity and let me know if I need to restart Antigravity.
```

---

## Uninstall

```bash
node scripts/uninstall.mjs
```

---

## Languages

Switch live between **简体中文 (`zh-CN`)**, **繁體中文 (`zh-TW`)**, and **English (`en`)** right in the header (persisted in `~/.gemini/config/agy-plugins-mgr.json`).

---

## Security & Architecture

- **Zero external dependencies**: Uses Node.js 22+ built-in modules only.
- **Loopback-only API**: Binds strictly to `127.0.0.1` with constant-time token verification (`crypto.timingSafeEqual`) and loopback CORS.
- **Path boundary enforcement**: Prevents directory traversal and forbids uninstalling built-in plugins.
- **Credential safety**: Matches `~/.npmrc` `_authToken` per host in memory only—never persisted or logged.

---

## License

Released under the **[MIT License](LICENSE)**.
