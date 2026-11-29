/**
 * Antigravity Language Server & CDP discovery client (zero external dependencies).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';

const LOOPBACK_ORIGIN_RE = /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):(\d+)$/i;
const CANDIDATE_CDP_PORTS = [58321, 58322, 58323, 58324, 58325];

export function getAppDataDir(options = {}) {
  if (options.appDataDir) return path.resolve(options.appDataDir);
  const home = options.homeDir || os.homedir();
  const platform = options.platform || process.platform;
  if (platform === 'win32') {
    return process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
  }
  if (platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support');
  }
  return process.env.XDG_CONFIG_HOME || path.join(home, '.config');
}

export function normalizeLoopbackOrigin(rawOrigin) {
  if (!rawOrigin || typeof rawOrigin !== 'string') return null;
  try {
    const parsed = new URL(rawOrigin.trim());
    const match = parsed.origin.match(LOOPBACK_ORIGIN_RE);
    if (!match) return null;
    const port = Number(match[1]);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function getDevToolsActivePort(options = {}) {
  const portFile = path.join(getAppDataDir(options), 'Antigravity', 'DevToolsActivePort');
  try {
    const firstLine = fs.readFileSync(portFile, 'utf8').split(/\r?\n/)[0].trim();
    const port = Number(firstLine);
    return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null;
  } catch {
    return null;
  }
}

function httpRequest(url, { body = null, token = null, timeoutMs = 15000 } = {}) {
  return new Promise((resolve, reject) => {
    const mod = url.startsWith('https:') ? https : http;
    const headers = body
      ? {
          'Content-Type': 'application/json',
          'Connect-Protocol-Version': '1',
          ...(token ? { 'x-codeium-csrf-token': token } : {})
        }
      : {};
    const req = mod.request(
      url,
      { agent: false, rejectUnauthorized: false, method: body ? 'POST' : 'GET', headers },
      (res) => {
        let text = '';
        res.on('data', (chunk) => { text += chunk; });
        res.on('end', () => {
          if (res.statusCode === 200) resolve(text);
          else reject(new Error(`HTTP ${res.statusCode}: ${text.slice(0, 200)}`));
        });
      }
    );
    req.setTimeout(timeoutMs, () => req.destroy(new Error('Local API timeout')));
    req.on('error', reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
}

function fetchCdpTargetList(port, timeoutMs = 1500) {
  return new Promise((resolve, reject) => {
    const req = http.get(
      { hostname: '127.0.0.1', port, path: '/json/list', agent: false },
      (res) => {
        let text = '';
        res.on('data', (chunk) => { text += chunk; });
        res.on('end', () => {
          if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode}`));
          try {
            const parsed = JSON.parse(text);
            resolve(Array.isArray(parsed) ? parsed : []);
          } catch (err) {
            reject(err);
          }
        });
      }
    );
    req.setTimeout(timeoutMs, () => req.destroy(new Error('CDP probe timeout')));
    req.on('error', reject);
  });
}

async function isAntigravityOrigin(origin, timeoutMs = 1200) {
  try {
    const html = await httpRequest(`${origin}/`, { timeoutMs });
    return /window\.__APP_CONFIG__\s*=/.test(String(html || ''));
  } catch {
    return false;
  }
}

export function connectCdpWebSocket(wsUrl, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(wsUrl);
    const pending = new Map();
    let seq = 0;

    const timer = setTimeout(() => {
      try { socket.close(); } catch {}
      reject(new Error('CDP WebSocket connection timeout'));
    }, timeoutMs);

    const cleanup = () => {
      for (const item of pending.values()) {
        clearTimeout(item.timer);
        item.reject(new Error('CDP WebSocket closed'));
      }
      pending.clear();
    };

    socket.addEventListener('error', () => {
      clearTimeout(timer);
      reject(new Error('CDP WebSocket unavailable'));
    });
    socket.addEventListener('close', cleanup);
    socket.addEventListener('message', (event) => {
      let msg;
      try { msg = JSON.parse(String(event.data || '')); } catch { return; }
      const item = pending.get(msg.id);
      if (!item) return;
      clearTimeout(item.timer);
      pending.delete(msg.id);
      if (msg.error) item.reject(new Error(msg.error.message || 'CDP error'));
      else item.resolve(msg.result);
    });
    socket.addEventListener('open', () => {
      clearTimeout(timer);
      resolve({
        socket,
        send(method, params = {}) {
          if (socket.readyState !== WebSocket.OPEN) {
            return Promise.reject(new Error('CDP WebSocket closed'));
          }
          return new Promise((res, rej) => {
            const id = ++seq;
            const callTimeout = method === 'Runtime.evaluate' ? 12000 : 5000;
            const t = setTimeout(() => {
              pending.delete(id);
              rej(new Error(`${method} timeout`));
            }, callTimeout);
            pending.set(id, { resolve: res, reject: rej, timer: t });
            socket.send(JSON.stringify({ id, method, params }));
          });
        },
        close() {
          try { socket.close(); } catch {}
        }
      });
    });
  });
}

export async function discoverCdpPages(options = {}) {
  const ports = [];
  const addPort = (p) => {
    const n = Number(p);
    if (Number.isInteger(n) && n >= 1 && n <= 65535 && !ports.includes(n)) ports.push(n);
  };
  if (options.port || process.env.AG_CDP_PORT) addPort(options.port || process.env.AG_CDP_PORT);
  const activePort = getDevToolsActivePort(options);
  if (activePort) addPort(activePort);
  for (const p of CANDIDATE_CDP_PORTS) addPort(p);

  for (const port of ports) {
    try {
      const targets = await fetchCdpTargetList(port, options.timeoutMs || 1500);
      const loopbackPages = targets.filter(
        (t) => t && t.type === 'page' && t.webSocketDebuggerUrl && normalizeLoopbackOrigin(t.url)
      );
      if (!loopbackPages.length) continue;

      const agPages = [];
      for (const page of loopbackPages) {
        const origin = normalizeLoopbackOrigin(page.url);
        if (origin && await isAntigravityOrigin(origin)) {
          agPages.push(page);
        }
      }
      const selected = agPages.length ? agPages : loopbackPages;
      return { port, page: selected[0], pages: selected };
    } catch {
      // Try next port
    }
  }
  throw new Error('Antigravity CDP port not found');
}

async function extractCsrfFromPage(page) {
  if (!page?.webSocketDebuggerUrl) return '';
  let cdp = null;
  try {
    cdp = await connectCdpWebSocket(page.webSocketDebuggerUrl, 3000);
    const res = await cdp.send('Runtime.evaluate', {
      expression: '(() => { try { return String(window.__APP_CONFIG__?.csrfToken || ""); } catch { return ""; } })()',
      returnByValue: true
    });
    return typeof res?.result?.value === 'string' ? res.result.value.trim() : '';
  } catch {
    return '';
  } finally {
    cdp?.close();
  }
}

async function resolveCsrfToken(origin, page) {
  try {
    const html = await httpRequest(`${origin}/`, { timeoutMs: 3000 });
    const match = html.match(/window\.__APP_CONFIG__\s*=\s*(\{.*?\})\s*;/s);
    if (match) {
      const parsed = JSON.parse(match[1]);
      if (typeof parsed?.csrfToken === 'string' && parsed.csrfToken.trim()) {
        return parsed.csrfToken.trim();
      }
    }
  } catch {
    // Fallback to CDP evaluation
  }
  return await extractCsrfFromPage(page);
}

export async function connectLanguageServer(options = {}) {
  const cdpInfo = await discoverCdpPages(options);
  const page = cdpInfo.page;
  const origin = normalizeLoopbackOrigin(page.url);
  if (!origin) throw new Error('Invalid Antigravity loopback origin');

  let activeToken = await resolveCsrfToken(origin, page);
  if (!activeToken) throw new Error('Antigravity CSRF token unavailable');

  return {
    origin,
    port: cdpInfo.port,
    page,
    pages: cdpInfo.pages,
    async call(method, body = {}) {
      const endpoint = `${origin}/exa.language_server_pb.LanguageServerService/${method}`;
      try {
        return JSON.parse(await httpRequest(endpoint, { body, token: activeToken }));
      } catch (err) {
        if (/^HTTP 40[13]\b/.test(String(err?.message || ''))) {
          const refreshed = await resolveCsrfToken(origin, page);
          if (refreshed && refreshed !== activeToken) {
            activeToken = refreshed;
            return JSON.parse(await httpRequest(endpoint, { body, token: activeToken }));
          }
        }
        throw err;
      }
    }
  };
}
