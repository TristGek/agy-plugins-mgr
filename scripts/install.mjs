/**
 * Installs agy-plugins-mgr into ~/.gemini/config/plugins/agy-plugins-mgr/
 * and enables it via Antigravity Language Server (or offline config.json fallback).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getDefaultPaths, setPluginEnabled } from '../lib/plugins-service.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SOURCE_ROOT = path.resolve(__dirname, '..');
const { userPluginsDir } = getDefaultPaths();
const TARGET_DIR = path.join(userPluginsDir, 'agy-plugins-mgr');

const COPY_ITEMS = [
  'plugin.json',
  'package.json',
  'LICENSE',
  'README.md',
  'README.en.md',
  'assets',
  'lib',
  'sidecars',
  'ui',
  'scripts'
];

async function main() {
  fs.mkdirSync(userPluginsDir, { recursive: true });
  const sameDir = path.resolve(SOURCE_ROOT).toLowerCase() === path.resolve(TARGET_DIR).toLowerCase();

  if (!sameDir) {
    fs.rmSync(TARGET_DIR, { recursive: true, force: true });
    fs.mkdirSync(TARGET_DIR, { recursive: true });
    for (const item of COPY_ITEMS) {
      const src = path.join(SOURCE_ROOT, item);
      if (!fs.existsSync(src)) continue;
      fs.cpSync(src, path.join(TARGET_DIR, item), { recursive: true });
    }
  }

  const res = await setPluginEnabled('agy-plugins-mgr', true);
  console.log(`✅ Installed agy-plugins-mgr to: ${TARGET_DIR}`);
  if (res?.ok && res.hotApplied) {
    console.log('✅ Enabled via Antigravity Language Server (live).');
  } else {
    console.log('ℹ️ Enabled in ~/.gemini/config/config.json. Restart Antigravity to start the Sidecar.');
  }
}

main().catch((err) => {
  console.error('❌ Install failed:', err?.message || err);
  process.exit(1);
});
