/**
 * Antigravity Sidecar entrypoint for agy-plugins-mgr.
 * Starts:
 * 1. Local loopback API server (for CDP-injected native Settings & Sidebar UI)
 * 2. Official Sidecar Web UI server on ANTIGRAVITY_SIDECAR_WEB_PORT (when provided by LS)
 * 3. Lightweight CDP bridge loop to attach/update the native UI inside Antigravity windows
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createPluginsHttpServer } from '../../lib/http-server.mjs';
import { startCdpBridge } from '../../lib/cdp-bridge.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', '..', 'package.json'), 'utf8'));
const VERSION = pkg.version || '1.0.0';
const LEASE_PATH = path.join(os.homedir(), '.gemini', 'antigravity', 'sidecar_data', 'agy-plugins-mgr', 'manager', 'instance.json');

function readLease() {
  try {
    if (!fs.existsSync(LEASE_PATH)) return null;
    const parsed = JSON.parse(fs.readFileSync(LEASE_PATH, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function writeLease(lease) {
  try {
    fs.mkdirSync(path.dirname(LEASE_PATH), { recursive: true });
    const tmp = `${LEASE_PATH}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmp, JSON.stringify(lease, null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, LEASE_PATH);
  } catch {}
}

function clearLeaseIfOwned(instanceId) {
  try {
    const cur = readLease();
    if (cur && cur.instanceId === instanceId) {
      fs.unlinkSync(LEASE_PATH);
    }
  } catch {}
}

export function isPidAlive(pid) {
  const n = Number(pid);
  if (!Number.isInteger(n) || n <= 1) return true;
  try {
    process.kill(n, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

export function resolveAncestorWatchPids() {
  const pids = [];
  if (Number.isInteger(process.ppid) && process.ppid > 1) {
    pids.push(process.ppid);
    if (process.platform === 'win32') {
      try {
        const out = execFileSync(
          'powershell.exe',
          ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId = ${process.ppid}").ParentProcessId`],
          { encoding: 'utf8', timeout: 2500, windowsHide: true }
        );
        const gp = Number(String(out || '').trim());
        if (Number.isInteger(gp) && gp > 1 && !pids.includes(gp)) {
          pids.push(gp);
        }
      } catch {}
    }
  }
  return pids;
}

function startOrphanWatchdog(onOrphaned) {
  const watchPids = resolveAncestorWatchPids();
  if (!watchPids.length) return { stop() {} };
  const timer = setInterval(() => {
    try {
      if (watchPids.some((pid) => !isPidAlive(pid))) {
        clearInterval(timer);
        onOrphaned?.();
      }
    } catch {}
  }, 5000);
  timer.unref?.();
  return {
    stop() {
      clearInterval(timer);
    }
  };
}

function requestPreviousShutdown(prevLease) {
  if (!prevLease || !prevLease.apiOrigin || !prevLease.shutdownToken) return Promise.resolve();
  return new Promise((resolve) => {
    try {
      const target = new URL('/api/internal/shutdown', prevLease.apiOrigin);
      if (!['127.0.0.1', 'localhost', '::1'].includes(target.hostname)) return resolve();
      const req = http.request(
        target,
        {
          method: 'POST',
          headers: { 'X-Agy-Pm-Shutdown-Token': String(prevLease.shutdownToken) },
          timeout: 1500
        },
        (res) => {
          res.resume();
          res.on('end', resolve);
        }
      );
      req.on('error', resolve);
      req.on('timeout', () => { req.destroy(); resolve(); });
      req.end();
    } catch {
      resolve();
    }
  });
}

async function main() {
  const instanceId = crypto.randomBytes(12).toString('hex');
  const instanceStartedAt = Date.now();
  const shutdownToken = crypto.randomBytes(24).toString('hex');

  const prevLease = readLease();
  let shuttingDown = false;
  let cdpBridge = null;
  let apiServer = null;
  let webUiServer = null;
  let orphanWatchdog = null;

  const shutdown = async ({ superseded = false } = {}) => {
    if (shuttingDown) return;
    shuttingDown = true;
    orphanWatchdog?.stop?.();
    clearLeaseIfOwned(instanceId);
    if (cdpBridge) {
      if (superseded) {
        cdpBridge.stop();
      } else {
        await cdpBridge.disposeAll({ onlyIfOwned: true }).catch(() => {});
      }
    }
    if (apiServer) await apiServer.close().catch(() => {});
    if (webUiServer) await webUiServer.close().catch(() => {});
    process.exit(0);
  };

  apiServer = await createPluginsHttpServer({
    port: Number(process.env.AGY_PM_API_PORT || 0),
    shutdownToken,
    version: VERSION,
    serveWebUi: false,
    onShutdownRequested: () => { void shutdown({ superseded: true }); }
  });

  const sidecarWebPort = Number(process.env.ANTIGRAVITY_SIDECAR_WEB_PORT || 0);
  const sidecarWebToken = process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN || '';
  if (Number.isInteger(sidecarWebPort) && sidecarWebPort >= 1 && sidecarWebPort <= 65535) {
    webUiServer = await createPluginsHttpServer({
      port: sidecarWebPort,
      token: sidecarWebToken || apiServer.token,
      version: VERSION,
      serveWebUi: true
    });
  }

  writeLease({
    pid: process.pid,
    instanceId,
    startedAt: instanceStartedAt,
    apiOrigin: apiServer.origin,
    shutdownToken,
    version: VERSION
  });
  if (prevLease && prevLease.instanceId !== instanceId && prevLease.pid !== process.pid) {
    await requestPreviousShutdown(prevLease);
  }

  const isLeaseOwner = () => {
    const cur = readLease();
    if (!cur) return true;
    return cur.instanceId === instanceId;
  };

  cdpBridge = startCdpBridge({
    apiOrigin: apiServer.origin,
    apiToken: apiServer.token,
    version: VERSION,
    instanceId,
    instanceStartedAt,
    pollIntervalMs: 5000,
    shouldContinue: isLeaseOwner,
    onSuperseded: () => { void shutdown({ superseded: true }); }
  });

  if (process.env.AGY_PM_VERBOSE === '1') {
    console.log(`[agy-plugins-mgr v${VERSION}] API: ${apiServer.origin}` + (webUiServer ? ` | Sidecar Web UI: ${webUiServer.origin}` : ''));
  }

  orphanWatchdog = startOrphanWatchdog(() => { void shutdown({ superseded: true }); });

  process.on('SIGTERM', () => { void shutdown({ superseded: false }); });
  process.on('SIGINT', () => { void shutdown({ superseded: false }); });
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  main().catch((err) => {
    console.error('[agy-plugins-mgr] Fatal startup error:', err?.message || err);
    process.exit(1);
  });
}
