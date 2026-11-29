/**
 * Uninstalls agy-plugins-mgr from ~/.gemini/config/plugins/agy-plugins-mgr/.
 */
import path from 'node:path';
import { getDefaultPaths, deleteUserPlugin } from '../lib/plugins-service.mjs';

async function main() {
  const { userPluginsDir } = getDefaultPaths();
  const targetDir = path.join(userPluginsDir, 'agy-plugins-mgr');
  const res = await deleteUserPlugin({
    dir: 'agy-plugins-mgr',
    name: 'agy-plugins-mgr',
    fsPath: targetDir,
    isBuiltin: false
  }, { allowSelfDelete: true });
  if (res?.ok) {
    console.log(`✅ Uninstalled agy-plugins-mgr (${res.hotApplied ? 'live' : 'restart Antigravity to finish'}).`);
  } else {
    console.error('❌ Uninstall failed:', res?.error || 'unknown error');
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('❌ Uninstall failed:', err?.message || err);
  process.exit(1);
});
