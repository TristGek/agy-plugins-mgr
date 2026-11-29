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

function buildInjectionScript({ apiOrigin, apiToken, version }) {
  const styles = fs.readFileSync(path.join(UI_DIR, 'styles.css'), 'utf8');
  const i18nJs = fs.readFileSync(path.join(UI_DIR, 'i18n.js'), 'utf8');
  const uiJs = fs.readFileSync(path.join(UI_DIR, 'plugins-ui.js'), 'utf8');
  const hostMountJs = fs.readFileSync(path.join(UI_DIR, 'host-mount.js'), 'utf8');
  const buildId = crypto.createHash('sha256')
    .update(styles + i18nJs + uiJs + hostMountJs + apiOrigin + version)
    .digest('hex')
    .slice(0, 12);

  return `(() => {
    try {
      if (window.__agyPluginsMgr && window.__agyPluginsMgr.buildId === ${JSON.stringify(buildId)} && window.__agyPluginsMgr.apiToken === ${JSON.stringify(apiToken)}) {
        return 'already-mounted';
      }
      if (window.__agyPluginsMgr && typeof window.__agyPluginsMgr.dispose === 'function') {
        try { window.__agyPluginsMgr.dispose(); } catch {}
      }
      window.__AGY_PM_CONFIG__ = ${JSON.stringify({ apiOrigin, apiToken, version, buildId, mode: 'cdp-host' })};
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

export function startCdpBridge({ apiOrigin, apiToken, version = '1.0.0', pollIntervalMs = 5000 } = {}) {
  let stopped = false;
  let timer = null;

  const injectOnce = async () => {
    if (stopped) return { injected: 0 };
    try {
      const cdpInfo = await discoverCdpPages({ timeoutMs: 1500 });
      const pages = Array.isArray(cdpInfo.pages) ? cdpInfo.pages : [cdpInfo.page];
      const script = buildInjectionScript({ apiOrigin, apiToken, version });
      let injected = 0;
      for (const page of pages) {
        if (!page?.webSocketDebuggerUrl) continue;
        let cdp = null;
        try {
          cdp = await connectCdpWebSocket(page.webSocketDebuggerUrl, 3000);
          await cdp.send('Runtime.evaluate', { expression: script, returnByValue: true });
          injected++;
        } catch {
          // Ignore transient closed target
        } finally {
          cdp?.close();
        }
      }
      return { injected };
    } catch {
      return { injected: 0 };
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
    async disposeAll() {
      stopped = true;
      if (timer) clearTimeout(timer);
      try {
        const cdpInfo = await discoverCdpPages({ timeoutMs: 1200 });
        const pages = Array.isArray(cdpInfo.pages) ? cdpInfo.pages : [cdpInfo.page];
        for (const page of pages) {
          if (!page?.webSocketDebuggerUrl) continue;
          let cdp = null;
          try {
            cdp = await connectCdpWebSocket(page.webSocketDebuggerUrl, 2000);
            await cdp.send('Runtime.evaluate', {
              expression: '(() => { try { window.__agyPluginsMgr?.dispose?.(); } catch {} })()',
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
