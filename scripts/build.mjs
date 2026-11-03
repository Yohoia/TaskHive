import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
const shared = { bundle: true, platform: 'node', sourcemap: true, target: 'node24', logLevel: 'info', absWorkingDir: root };
await build({ ...shared, entryPoints: ['src/main/index.ts'], outfile: 'out/main/index.cjs', format: 'cjs', external: ['electron'], alias: { '@tds/types/desktop': resolve(root, 'packages/types/src/desktop.ts') } });
await build({ ...shared, entryPoints: ['src/preload/index.ts'], outfile: 'out/preload/index.cjs', format: 'cjs', external: ['electron'], alias: { '@tds/types/desktop': resolve(root, 'packages/types/src/desktop.ts') } });
await build({ ...shared, entryPoints: ['src/server/index.ts', 'src/server/cli.ts', 'src/server/api.ts', 'src/server/store.ts'], outdir: 'out/server', format: 'esm', packages: 'external' });
// The local executor: a forked Node process; pi and its dependencies load from node_modules.
await build({ ...shared, entryPoints: ['src/executor/index.ts'], outfile: 'out/executor/index.js', format: 'esm', packages: 'external' });
await build({ ...shared, entryPoints: ['src/executor/mcpBridge.ts'], outfile: 'out/executor/mcpBridge.js', format: 'esm', packages: 'external' });

// Renderer: the Expo web export (src/renderer → out/renderer, mounted at /app). When its
// dependencies are not installed the placeholder assets ship instead so the shell still starts.
await rm(resolve(root, 'out/renderer'), { recursive: true, force: true });
if (existsSync(resolve(root, 'src/renderer/node_modules'))) {
  const expo = spawnSync('npm', ['--prefix', 'src/renderer', 'run', 'export'], { cwd: root, stdio: 'inherit' });
  if (expo.status !== 0) process.exit(expo.status ?? 1);
} else {
  console.warn('  src/renderer dependencies not installed — exporting placeholder assets instead');
  await cp(resolve(root, 'src/renderer/public'), resolve(root, 'out/renderer'), { recursive: true });
}
console.log('\n  out/renderer');

// Next compiles the API route itself; a stale out/next would serve old API code.
const next = spawnSync(process.execPath, [resolve(root, 'node_modules/next/dist/bin/next'), 'build', '--webpack', 'src/server/next'], { cwd: root, stdio: 'inherit', env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' } });
if (next.status !== 0) process.exit(next.status ?? 1);

// The production server's Next dir lives in out/ too, so a packaged app never reads src/: the
// same settings as src/server/next/next.config.mjs, with distDir pointing at the sibling build.
await rm(resolve(root, 'out/next-app'), { recursive: true, force: true });
await mkdir(resolve(root, 'out/next-app'), { recursive: true });
await writeFile(resolve(root, 'out/next-app/next.config.mjs'), "export default { distDir: '../next', poweredByHeader: false, devIndicators: false };\n");
