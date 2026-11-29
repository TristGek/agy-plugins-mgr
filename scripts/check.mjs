/**
 * Lightweight integrity & syntax check for agy-plugins-mgr (zero external dependencies).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const REQUIRED_FILES = [
  'plugin.json',
  'package.json',
  'LICENSE',
  'README.md',
  'README.en.md',
  'assets/logo.svg',
  'sidecars/manager/sidecar.json',
  'sidecars/manager/main.mjs',
  'lib/ls-client.mjs',
  'lib/plugins-service.mjs',
  'lib/http-server.mjs',
  'lib/cdp-bridge.mjs',
  'ui/i18n.js',
  'ui/styles.css',
  'ui/plugins-ui.js',
  'ui/host-mount.js',
  'scripts/install.mjs',
  'scripts/uninstall.mjs'
];

for (const rel of REQUIRED_FILES) {
  const full = path.join(ROOT, rel);
  if (!fs.existsSync(full)) {
    throw new Error(`Missing required file: ${rel}`);
  }
  if (rel.endsWith('.json')) {
    JSON.parse(fs.readFileSync(full, 'utf8'));
  }
}

// Dynamic import check for all ESM modules
await import('../lib/ls-client.mjs');
await import('../lib/plugins-service.mjs');
await import('../lib/http-server.mjs');
await import('../lib/cdp-bridge.mjs');

console.log(`✅ agy-plugins-mgr integrity check passed (${REQUIRED_FILES.length} required files verified).`);
