/**
 * Antigravity Plugins Manager core service (zero external dependencies).
 * - Lists user & built-in plugins via Language Server `GetAllPlugins` (with filesystem fallback)
 * - Toggles plugins via `JetboxWriteState` (with file-locked atomic `config.json` fallback)
 * - Deletes user plugins via `UpdateCustomization` (strictly forbids deleting built-in plugins)
 * - Installs third-party plugins from npm (official / CN mirror / custom + ~/.npmrc auth),
 *   Git / GitHub / Gitee repositories, .zip / .tgz / .tar.gz archives, or local directories
 * - Opens plugin directory in OS file manager & provides native folder picker
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn, execFile } from 'node:child_process';
import { connectLanguageServer } from './ls-client.mjs';

export function getDefaultPaths(options = {}) {
  const homeDir = options.homeDir || os.homedir();
  const userPluginsDir = options.userPluginsDir || path.join(homeDir, '.gemini', 'config', 'plugins');
  const builtinPluginsDir = options.builtinPluginsDir || path.join(homeDir, '.gemini', 'antigravity', 'builtin', 'plugins');
  const configPath = options.configPath || path.join(homeDir, '.gemini', 'config', 'config.json');
  const managerSettingsPath = options.managerSettingsPath || path.join(homeDir, '.gemini', 'config', 'agy-plugins-mgr.json');
  return { homeDir, userPluginsDir, builtinPluginsDir, configPath, managerSettingsPath };
}

function safeWriteJsonSync(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2) + '\n', 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function acquireFileLock(targetPath, timeoutMs = 4000) {
  const lockPath = `${targetPath}.lock`;
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  const deadline = Date.now() + timeoutMs;
  while (true) {
    try {
      const fd = fs.openSync(lockPath, 'wx');
      fs.writeSync(fd, String(process.pid));
      fs.closeSync(fd);
      return {
        release() {
          try { fs.unlinkSync(lockPath); } catch {}
        }
      };
    } catch (err) {
      if (err.code !== 'EEXIST' || Date.now() >= deadline) {
        return { release() {} };
      }
      try {
        const st = fs.statSync(lockPath);
        if (Date.now() - st.mtimeMs > 15000) fs.unlinkSync(lockPath);
      } catch {}
      const end = Date.now() + 30;
      while (Date.now() < end) { /* brief spin */ }
    }
  }
}

export function readManagerSettings(options = {}) {
  const { managerSettingsPath } = getDefaultPaths(options);
  const defaults = {
    language: '',
    pinnedToSidebar: false,
    registryMode: 'official',
    customRegistryUrl: ''
  };
  try {
    if (!fs.existsSync(managerSettingsPath)) return defaults;
    const parsed = JSON.parse(fs.readFileSync(managerSettingsPath, 'utf8'));
    if (!parsed || typeof parsed !== 'object') return defaults;
    return {
      language: ['zh-CN', 'zh-TW', 'en'].includes(parsed.language) ? parsed.language : defaults.language,
      pinnedToSidebar: Boolean(parsed.pinnedToSidebar),
      registryMode: ['official', 'cn', 'custom'].includes(parsed.registryMode) ? parsed.registryMode : defaults.registryMode,
      customRegistryUrl: typeof parsed.customRegistryUrl === 'string' ? parsed.customRegistryUrl : ''
    };
  } catch {
    return defaults;
  }
}

export function writeManagerSettings(patch = {}, options = {}) {
  const { managerSettingsPath } = getDefaultPaths(options);
  const current = readManagerSettings(options);
  const next = {
    language: ['zh-CN', 'zh-TW', 'en'].includes(patch.language) ? patch.language : current.language,
    pinnedToSidebar: typeof patch.pinnedToSidebar === 'boolean' ? patch.pinnedToSidebar : current.pinnedToSidebar,
    registryMode: ['official', 'cn', 'custom'].includes(patch.registryMode) ? patch.registryMode : current.registryMode,
    customRegistryUrl: typeof patch.customRegistryUrl === 'string' ? patch.customRegistryUrl.trim() : current.customRegistryUrl
  };
  safeWriteJsonSync(managerSettingsPath, next);
  return next;
}

export function pluginUriToFsPath(rawPath) {
  if (!rawPath || typeof rawPath !== 'string') return '';
  const trimmed = rawPath.trim();
  if (!trimmed) return '';
  if (/^file:\/\//i.test(trimmed)) {
    try { return fileURLToPath(trimmed); } catch { return trimmed.replace(/^file:\/\/\/?/i, ''); }
  }
  return trimmed;
}

export function fsPathToPluginUri(fsPath) {
  if (!fsPath || typeof fsPath !== 'string') return '';
  try { return pathToFileURL(path.resolve(fsPath)).href; } catch { return String(fsPath); }
}

function extractPluginDirId(rawPath, fallbackName = '') {
  const fsPath = pluginUriToFsPath(rawPath);
  if (fsPath) {
    const parts = fsPath.replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean);
    if (parts.length > 0) return parts[parts.length - 1];
  }
  return typeof fallbackName === 'string' ? fallbackName.trim() : '';
}

export function isValidPluginDirId(dir) {
  if (typeof dir !== 'string') return false;
  const trimmed = dir.trim();
  if (!trimmed || trimmed.length > 160 || trimmed === '.' || trimmed === '..') return false;
  if (/[/\\:\u0000-\u001f\u007f]/.test(trimmed) || trimmed.includes('..')) return false;
  return true;
}

function isBuiltinPath(rawPath) {
  const s = String(rawPath || '').replace(/\\/g, '/').toLowerCase();
  return s.includes('/builtin/plugins/') || s.includes('/builtin/');
}

function realpathSafe(p) {
  try { return fs.realpathSync(p); } catch { return path.resolve(p); }
}

function isStrictChildPath(targetPath, rootDir) {
  if (!targetPath || !rootDir) return false;
  const rel = path.relative(realpathSafe(rootDir), realpathSafe(targetPath));
  return Boolean(rel && rel !== '.' && !rel.startsWith('..') && !path.isAbsolute(rel));
}

function stripJsonCommentsAndTrailingCommas(text) {
  let out = '';
  let inString = false;
  let escaped = false;
  let inLine = false;
  let inBlock = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inLine) { if (ch === '\n') { inLine = false; out += ch; } continue; }
    if (inBlock) { if (ch === '*' && next === '/') { inBlock = false; i++; } continue; }
    if (inString) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; out += ch; continue; }
    if (ch === '/' && next === '/') { inLine = true; i++; continue; }
    if (ch === '/' && next === '*') { inBlock = true; i++; continue; }
    out += ch;
  }
  return out.replace(/,\s*([}\]])/g, '$1');
}

