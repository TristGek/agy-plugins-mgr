/**
 * Local loopback HTTP API & Antigravity Sidecar Web UI server.
 * Zero external dependencies, constant-time token auth, loopback-only CORS.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  listPlugins,
  setPluginEnabled,
  deleteUserPlugin,
  openPluginDirectory,
  installPluginFromSource,
  pickLocalDirectory,
  readManagerSettings,
  writeManagerSettings,
  restartAntigravity
} from './plugins-service.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UI_DIR = path.resolve(__dirname, '..', 'ui');
const LOOPBACK_ORIGIN_RE = /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i;

function findSidecarPreloadJs(env = process.env) {
  const candidates = [
    env.ANTIGRAVITY_APP_DATA_DIR && path.join(env.ANTIGRAVITY_APP_DATA_DIR, 'lib', 'node_modules', 'sidecar_sdk', 'preload.js'),
    path.join(os.homedir(), '.gemini', 'antigravity', 'lib', 'node_modules', 'sidecar_sdk', 'preload.js')
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      try { return fs.readFileSync(p, 'utf8'); } catch {}
    }
  }
  return '';
}

function safeTokenEqual(provided, expected) {
  if (!provided || !expected) return false;
  const a = Buffer.from(String(provided), 'utf8');
  const b = Buffer.from(String(expected), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function readJsonBody(req, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > maxBytes) {
        reject(new Error('Request body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { reject(new Error('Invalid JSON payload')); }
    });
    req.on('error', reject);
  });
}

function renderSidecarWebUiHtml({ version = '1.0.0', token = '' } = {}) {
  const styles = fs.readFileSync(path.join(UI_DIR, 'styles.css'), 'utf8');
  const i18nJs = fs.readFileSync(path.join(UI_DIR, 'i18n.js'), 'utf8');
  const uiJs = fs.readFileSync(path.join(UI_DIR, 'plugins-ui.js'), 'utf8');
  const settings = readManagerSettings();

  return `<!DOCTYPE html>
<html lang="${settings.language === 'en' ? 'en' : 'zh'}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Antigravity Plugins Manager</title>
  <script src="/preload.js"></script>
  <style>
    html, body { margin: 0; padding: 0; height: 100%; background: var(--ag-pm-bg, #111318); color: var(--ag-pm-fg, #e6e8ec); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    #ag-pm-sidecar-root { height: 100%; overflow: auto; padding: 16px 20px; box-sizing: border-box; }
    ${styles}
  </style>
</head>
<body>
  <div id="ag-pm-sidecar-root"></div>
  <script>
    window.__AGY_PM_CONFIG__ = ${JSON.stringify({ apiOrigin: '', apiToken: token, version, mode: 'sidecar-web' })};
    ${i18nJs}
    ${uiJs}
    (function () {
      const root = document.getElementById('ag-pm-sidecar-root');
      if (root && window.__AgyPluginsUi) {
        window.__AgyPluginsUi.mount(root, { mode: 'sidecar-web' });
      }
    })();
  </script>
</body>
</html>`;
}

export function createPluginsHttpServer({
  port = 0,
  token = crypto.randomBytes(24).toString('hex'),
  shutdownToken = '',
  version = '1.0.0',
  serveWebUi = false,
  onSettingsChanged = null,
  onShutdownRequested = null
} = {}) {
  const cleanToken = String(token || '').trim();
  const cleanShutdownToken = String(shutdownToken || '').trim();
  const preloadJs = serveWebUi ? findSidecarPreloadJs() : '';

  const isAuthorized = (req, url) => {
    if (!cleanToken) return false;
    const h = req.headers['x-sidecar-token'] || req.headers['x-agy-pm-token'];
    const provided = (Array.isArray(h) ? h[0] : h) || url.searchParams.get('token') || '';
    return safeTokenEqual(provided, cleanToken);
  };

  const setCors = (req, res) => {
    const origin = req.headers.origin;
    if (origin && LOOPBACK_ORIGIN_RE.test(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Agy-Pm-Token, X-Sidecar-Token');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    }
  };

  const sendJson = (res, status, payload) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(payload));
  };

  const server = http.createServer(async (req, res) => {
    setCors(req, res);
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url || '/', 'http://127.0.0.1');

    if (serveWebUi && req.method === 'GET' && url.pathname === '/preload.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(preloadJs);
      return;
    }

    if (serveWebUi && req.method === 'GET' && url.pathname === '/') {
      const providedToken = url.searchParams.get('token') || cleanToken;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(renderSidecarWebUiHtml({ version, token: providedToken }));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/internal/shutdown') {
      const provided = req.headers['x-agy-pm-shutdown-token'];
      const val = Array.isArray(provided) ? provided[0] : provided;
      if (!cleanShutdownToken || !safeTokenEqual(val, cleanShutdownToken)) {
        return sendJson(res, 401, { ok: false, error: 'Unauthorized' });
      }
      sendJson(res, 200, { ok: true, shuttingDown: true });
      setTimeout(() => { try { onShutdownRequested?.(); } catch {} }, 20);
      return;
    }

    if (!isAuthorized(req, url)) {
      return sendJson(res, 401, { ok: false, error: 'Unauthorized' });
    }

    try {
      if (req.method === 'GET' && url.pathname === '/api/health') {
        return sendJson(res, 200, { ok: true, version, settings: readManagerSettings() });
      }
      if (req.method === 'GET' && url.pathname === '/api/settings') {
        return sendJson(res, 200, { ok: true, settings: readManagerSettings() });
      }
      if (req.method === 'POST' && url.pathname === '/api/settings') {
        const body = await readJsonBody(req);
        const settings = writeManagerSettings(body || {});
        try { onSettingsChanged?.(settings); } catch {}
        return sendJson(res, 200, { ok: true, settings });
      }
      if (req.method === 'GET' && url.pathname === '/api/plugins') {
        return sendJson(res, 200, await listPlugins());
      }
      if (req.method === 'POST' && url.pathname === '/api/plugins/toggle') {
        const body = await readJsonBody(req);
        return sendJson(res, 200, await setPluginEnabled(body?.dir, body?.enabled));
      }
      if (req.method === 'POST' && url.pathname === '/api/plugins/delete') {
        const body = await readJsonBody(req);
        return sendJson(res, 200, await deleteUserPlugin(body || {}));
      }
      if (req.method === 'POST' && url.pathname === '/api/plugins/uninstall-self') {
        const result = await deleteUserPlugin({
          dir: 'agy-plugins-mgr',
          name: 'agy-plugins-mgr',
          isBuiltin: false
        }, { allowSelfDelete: true });
        return sendJson(res, 200, result);
      }
      if (req.method === 'POST' && url.pathname === '/api/plugins/open-dir') {
        const body = await readJsonBody(req);
        return sendJson(res, 200, await openPluginDirectory(body?.fsPath || body?.path));
      }
      if (req.method === 'POST' && url.pathname === '/api/plugins/install') {
        const body = await readJsonBody(req);
        return sendJson(res, 200, await installPluginFromSource(body || {}));
      }
      if (req.method === 'POST' && url.pathname === '/api/plugins/pick-dir') {
        return sendJson(res, 200, await pickLocalDirectory());
      }
      if (req.method === 'POST' && url.pathname === '/api/app/restart') {
        const body = await readJsonBody(req);
        return sendJson(res, 200, await restartAntigravity({ prepareAction: body?.prepareAction || null }));
      }
      return sendJson(res, 404, { ok: false, error: 'Not found' });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err?.message || String(err) });
    }
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const addr = server.address();
      const boundPort = typeof addr === 'object' && addr ? addr.port : port;
      resolve({
        port: boundPort,
        origin: `http://127.0.0.1:${boundPort}`,
        token: cleanToken,
        close: () => new Promise((done) => server.close(() => done()))
      });
    });
  });
}
