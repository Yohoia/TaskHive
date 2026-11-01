// Packages TaskHive as a local macOS app (release/mac-arm64/TaskHive.app) for personal use on this
// machine: ad-hoc signed, no auto-update, no publishing (docs/REPLICATION-PLAN.md rule 12). The
// original ships with electron-builder too (Todos.app's app-update.yml / ElectronAsarIntegrity);
// its update feed and Developer ID signing are deliberately left out.
// Run: npm run package   (macOS only: the icon uses qlmanage/sips/iconutil)
import { spawnSync } from 'node:child_process';
import { mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const run = (cmd, args, options = {}) => {
  const result = spawnSync(cmd, args, { cwd: root, stdio: 'inherit', ...options });
  if (result.status !== 0) process.exit(result.status ?? 1);
};
if (process.platform !== 'darwin') { console.error('Packaging is set up for macOS only.'); process.exit(1); }

run(process.execPath, ['scripts/build.mjs']);

// App icon from the TaskHive mark (src/renderer/public/favicon.svg), with the standard macOS
// margin: the 1024 canvas holds an 824 px rounded square.
const work = resolve(root, 'out/build-resources');
const iconset = resolve(work, 'icon.iconset');
await rm(work, { recursive: true, force: true });
await mkdir(iconset, { recursive: true });
const { writeFile } = await import('node:fs/promises');
const padded = resolve(work, 'icon.svg');
await writeFile(padded, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><g transform="translate(100 100) scale(25.75)"><rect width="32" height="32" rx="8" fill="#18181b"/><path d="m9 16 5 5 10-11" fill="none" stroke="#faf7f2" stroke-width="3"/></g></svg>\n');
run('qlmanage', ['-t', '-s', '1024', '-o', work, padded], { stdio: 'ignore' });
const master = resolve(work, 'icon.svg.png');
for (const size of [16, 32, 128, 256, 512]) {
  run('sips', ['-z', String(size), String(size), master, '--out', resolve(iconset, `icon_${size}x${size}.png`)], { stdio: 'ignore' });
  run('sips', ['-z', String(size * 2), String(size * 2), master, '--out', resolve(iconset, `icon_${size}x${size}@2x.png`)], { stdio: 'ignore' });
}
run('iconutil', ['-c', 'icns', iconset, '-o', resolve(work, 'icon.icns')]);

run(process.execPath, [resolve(root, 'node_modules/electron-builder/cli.js'), '--mac', 'dir', '--arm64', '--publish', 'never'], {
  env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false' },
});