function parseJsonLoose(raw) {
  const text = String(raw || '').replace(/^\uFEFF/, '').trim();
  if (!text) return {};
  try { return JSON.parse(text); } catch { return JSON.parse(stripJsonCommentsAndTrailingCommas(text)); }
}

function readConfigJson(configPath) {
  if (!fs.existsSync(configPath)) return { exists: false, data: {} };
  const raw = fs.readFileSync(configPath, 'utf8');
  if (!raw.trim()) return { exists: true, data: {} };
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Antigravity config.json has an invalid root structure');
  }
  return { exists: true, data: parsed };
}

function scanPluginComponentsFromFs(dirPath) {
  const skills = [];
  const agents = [];
  const rules = [];
  const mcpServers = [];
  const sidecars = [];
  let hasHooks = false;

  try {
    const skillsRoot = path.join(dirPath, 'skills');
    if (fs.existsSync(skillsRoot) && fs.statSync(skillsRoot).isDirectory()) {
      for (const e of fs.readdirSync(skillsRoot, { withFileTypes: true })) {
        if (e.isDirectory() && fs.existsSync(path.join(skillsRoot, e.name, 'SKILL.md'))) {
          skills.push(e.name);
        }
      }
    }
  } catch {}

  try {
    const agentsRoot = path.join(dirPath, 'agents');
    if (fs.existsSync(agentsRoot) && fs.statSync(agentsRoot).isDirectory()) {
      for (const e of fs.readdirSync(agentsRoot, { withFileTypes: true })) {
        if (e.isFile() && /\.md$/i.test(e.name)) agents.push(e.name.replace(/\.md$/i, ''));
      }
    }
  } catch {}

  try {
    const rulesRoot = path.join(dirPath, 'rules');
    if (fs.existsSync(rulesRoot) && fs.statSync(rulesRoot).isDirectory()) {
      for (const e of fs.readdirSync(rulesRoot, { withFileTypes: true })) {
        if (e.isFile() && /\.md$/i.test(e.name)) rules.push(e.name);
      }
    }
  } catch {}

  try {
    const hooksPath = path.join(dirPath, 'hooks.json');
    if (fs.existsSync(hooksPath) && fs.statSync(hooksPath).size > 2) hasHooks = true;
  } catch {}

  try {
    const mcpPath = path.join(dirPath, 'mcp_config.json');
    if (fs.existsSync(mcpPath)) {
      const mcpCfg = parseJsonLoose(fs.readFileSync(mcpPath, 'utf8'));
      const serversObj = mcpCfg?.mcpServers && typeof mcpCfg.mcpServers === 'object' ? mcpCfg.mcpServers : mcpCfg;
      for (const key of Object.keys(serversObj || {})) {
        if (key && key !== 'mcpServers') mcpServers.push(key);
      }
    }
  } catch {}

  try {
    const sidecarsRoot = path.join(dirPath, 'sidecars');
    if (fs.existsSync(sidecarsRoot) && fs.statSync(sidecarsRoot).isDirectory()) {
      for (const e of fs.readdirSync(sidecarsRoot, { withFileTypes: true })) {
        if (e.isDirectory() && fs.existsSync(path.join(sidecarsRoot, e.name, 'sidecar.json'))) {
          sidecars.push(e.name);
        }
      }
    }
  } catch {}

  return { skills, agents, rules, hasHooks, mcpServers, sidecars };
}

function normalizeLsPlugin(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const rawPath = typeof raw.path === 'string' ? raw.path : '';
  const fsPath = pluginUriToFsPath(rawPath);
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  const dir = extractPluginDirId(rawPath, name);
  if (!dir) return null;
  const displayName = (typeof raw.displayName === 'string' && raw.displayName.trim()) ? raw.displayName.trim() : (name || dir);
  const isBuiltin = Boolean(raw.isBuiltin) || isBuiltinPath(rawPath);
  const disabled = raw.disabled === true;

  const skills = Array.isArray(raw.skills) ? raw.skills.map((s) => (typeof s === 'string' ? s : (s?.name || ''))).filter(Boolean) : [];
  const agents = Array.isArray(raw.agents) ? raw.agents.map((a) => (typeof a === 'string' ? a : (a?.agent?.name || a?.name || ''))).filter(Boolean) : [];
  const rules = Array.isArray(raw.rules) ? raw.rules.map((r) => {
    if (typeof r === 'string') return path.basename(r);
    const p = r?.absolutePath || r?.path || r?.name || '';
    return p ? path.basename(p) : '';
  }).filter(Boolean) : [];
  const mcpServers = Array.isArray(raw.mcpServers) ? raw.mcpServers.map((m) => (typeof m === 'string' ? m : (m?.name || ''))).filter(Boolean) : [];
  const sidecars = Array.isArray(raw.sidecars) ? raw.sidecars.map((sc) => (typeof sc === 'string' ? sc : (sc?.name || sc?.displayName || sc?.display_name || ''))).filter(Boolean) : [];
  const hasHooks = typeof raw.hooksJson === 'string'
    ? raw.hooksJson.trim().length > 2
    : Boolean(raw.hooks && Object.keys(raw.hooks).length > 0);

  return {
    dir,
    name: name || dir,
    displayName,
    version: typeof raw.version === 'string' && raw.version.trim() ? raw.version.trim() : null,
    description: typeof raw.description === 'string' ? raw.description.trim() : '',
    path: rawPath || fsPathToPluginUri(fsPath),
    fsPath,
    isBuiltin,
    isSelf: dir === 'agy-plugins-mgr',
    isGlobal: raw.isGlobal !== false,
    enabled: !disabled,
    disabled,
    forceDisabled: Boolean(raw.forceDisabled),
    components: { skills, agents, rules, hasHooks, mcpServers, sidecars }
  };
}

function sortPlugins(list) {
  return [...list].sort((a, b) => {
    if (a.isBuiltin !== b.isBuiltin) return a.isBuiltin ? 1 : -1;
    return String(a.displayName || a.name || a.dir).localeCompare(String(b.displayName || b.name || b.dir));
  });
}

function buildSummary(plugins) {
  const total = plugins.length;
  const enabledCount = plugins.filter((p) => p.enabled).length;
  const builtinCount = plugins.filter((p) => p.isBuiltin).length;
  return { total, enabledCount, disabledCount: total - enabledCount, userCount: total - builtinCount, builtinCount };
}

