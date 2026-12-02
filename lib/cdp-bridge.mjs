/**
 * Lightweight CDP bridge that mounts the native Plugins Manager UI into running
 * Antigravity Desktop windows (Settings modal tab + left sidebar pin + right main workspace).
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { discoverCdpPages, connectCdpWebSocket } from './ls-client.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UI_DIR = path.resolve(__dirname, '..', 'ui');

export function buildInjectionScript({
  apiOrigin,
  apiToken,
  version,
  instanceId = '',
  instanceStartedAt = 0
}) {
  const styles = fs.readFileSync(path.join(UI_DIR, 'styles.css'), 'utf8');
  const i18nJs = fs.readFileSync(path.join(UI_DIR, 'i18n.js'), 'utf8');
  const uiJs = fs.readFileSync(path.join(UI_DIR, 'plugins-ui.js'), 'utf8');
  const hostMountJs = fs.readFileSync(path.join(UI_DIR, 'host-mount.js'), 'utf8');
  const buildId = crypto.createHash('sha256')
    .update(styles + i18nJs + uiJs + hostMountJs + apiOrigin + version)
    .digest('hex')
    .slice(0, 12);
  const startedAtNum = Number(instanceStartedAt || 0);

  return `(() => {
    try {
      const existing = window.__agyPluginsMgr;
      if (existing) {
        if (typeof existing.instanceStartedAt === 'number' && existing.instanceStartedAt > ${startedAtNum}) {
          return 'superseded:' + existing.instanceStartedAt;
        }
        if (existing.buildId === ${JSON.stringify(buildId)} && existing.apiToken === ${JSON.stringify(apiToken)}) {
          return 'already-mounted';
        }
        if (typeof existing.dispose === 'function') {
          try { existing.dispose(); } catch {}
        }
      }
      window.__AGY_PM_CONFIG__ = ${JSON.stringify({
        apiOrigin,
        apiToken,
        version,
        buildId,
        instanceId,
        instanceStartedAt: startedAtNum,
        mode: 'cdp-host'
      })};
      window.__AGY_PM_STYLES__ = ${JSON.stringify(styles)};
      ${i18nJs}
      ${uiJs}
      ${hostMountJs}
      return 'mounted:' + ${JSON.stringify(buildId)};
    } catch (err) {
      return 'error:' + (err && err.message ? err.message : String(err));
    }
  })();`;
}

export function startCdpBridge({
  apiOrigin,
  apiToken,
  version = '1.0.0',
  instanceId = '',
  instanceStartedAt = Date.now(),
  pollIntervalMs = 5000,
  shouldContinue = null,
  onSuperseded = null
} = {}) {
  let stopped = false;
  let timer = null;

  const stopPolling = () => {
    stopped = true;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const injectOnce = async () => {
    if (stopped) return { injected: 0, superseded: false };
    if (typeof shouldContinue === 'function' && !shouldContinue()) {
      stopPolling();
      try { onSuperseded?.('lease-lost'); } catch {}
      return { injected: 0, superseded: true };
    }
    try {
      const cdpInfo = await discoverCdpPages({ timeoutMs: 1500 });
      const pages = Array.isArray(cdpInfo.pages) ? cdpInfo.pages : [cdpInfo.page];
      const script = buildInjectionScript({ apiOrigin, apiToken, version, instanceId, instanceStartedAt });
      let injected = 0;
      for (const page of pages) {
        if (stopped) break;
        if (!page?.webSocketDebuggerUrl) continue;
        let cdp = null;
        try {
          cdp = await connectCdpWebSocket(page.webSocketDebuggerUrl, 3000);
          const evalRes = await cdp.send('Runtime.evaluate', { expression: script, returnByValue: true });
          const val = String(evalRes?.result?.value || '');
          if (val.startsWith('superseded:')) {
            stopPolling();
            try { onSuperseded?.(val); } catch {}
            return { injected, superseded: true };
          }
          injected++;
        } catch {
          // Ignore transient closed target
        } finally {
          cdp?.close();
        }
      }
      return { injected, superseded: false };
    } catch {
      return { injected: 0, superseded: false };
    }
  };

  const loop = async () => {
    if (stopped) return;
    await injectOnce();
    if (!stopped) {
      timer = setTimeout(loop, pollIntervalMs);
      timer.unref?.();
    }
  };

  void loop();

  return {
    injectOnce,
    stop: stopPolling,
    async disposeAll({ onlyIfOwned = true } = {}) {
      stopPolling();
      try {
        const cdpInfo = await discoverCdpPages({ timeoutMs: 1200 });
        const pages = Array.isArray(cdpInfo.pages) ? cdpInfo.pages : [cdpInfo.page];
        const expr = onlyIfOwned
          ? `(() => { try { const m = window.__agyPluginsMgr; if (m && m.apiToken === ${JSON.stringify(apiToken)}) { m.dispose?.(); } } catch {} })()`
          : '(() => { try { window.__agyPluginsMgr?.dispose?.(); } catch {} })()';
        for (const page of pages) {
          if (!page?.webSocketDebuggerUrl) continue;
          let cdp = null;
          try {
            cdp = await connectCdpWebSocket(page.webSocketDebuggerUrl, 2000);
            await cdp.send('Runtime.evaluate', {
              expression: expr,
              returnByValue: true
            });
          } catch {} finally {
            cdp?.close();
          }
        }
      } catch {}
    }
  };
}
