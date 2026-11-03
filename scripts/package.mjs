// Packages TaskHive as a local macOS app (release/mac-arm64/TaskHive.app) for personal use on this
// machine: ad-hoc signed, no auto-update, no publishing (docs/REPLICATION-PLAN.md rule 12). The
// original ships with electron-builder too (Todos.app's app-update.yml / ElectronAsarIntegrity);
// its update feed and Developer ID signing are deliberately left out.
// Run: npm run package (macOS only). The Figma icon is in assets/macos.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const run = (cmd, args, options = {}) => {
  const result = spawnSync(cmd, args, { cwd: root, stdio: 'inherit', ...options });
  if (result.status !== 0) process.exit(result.status ?? 1);
};
if (process.platform !== 'darwin') { console.error('Packaging is set up for macOS only.'); process.exit(1); }

run(process.execPath, ['scripts/build.mjs']);

run(process.execPath, [resolve(root, 'node_modules/electron-builder/cli.js'), '--mac', 'dir', '--arm64', '--publish', 'never'], {
  env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false' },
});