export function scanPluginsFromFilesystem(options = {}) {
  const { userPluginsDir, builtinPluginsDir, configPath } = getDefaultPaths(options);
  let configPlugins = {};
  try {
    const cfg = readConfigJson(configPath);
    if (cfg.data?.plugins && typeof cfg.data.plugins === 'object') configPlugins = cfg.data.plugins;
  } catch {}

  const out = [];
  const seen = new Set();

  const scanRoot = (rootDir, isBuiltin) => {
    if (!rootDir || !fs.existsSync(rootDir)) return;
    let entries = [];
    try { entries = fs.readdirSync(rootDir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (!entry.isDirectory() || !isValidPluginDirId(entry.name)) continue;
      const dir = entry.name;
      const key = `${isBuiltin ? 'b' : 'u'}:${dir}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const fullDir = path.join(rootDir, dir);
      let manifest = {};
      const manifestPath = path.join(fullDir, 'plugin.json');
      if (fs.existsSync(manifestPath)) {
        try { manifest = parseJsonLoose(fs.readFileSync(manifestPath, 'utf8')); } catch {}
      }
      const cfgEntry = configPlugins[dir];
      const enabled = typeof cfgEntry?.enabled === 'boolean' ? cfgEntry.enabled : manifest.disabled !== true;
      const name = (typeof manifest.name === 'string' && manifest.name.trim()) ? manifest.name.trim() : dir;
      const displayName = (typeof manifest.displayName === 'string' && manifest.displayName.trim()) ? manifest.displayName.trim() : name;

      out.push({
        dir,
        name,
        displayName,
        version: typeof manifest.version === 'string' && manifest.version.trim() ? manifest.version.trim() : null,
        description: typeof manifest.description === 'string' ? manifest.description.trim() : '',
        path: fsPathToPluginUri(fullDir),
        fsPath: fullDir,
        isBuiltin,
        isSelf: dir === 'agy-plugins-mgr',
        isGlobal: true,
        enabled,
        disabled: !enabled,
        forceDisabled: false,
        components: scanPluginComponentsFromFs(fullDir)
      });
    }
  };

  scanRoot(userPluginsDir, false);
  scanRoot(builtinPluginsDir, true);
  return sortPlugins(out);
}

function getDesktopContextViewerStateDir(options = {}) {
  const homeDir = options.homeDir || os.homedir();
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(homeDir, 'AppData', 'Local');
    return path.join(localAppData, 'AntigravityContextMeter');
  }
  if (process.platform === 'darwin') {
    return path.join(homeDir, 'Library', 'Application Support', 'AntigravityContextMeter');
  }
  return path.join(homeDir, '.config', 'AntigravityContextMeter');
}

function detectDesktopExtensions(options = {}) {
  const out = [];
  try {
    const stateDir = getDesktopContextViewerStateDir(options);
    const installPath = path.join(stateDir, 'installation.json');
    const modulesPath = path.join(stateDir, 'modules.json');
    if (!fs.existsSync(installPath) && !fs.existsSync(modulesPath)) return out;

    let installData = {};
    let modulesData = {};
    try { if (fs.existsSync(installPath)) installData = JSON.parse(fs.readFileSync(installPath, 'utf8')) || {}; } catch {}
    try { if (fs.existsSync(modulesPath)) modulesData = JSON.parse(fs.readFileSync(modulesPath, 'utf8')) || {}; } catch {}

    const installerDir = typeof installData.installerDir === 'string' && fs.existsSync(installData.installerDir)
      ? installData.installerDir
      : stateDir;
    const installedAtMs = installData.installedAt ? Date.parse(installData.installedAt) : 0;
    const restoredAtMs = installData.restoredAt ? Date.parse(installData.restoredAt) : 0;
    const asarPatched = Boolean(installedAtMs > 0 && (!restoredAtMs || installedAtMs > restoredAtMs));
    const meterEnabled = modulesData?.modules?.meter?.enabled !== false;
    const enabled = asarPatched && meterEnabled;

    out.push({
      dir: 'antigravity-context-viewer',
      name: 'antigravity-context-viewer',
      displayName: 'Antigravity Context Viewer',
      version: typeof installData.meterVersion === 'string' ? installData.meterVersion : '',
      description: 'Antigravity 对话上下文、生成速度与 Token 用量看板',
      path: fsPathToPluginUri(installerDir),
      fsPath: installerDir,
      isBuiltin: false,
      isDesktopExtension: true,
      isSelf: false,
      isGlobal: true,
      enabled,
      disabled: !enabled,
      forceDisabled: false,
      components: {
        skills: [],
        agents: [],
        rules: [],
        hasHooks: false,
        mcpServers: [],
        sidecars: []
      },
      desktopMeta: {
        stateDir,
        installerDir,
        cliPath: typeof installData.cliPath === 'string' ? installData.cliPath : '',
        asarPatched
      }
    });
  } catch {}
  return out;
}

function mergeDesktopExtensions(plugins, options = {}) {
  const existingDirs = new Set(plugins.map((p) => p.dir));
  const extras = detectDesktopExtensions(options).filter((p) => !existingDirs.has(p.dir));
  return sortPlugins([...plugins, ...extras]);
}

async function resolveLsClient(options = {}) {
  if (options?.lsClient && typeof options.lsClient.call === 'function') return options.lsClient;
  return await connectLanguageServer(options);
}

export async function listPlugins(options = {}) {
  let lsError = null;
  if (options.forceFilesystemFallback !== true) {
    try {
      const client = await resolveLsClient(options);
      const res = await client.call('GetAllPlugins', { workspaceUris: options.workspaceUris || [] });
      const rawList = Array.isArray(res?.plugins) ? res.plugins : [];
      const plugins = mergeDesktopExtensions(rawList.map(normalizeLsPlugin).filter(Boolean), options);
      return { ok: true, source: 'language-server', liveAvailable: true, plugins, summary: buildSummary(plugins) };
    } catch (err) {
      lsError = err?.message || String(err);
    }
  }
  const plugins = mergeDesktopExtensions(scanPluginsFromFilesystem(options), options);
  return { ok: true, source: 'filesystem-fallback', liveAvailable: false, lsError, plugins, summary: buildSummary(plugins) };
}

function updateConfigPluginEnabled(dir, enabled, options = {}) {
  const { configPath } = getDefaultPaths(options);
  const lock = acquireFileLock(configPath);
  try {
    const { data } = readConfigJson(configPath);
    const next = { ...data };
    const existing = (next.plugins && typeof next.plugins === 'object' && !Array.isArray(next.plugins)) ? { ...next.plugins } : {};
    const prev = (existing[dir] && typeof existing[dir] === 'object' && !Array.isArray(existing[dir])) ? { ...existing[dir] } : {};
    existing[dir] = { ...prev, enabled: Boolean(enabled) };
    next.plugins = existing;
    safeWriteJsonSync(configPath, next);
  } finally {
    lock.release();
  }
}

function removeConfigPluginEntry(dir, options = {}) {
  const { configPath } = getDefaultPaths(options);
  if (!fs.existsSync(configPath)) return;
  const lock = acquireFileLock(configPath);
  try {
    const { data } = readConfigJson(configPath);
    if (!data.plugins || typeof data.plugins !== 'object' || !(dir in data.plugins)) return;
    const next = { ...data, plugins: { ...data.plugins } };
    delete next.plugins[dir];
    safeWriteJsonSync(configPath, next);
  } finally {
    lock.release();
  }
}

function setDesktopMeterEnabled(enabled, options = {}) {
  const stateDir = getDesktopContextViewerStateDir(options);
  const modulesPath = path.join(stateDir, 'modules.json');
  const lock = acquireFileLock(modulesPath);
  try {
    let data = {};
    try { if (fs.existsSync(modulesPath)) data = JSON.parse(fs.readFileSync(modulesPath, 'utf8')) || {}; } catch {}
    const next = {
      ...data,
      modules: {
        ...(data.modules && typeof data.modules === 'object' ? data.modules : {}),
        meter: {
          ...(data.modules?.meter && typeof data.modules.meter === 'object' ? data.modules.meter : {}),
          enabled: Boolean(enabled)
        }
      }
    };
    safeWriteJsonSync(modulesPath, next);
  } finally {
    lock.release();
  }
}

export async function setPluginEnabled(dir, enabled, options = {}) {
  if (!isValidPluginDirId(dir)) return { ok: false, error: 'Invalid plugin directory id' };
  const cleanDir = dir.trim();
  const targetEnabled = Boolean(enabled);
  if (cleanDir === 'agy-plugins-mgr' && !targetEnabled && options.allowSelfDisable !== true) {
    return { ok: false, dir: cleanDir, error: '插件管理器不能在界面内停用自身，如需移除请运行卸载脚本。' };
  }
  if (cleanDir === 'antigravity-context-viewer') {
    const currentList = await listPlugins(options);
    const currentPlugin = currentList.plugins.find((p) => p.dir === cleanDir) || null;
    if (targetEnabled && currentPlugin && !currentPlugin.desktopMeta?.asarPatched) {
      const cliPath = currentPlugin.desktopMeta?.cliPath || '';
      const exists = typeof options.existsSync === 'function' ? options.existsSync : fs.existsSync;
      const canAutoInject = Boolean(cliPath && exists(cliPath));
      return {
        ok: true,
        dir: cleanDir,
        enabled: false,
        applied: false,
        hotApplied: false,
        restartRequired: canAutoInject,
        actionRequired: 'reinstall-asar',
        canAutoInject,
        prepareAction: canAutoInject ? { type: 'reinstall-desktop-extension', dir: cleanDir } : null,
        installCmd: `node "${cliPath || 'cli.js'}" install`,
        source: currentList.source,
        plugin: currentPlugin,
        plugins: currentList.plugins,
        summary: currentList.summary
      };
    }

    setDesktopMeterEnabled(targetEnabled, options);
    const refreshed = await listPlugins(options);
    const updatedPlugin = refreshed.plugins.find((p) => p.dir === cleanDir) || null;
    return {
      ok: true,
      dir: cleanDir,
      enabled: targetEnabled,
      applied: true,
      hotApplied: false,
      restartRequired: true,
      restartRecommended: false,
      source: refreshed.source,
      plugin: updatedPlugin,
      plugins: refreshed.plugins,
      summary: refreshed.summary
    };
  }
  let lsError = null;

  if (options.forceFilesystemFallback !== true) {
    try {
      const client = await resolveLsClient(options);
      await client.call('JetboxWriteState', {
        userConfig: { plugins: { [cleanDir]: { enabled: targetEnabled } } }
      });
      const refreshed = await listPlugins({ ...options, lsClient: client });
      const updatedPlugin = refreshed.plugins.find((p) => p.dir === cleanDir) || null;
      const hasSidecars = Boolean(updatedPlugin?.components?.sidecars?.length);
      const hasMcp = Boolean(updatedPlugin?.components?.mcpServers?.length);
      return {
        ok: true,
        dir: cleanDir,
        enabled: targetEnabled,
        hotApplied: true,
        restartRequired: false,
        restartRecommended: (hasSidecars && cleanDir !== 'agy-powertools') || hasMcp,
        source: 'language-server',
        plugin: updatedPlugin,
        plugins: refreshed.plugins,
        summary: refreshed.summary
      };
    } catch (err) {
      lsError = err?.message || String(err);
    }
  }

  try {
    updateConfigPluginEnabled(cleanDir, targetEnabled, options);
    const plugins = mergeDesktopExtensions(scanPluginsFromFilesystem(options), options);
    const updatedPlugin = plugins.find((p) => p.dir === cleanDir) || null;
    return {
      ok: true,
      dir: cleanDir,
      enabled: targetEnabled,
      applied: true,
      hotApplied: false,
      restartRequired: true,
      source: 'config-fallback',
      lsError,
      plugin: updatedPlugin,
      plugins,
      summary: buildSummary(plugins)
    };
  } catch (err) {
    return { ok: false, dir: cleanDir, error: err?.message || String(err), lsError };
  }
}

export async function deleteUserPlugin(payload = {}, options = {}) {
  const dir = typeof payload?.dir === 'string' ? payload.dir.trim() : '';
  const rawPath = typeof payload?.path === 'string' ? payload.path.trim() : '';
  const rawFsPath = typeof payload?.fsPath === 'string' ? payload.fsPath.trim() : '';
  const name = typeof payload?.name === 'string' ? payload.name.trim() : dir;
  const description = typeof payload?.description === 'string' ? payload.description : '';

  if (payload?.isBuiltin === true || isBuiltinPath(rawPath) || isBuiltinPath(rawFsPath)) {
    return { ok: false, error: 'Built-in plugins cannot be uninstalled; disable them instead.' };
  }
  if (dir === 'agy-plugins-mgr' && options.allowSelfDelete !== true) {
    return { ok: false, error: '插件管理器不能在界面内卸载自身，请使用底部的「卸载组件」功能。' };
  }
  if (dir === 'antigravity-context-viewer') {
    return { ok: false, error: '桌面端增强组件请通过其 CLI 卸载（如 node cli.js restore）。' };
  }
  if (!isValidPluginDirId(dir)) return { ok: false, error: 'Invalid plugin directory id' };

  const { userPluginsDir } = getDefaultPaths(options);
  const candidateFsPath = rawFsPath || pluginUriToFsPath(rawPath) || path.join(userPluginsDir, dir);
  const pluginUri = rawPath || fsPathToPluginUri(candidateFsPath);

  let lsError = null;
  if (options.forceFilesystemFallback !== true) {
    try {
      const client = await resolveLsClient(options);
      await client.call('UpdateCustomization', {
        path: pluginUri,
        operation: 2,
        customization: { case: 'plugin', value: { name: name || dir, description } }
      });
      const refreshed = await listPlugins({ ...options, lsClient: client });
      return { ok: true, dir, hotApplied: true, restartRequired: false, source: 'language-server', plugins: refreshed.plugins, summary: refreshed.summary };
    } catch (err) {
      lsError = err?.message || String(err);
    }
  }

  try {
    if (!fs.existsSync(userPluginsDir) || !isStrictChildPath(candidateFsPath, userPluginsDir)) {
      return { ok: false, error: 'Refused to delete path outside user plugins directory', lsError };
    }
    const realTarget = realpathSafe(candidateFsPath);
    if (!fs.existsSync(realTarget)) return { ok: false, error: 'Plugin directory does not exist', lsError };
    fs.rmSync(realTarget, { recursive: true, force: true });
    try { removeConfigPluginEntry(dir, options); } catch {}
    const plugins = scanPluginsFromFilesystem(options);
    return { ok: true, dir, hotApplied: false, restartRequired: true, source: 'config-fallback', lsError, plugins, summary: buildSummary(plugins) };
  } catch (err) {
    return { ok: false, dir, error: err?.message || String(err), lsError };
  }
}

export async function openPluginDirectory(rawTargetPath, options = {}) {
  try {
    const { userPluginsDir, builtinPluginsDir } = getDefaultPaths(options);
    const fsPath = pluginUriToFsPath(rawTargetPath);
    if (!fsPath) throw new Error('Empty plugin path');
    const absTarget = path.resolve(fsPath);
    if (!fs.existsSync(absTarget) || !fs.statSync(absTarget).isDirectory()) {
      throw new Error(`Plugin directory not found: ${absTarget}`);
    }
    const inUser = fs.existsSync(userPluginsDir) && isStrictChildPath(absTarget, userPluginsDir);
    const inBuiltin = fs.existsSync(builtinPluginsDir) && isStrictChildPath(absTarget, builtinPluginsDir);
    const desktopDirs = detectDesktopExtensions(options)
      .flatMap((d) => [d.desktopMeta?.installerDir, d.desktopMeta?.stateDir])
      .filter(Boolean)
      .map((p) => realpathSafe(p));
    const inDesktop = desktopDirs.some((root) => realpathSafe(absTarget) === root || isStrictChildPath(absTarget, root));
    if (!inUser && !inBuiltin && !inDesktop) {
      throw new Error('Refused to open directory outside Antigravity plugin roots');
    }
    const realTarget = realpathSafe(absTarget);
    const platform = options.platform || process.platform;
    const cmd = platform === 'win32' ? 'explorer.exe' : (platform === 'darwin' ? 'open' : 'xdg-open');
    const child = spawn(cmd, [realTarget], { detached: true, stdio: 'ignore' });
    child?.unref?.();
    return { ok: true, fsPath: realTarget };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}

function execFileAsync(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { windowsHide: true, maxBuffer: 8 * 1024 * 1024, ...opts }, (err, stdout, stderr) => {
      if (err) {
        const detail = String(stderr || stdout || err.message || '').trim();
        const wrapped = new Error(detail || `${cmd} failed`);
        wrapped.code = err.code;
        reject(wrapped);
        return;
      }
      resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

export async function pickLocalDirectory() {
  try {
    if (process.platform === 'win32') {
      const psScript = [
        'Add-Type -AssemblyName System.Windows.Forms',
        '$dlg = New-Object System.Windows.Forms.FolderBrowserDialog',
        '$dlg.Description = "Select Antigravity Plugin Folder"',
        '$dlg.ShowNewFolderButton = $false',
        'if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dlg.SelectedPath }'
      ].join('; ');
      const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-STA', '-Command', psScript], { timeout: 120000 });
      const selected = stdout.trim();
      return selected ? { ok: true, path: selected } : { ok: true, canceled: true, path: '' };
    }
    if (process.platform === 'darwin') {
      const { stdout } = await execFileAsync('osascript', ['-e', 'POSIX path of (choose folder with prompt "Select Antigravity Plugin Folder")'], { timeout: 120000 });
      const selected = stdout.trim().replace(/\/+$/, '');
      return selected ? { ok: true, path: selected } : { ok: true, canceled: true, path: '' };
    }
    const { stdout } = await execFileAsync('zenity', ['--file-selection', '--directory', '--title=Select Antigravity Plugin Folder'], { timeout: 120000 });
    const selected = stdout.trim();
    return selected ? { ok: true, path: selected } : { ok: true, canceled: true, path: '' };
  } catch (err) {
    return { ok: false, canceled: true, error: err?.message || 'Folder selection canceled' };
  }
}

function fetchBufferWithRedirects(rawUrl, options = {}) {
  const timeoutMs = options.timeoutMs || 30000;
  const maxBytes = options.maxBytes || 50 * 1024 * 1024;
  const maxRedirects = options.maxRedirects || 5;
  return new Promise((resolve, reject) => {
    const attempt = (targetUrl, depth) => {
      let parsed;
      try { parsed = new URL(targetUrl); } catch { return reject(new Error(`Invalid URL: ${targetUrl}`)); }
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return reject(new Error(`Unsupported protocol: ${parsed.protocol}`));
      const mod = parsed.protocol === 'https:' ? https : http;
      const req = mod.get(parsed, {
        headers: { 'User-Agent': 'agy-plugins-mgr/1.0', Accept: options.accept || '*/*', ...(options.headers || {}) }
      }, (res) => {
        const status = res.statusCode || 0;
        if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
          res.resume();
          if (depth >= maxRedirects) return reject(new Error('Too many redirects'));
          return attempt(new URL(res.headers.location, parsed).href, depth + 1);
        }
        if (status < 200 || status >= 300) {
          res.resume();
          return reject(new Error(`Remote request failed (HTTP ${status}): ${parsed.hostname}`));
        }
        const chunks = [];
        let total = 0;
        res.on('data', (chunk) => {
          total += chunk.length;
          if (total > maxBytes) { req.destroy(); reject(new Error('Package exceeds 50MB safety limit')); return; }
          chunks.push(chunk);
        });
        res.on('end', () => resolve(Buffer.concat(chunks)));
        res.on('error', reject);
      });
      req.setTimeout(timeoutMs, () => { req.destroy(); reject(new Error('Network request timeout')); });
      req.on('error', reject);
    };
    attempt(rawUrl, 0);
  });
}

function stripQuotes(raw) {
  const s = String(raw || '').trim();
  return ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) ? s.slice(1, -1).trim() : s;
}

export function classifyInstallSource(rawSource) {
  const cleaned = stripQuotes(rawSource);
  if (!cleaned) throw new Error('Please enter an npm package name, Git URL, archive, or local folder path');

  let localCandidate = /^file:\/\//i.test(cleaned) ? pluginUriToFsPath(cleaned) : cleaned;
  const looksLocal = /^[a-zA-Z]:[\\/]/.test(localCandidate) || localCandidate.startsWith('\\\\') || localCandidate.startsWith('/') || /^\.{1,2}[\\/]/.test(localCandidate) || /^file:\/\//i.test(cleaned);
  if (looksLocal || fs.existsSync(localCandidate)) {
    const absPath = path.resolve(localCandidate);
    if (!fs.existsSync(absPath)) throw new Error(`Local path not found: ${absPath}`);
    const st = fs.statSync(absPath);
    if (st.isDirectory()) return { type: 'local-dir', target: absPath, suggestedName: path.basename(absPath) };
    if (st.isFile() && /\.(zip|tgz|tar\.gz)$/i.test(absPath)) {
      return { type: 'local-archive', target: absPath, suggestedName: path.basename(absPath).replace(/\.(tar\.gz|tgz|zip)$/i, '') };
    }
    throw new Error('Only local directories or .zip / .tgz / .tar.gz archives are supported');
  }

  if (/^https?:\/\/.+\.(zip|tgz|tar\.gz)(?:\?.*)?$/i.test(cleaned)) {
    const urlPath = new URL(cleaned).pathname;
    const base = path.basename(urlPath).replace(/\.(tar\.gz|tgz|zip)$/i, '') || 'plugin';
    return { type: 'remote-archive', url: cleaned, ext: urlPath.toLowerCase().endsWith('.zip') ? '.zip' : '.tgz', suggestedName: base };
  }

  if (/^(https?:\/\/|ssh:\/\/|git@)/i.test(cleaned) || /\.git$/i.test(cleaned)) {
    const repoBase = cleaned.replace(/[\\/]+$/, '').replace(/\.git$/i, '').split(/[/:]/).filter(Boolean).pop() || 'plugin';
    return { type: 'git', url: cleaned, suggestedName: repoBase };
  }

  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(cleaned)) {
    return { type: 'git', url: `https://github.com/${cleaned}.git`, suggestedName: cleaned.split('/')[1] };
  }

  const npmMatch = cleaned.match(/^((?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*)(?:@([A-Za-z0-9._+-]+))?$/i);
  if (npmMatch) {
    const pkgName = npmMatch[1];
    return { type: 'npm', pkgName, versionSpec: npmMatch[2] || 'latest', suggestedName: pkgName.includes('/') ? pkgName.split('/')[1] : pkgName };
  }

  throw new Error('Unrecognized plugin source format');
}

function hasValidPluginStructure(dirPath) {
  if (!dirPath || !fs.existsSync(dirPath)) return false;
  return ['plugin.json', 'mcp_config.json', 'hooks.json', 'skills', 'agents', 'rules', 'sidecars']
    .some((m) => fs.existsSync(path.join(dirPath, m)));
}

function resolvePluginRootDir(extractedDir, depth = 0) {
  if (hasValidPluginStructure(extractedDir)) return extractedDir;
  if (depth >= 2) return null;
  let entries = [];
  try {
    entries = fs.readdirSync(extractedDir, { withFileTypes: true }).filter((e) => !e.name.startsWith('.') && e.name !== '__MACOSX');
  } catch { return null; }
  const dirs = entries.filter((e) => e.isDirectory());
  if (dirs.length === 1 && entries.length === 1) {
    return resolvePluginRootDir(path.join(extractedDir, dirs[0].name), depth + 1);
  }
  return null;
}

function sanitizePluginDirId(rawName) {
  const cleaned = String(rawName || '').trim().replace(/^@[^/]+\//, '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/\.{2,}/g, '-').replace(/^[.-]+|[.-]+$/g, '').slice(0, 100);
  if (!isValidPluginDirId(cleaned)) throw new Error(`Cannot derive valid plugin id from: ${rawName}`);
  return cleaned;
}

function derivePluginDirId(pluginRoot, fallbackName = '') {
  const manifestPath = path.join(pluginRoot, 'plugin.json');
  if (fs.existsSync(manifestPath)) {
    try {
      const m = parseJsonLoose(fs.readFileSync(manifestPath, 'utf8'));
      if (typeof m?.name === 'string' && m.name.trim()) return sanitizePluginDirId(m.name);
    } catch {}
  }
  return sanitizePluginDirId(fallbackName || path.basename(pluginRoot));
}

async function extractArchiveToDir(archivePath, destDir) {
  const lower = archivePath.toLowerCase();
  fs.mkdirSync(destDir, { recursive: true });
  if (lower.endsWith('.tgz') || lower.endsWith('.tar.gz')) {
    await execFileAsync('tar', ['-xzf', archivePath, '-C', destDir], { timeout: 30000 });
    return;
  }
  if (lower.endsWith('.zip')) {
    if (process.platform === 'win32') {
      try {
        await execFileAsync('tar', ['-xf', archivePath, '-C', destDir], { timeout: 30000 });
        return;
      } catch {
        const src = archivePath.replace(/'/g, "''");
        const dst = destDir.replace(/'/g, "''");
        await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Expand-Archive -LiteralPath '${src}' -DestinationPath '${dst}' -Force`], { timeout: 45000 });
        return;
      }
    }
    try { await execFileAsync('unzip', ['-q', archivePath, '-d', destDir], { timeout: 30000 }); }
    catch { await execFileAsync('tar', ['-xf', archivePath, '-C', destDir], { timeout: 30000 }); }
    return;
  }
  throw new Error('Unsupported archive format');
}

function readNpmrcAuthHeader(registryBase, options = {}) {
  try {
    const npmrcPath = options.npmrcPath || path.join(options.homeDir || os.homedir(), '.npmrc');
    if (!fs.existsSync(npmrcPath)) return null;
    const parsed = new URL(registryBase);
    const hostKey = `//${parsed.host}${parsed.pathname.replace(/\/+$/, '')}/:_authToken=`;
    const hostOnlyKey = `//${parsed.host}/:_authToken=`;
    for (const rawLine of fs.readFileSync(npmrcPath, 'utf8').split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#') || line.startsWith(';')) continue;
      let token = '';
      if (line.startsWith(hostKey)) token = line.slice(hostKey.length).trim();
      else if (line.startsWith(hostOnlyKey)) token = line.slice(hostOnlyKey.length).trim();
      token = stripQuotes(token);
      if (token) return { Authorization: `Bearer ${token}` };
    }
  } catch {}
  return null;
}

export async function installPluginFromSource(payload = {}, options = {}) {
  const rawSource = typeof payload?.source === 'string' ? payload.source : '';
  const registryMode = ['official', 'cn', 'custom'].includes(payload?.registryMode) ? payload.registryMode : 'official';
  const customRegistryUrl = typeof payload?.customRegistryUrl === 'string' ? payload.customRegistryUrl.trim().replace(/\/+$/, '') : '';
  const { userPluginsDir } = getDefaultPaths(options);

  let classified;
  try { classified = classifyInstallSource(rawSource); }
  catch (err) { return { ok: false, error: err?.message || String(err) }; }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-pm-install-'));
  try {
    let stagedDir = '';
    if (classified.type === 'local-dir') {
      stagedDir = classified.target;
    } else if (classified.type === 'local-archive') {
      stagedDir = path.join(tmpRoot, 'archive');
      await extractArchiveToDir(classified.target, stagedDir);
    } else if (classified.type === 'remote-archive') {
      const dlPath = path.join(tmpRoot, `download${classified.ext}`);
      fs.writeFileSync(dlPath, await fetchBufferWithRedirects(classified.url));
      stagedDir = path.join(tmpRoot, 'archive');
      await extractArchiveToDir(dlPath, stagedDir);
    } else if (classified.type === 'git') {
      stagedDir = path.join(tmpRoot, 'repo');
      const candidates = [];
      if (registryMode === 'cn' && /^https:\/\/github\.com\//i.test(classified.url)) {
        candidates.push(`https://gh-proxy.com/${classified.url}`);
      }
      candidates.push(classified.url);
      let lastErr = null;
      for (const url of candidates) {
        try {
          fs.rmSync(stagedDir, { recursive: true, force: true });
          await execFileAsync('git', ['clone', '--depth', '1', '--single-branch', url, stagedDir], { timeout: 45000 });
          lastErr = null;
          break;
        } catch (err) { lastErr = err; }
      }
      if (lastErr) throw new Error(`Git clone failed: ${lastErr.message}`);
    } else if (classified.type === 'npm') {
      let registryBase = registryMode === 'cn' ? 'https://registry.npmmirror.com' : 'https://registry.npmjs.org';
      if (registryMode === 'custom') {
        if (!/^https?:\/\//i.test(customRegistryUrl)) throw new Error('Custom registry URL must start with http:// or https://');
        registryBase = customRegistryUrl;
      }
      const authHeaders = readNpmrcAuthHeader(registryBase, options) || {};
      const metaUrl = `${registryBase}/${encodeURIComponent(classified.pkgName).replace(/%2F/gi, '/')}`;
      const meta = JSON.parse((await fetchBufferWithRedirects(metaUrl, { accept: 'application/json', headers: authHeaders })).toString('utf8'));
      const resolvedVer = (meta['dist-tags'] && meta['dist-tags'][classified.versionSpec]) || classified.versionSpec;
      const tarballUrl = meta.versions?.[resolvedVer]?.dist?.tarball;
      if (!tarballUrl) throw new Error(`npm version not found: ${classified.pkgName}@${classified.versionSpec}`);
      const tgzPath = path.join(tmpRoot, 'package.tgz');
      fs.writeFileSync(tgzPath, await fetchBufferWithRedirects(tarballUrl, { headers: authHeaders }));
      stagedDir = path.join(tmpRoot, 'extracted');
      await extractArchiveToDir(tgzPath, stagedDir);
    }

    const pluginRoot = resolvePluginRootDir(stagedDir);
    if (!pluginRoot) {
      return { ok: false, error: 'Not a valid Antigravity plugin (missing plugin.json or skills/agents/rules/mcp_config.json/hooks.json/sidecars)' };
    }

    const dirId = derivePluginDirId(pluginRoot, classified.suggestedName);
    fs.mkdirSync(userPluginsDir, { recursive: true });
    const targetDir = path.join(userPluginsDir, dirId);
    if (!isStrictChildPath(targetDir, userPluginsDir)) return { ok: false, error: 'Target path outside user plugins directory' };
    if (fs.existsSync(targetDir)) return { ok: false, error: `Plugin "${dirId}" already exists. Uninstall it first before reinstalling.` };

    fs.cpSync(pluginRoot, targetDir, {
      recursive: true,
      filter: (srcPath) => path.basename(srcPath) !== '.git'
    });

    const toggleRes = await setPluginEnabled(dirId, true, options);
    const recognizedLive = Boolean(toggleRes?.ok && toggleRes?.hotApplied && Array.isArray(toggleRes.plugins) && toggleRes.plugins.some((p) => p.dir === dirId));
    const finalPlugins = recognizedLive ? toggleRes.plugins : scanPluginsFromFilesystem(options);

    return {
      ok: true,
      dir: dirId,
      fsPath: targetDir,
      sourceType: classified.type,
      hotApplied: recognizedLive,
      restartRequired: !recognizedLive,
      plugins: finalPlugins,
      summary: buildSummary(finalPlugins)
    };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  } finally {
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch {}
  }
}

export function resolveAntigravityExecutable(options = {}) {
  const platform = options.platform || process.platform;
  const execPath = String(options.execPath || process.execPath || '').trim();
  const homeDir = options.homeDir || os.homedir();
  const exists = typeof options.existsSync === 'function' ? options.existsSync : fs.existsSync;

  if (platform === 'win32') {
    const candidates = [];
    if (execPath && /antigravity\.exe$/i.test(path.basename(execPath))) candidates.push(execPath);
    const localAppData = process.env.LOCALAPPDATA || path.join(homeDir, 'AppData', 'Local');
    const programFiles = process.env.PROGRAMFILES || 'C:\\Program Files';
    candidates.push(
      path.join(localAppData, 'Programs', 'Antigravity', 'Antigravity.exe'),
      path.join(programFiles, 'Antigravity', 'Antigravity.exe')
    );
    for (const c of candidates) {
      if (c && exists(c)) return c;
    }
    return '';
  }

  if (platform === 'darwin') {
    const candidates = [];
    const appMatch = execPath.match(/^(.*?Antigravity\.app)(?:\/|$)/i);
    if (appMatch && appMatch[1]) candidates.push(appMatch[1]);
    candidates.push('/Applications/Antigravity.app', path.join(homeDir, 'Applications', 'Antigravity.app'));
    for (const c of candidates) {
      if (c && exists(c)) return c;
    }
    return '';
  }

  const candidates = [];
  if (execPath && /antigravity/i.test(path.basename(execPath))) candidates.push(execPath);
  candidates.push('/usr/bin/antigravity', '/opt/Antigravity/antigravity');
  for (const c of candidates) {
    if (c && exists(c)) return c;
  }
  return '';
}

function resolveDesktopPrepareAction(prepareAction, options = {}) {
  if (!prepareAction || typeof prepareAction !== 'object') return null;
  if (prepareAction.type !== 'reinstall-desktop-extension' || prepareAction.dir !== 'antigravity-context-viewer') {
    throw new Error('Unsupported prepareAction');
  }
  const exists = typeof options.existsSync === 'function' ? options.existsSync : fs.existsSync;
  const ext = detectDesktopExtensions(options).find((d) => d.dir === prepareAction.dir);
  const cliPath = ext?.desktopMeta?.cliPath || '';
  const stateDir = ext?.desktopMeta?.stateDir || getDesktopContextViewerStateDir(options);
  if (!cliPath || !exists(cliPath)) {
    throw new Error('Desktop extension installer CLI not found on disk');
  }
  return { dir: prepareAction.dir, cliPath, stateDir };
}

export async function restartAntigravity(options = {}) {
  const platform = options.platform || process.platform;
  const targetPath = resolveAntigravityExecutable(options);
  if (!targetPath) {
    return { ok: false, error: 'Could not locate Antigravity executable for automatic restart.' };
  }

  let resolvedPrepare = null;
  if (options.prepareAction) {
    try {
      resolvedPrepare = resolveDesktopPrepareAction(options.prepareAction, options);
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  }

  if (options.dryRun === true) {
    return { ok: true, dryRun: true, platform, targetPath, prepareAction: resolvedPrepare || null };
  }

  if (resolvedPrepare) {
    setDesktopMeterEnabled(true, options);
  }

  const cleanEnv = { ...process.env };
  delete cleanEnv.ELECTRON_RUN_AS_NODE;
  const nodeBin = options.nodeExecPath || process.execPath;
  const injectCli = resolvedPrepare ? resolvedPrepare.cliPath : '';
  const injectLog = resolvedPrepare ? path.join(resolvedPrepare.stateDir, 'auto-inject.log') : '';

  try {
    if (platform === 'win32') {
      const psScript = [
        'Start-Sleep -Milliseconds 350',
        '$exe = $env:AGY_RESTART_EXE',
        '$procs = Get-Process -Name Antigravity -ErrorAction SilentlyContinue',
        'if ($procs) {',
        '  foreach ($p in $procs) { try { $p.CloseMainWindow() | Out-Null } catch {} }',
        '  $deadline = (Get-Date).AddSeconds(3)',
        '  while ((Get-Date) -lt $deadline) {',
        '    if (-not (Get-Process -Name Antigravity -ErrorAction SilentlyContinue)) { break }',
        '    Start-Sleep -Milliseconds 200',
        '  }',
        '  Get-Process -Name Antigravity -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue',
        '}',
        'Start-Sleep -Milliseconds 700',
        'if ($env:AGY_INJECT_CLI) {',
        '  $env:ELECTRON_RUN_AS_NODE = "1";',
        '  try { & $env:AGY_NODE_BIN $env:AGY_INJECT_CLI "install" "--disk-only" *>> $env:AGY_INJECT_LOG } catch {}',
        '}',
        'Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue',
        'Start-Process -FilePath $exe'
      ].join('; ');
      const child = spawn('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', psScript], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
        env: {
          ...cleanEnv,
          AGY_RESTART_EXE: targetPath,
          AGY_NODE_BIN: nodeBin,
          AGY_INJECT_CLI: injectCli,
          AGY_INJECT_LOG: injectLog
        }
      });
      child?.unref?.();
    } else if (platform === 'darwin') {
      const shScript = 'sleep 0.4; osascript -e \'quit app "Antigravity"\' >/dev/null 2>&1 || killall Antigravity >/dev/null 2>&1 || true; sleep 1.2; if [ -n "$AGY_INJECT_CLI" ]; then ELECTRON_RUN_AS_NODE=1 "$AGY_NODE_BIN" "$AGY_INJECT_CLI" install --disk-only >> "$AGY_INJECT_LOG" 2>&1 || true; fi; unset ELECTRON_RUN_AS_NODE; open -a "$AGY_RESTART_APP"';
      const child = spawn('/bin/sh', ['-c', shScript], {
        detached: true,
        stdio: 'ignore',
        env: {
          ...cleanEnv,
          AGY_RESTART_APP: targetPath,
          AGY_NODE_BIN: nodeBin,
          AGY_INJECT_CLI: injectCli,
          AGY_INJECT_LOG: injectLog
        }
      });
      child?.unref?.();
    } else {
      const shScript = 'sleep 0.4; pkill -TERM -f Antigravity >/dev/null 2>&1 || true; sleep 1.2; if [ -n "$AGY_INJECT_CLI" ]; then ELECTRON_RUN_AS_NODE=1 "$AGY_NODE_BIN" "$AGY_INJECT_CLI" install --disk-only >> "$AGY_INJECT_LOG" 2>&1 || true; fi; unset ELECTRON_RUN_AS_NODE; nohup "$AGY_RESTART_EXE" >/dev/null 2>&1 &';
      const child = spawn('/bin/sh', ['-c', shScript], {
        detached: true,
        stdio: 'ignore',
        env: {
          ...cleanEnv,
          AGY_RESTART_EXE: targetPath,
          AGY_NODE_BIN: nodeBin,
          AGY_INJECT_CLI: injectCli,
          AGY_INJECT_LOG: injectLog
        }
      });
      child?.unref?.();
    }
    return { ok: true, restarting: true, targetPath, autoInject: Boolean(resolvedPrepare) };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}
