/**
 * Antigravity Sidecar entrypoint for agy-plugins-mgr.
 * Starts:
 * 1. Local loopback API server (for CDP-injected native Settings & Sidebar UI)
 * 2. Official Sidecar Web UI server on ANTIGRAVITY_SIDECAR_WEB_PORT (when provided by LS)
 * 3. Lightweight CDP bridge loop to attach/update the native UI inside Antigravity windows
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPluginsHttpServer } from '../../lib/http-server.mjs';
import { startCdpBridge } from '../../lib/cdp-bridge.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', '..', 'package.json'), 'utf8'));
const VERSION = pkg.version || '1.0.0';

async function main() {
  const apiServer = await createPluginsHttpServer({
    port: Number(process.env.AGY_PM_API_PORT || 0),
    version: VERSION,
    serveWebUi: false
  });

  let webUiServer = null;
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

  const cdpBridge = startCdpBridge({
    apiOrigin: apiServer.origin,
    apiToken: apiServer.token,
    version: VERSION,
    pollIntervalMs: 5000
  });

  if (process.env.AGY_PM_VERBOSE === '1') {
    console.log(`[agy-plugins-mgr v${VERSION}] API: ${apiServer.origin}` + (webUiServer ? ` | Sidecar Web UI: ${webUiServer.origin}` : ''));
  }

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    await cdpBridge.disposeAll().catch(() => {});
    await apiServer.close().catch(() => {});
    if (webUiServer) await webUiServer.close().catch(() => {});
    process.exit(0);
  };

  process.on('SIGTERM', () => { void shutdown(); });
  process.on('SIGINT', () => { void shutdown(); });
}

main().catch((err) => {
  console.error('[agy-plugins-mgr] Fatal startup error:', err?.message || err);
  process.exit(1);
});
