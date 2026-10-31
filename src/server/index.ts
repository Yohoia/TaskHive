import { createServer } from 'node:http';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import next from 'next';
import { initializeStore, closeStore } from './store';
import { closeStreams, startMachines } from './api';
import { recoverWorkspaceDiffs } from './taskRuns';
export { recoverWorkspaceDiffs } from './taskRuns';
import { serveRenderer } from './renderer';

interface ServerOptions { port?: number; dataDir?: string; rendererDir?: string }
export async function startLocalServer(options: ServerOptions = {}) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const rendererDir = options.rendererDir ?? resolve(root, 'out/renderer');
  initializeStore(options.dataDir ?? resolve(root, '.data'));
  await recoverWorkspaceDiffs();
  // The API route (compiled by Next into its own bundle) forks the executor from this path.
  process.env.TASKHIVE_EXECUTOR_ENTRY ??= resolve(root, 'out/executor/index.js');
  await startMachines();
  process.env.NEXT_TELEMETRY_DISABLED = '1';
  const nextDir = resolve(root, 'src/server/next');
  const nextApp = next({ dir: nextDir, dev: !existsSync(resolve(root, 'out/next/BUILD_ID')), webpack: true, hostname: '127.0.0.1' });
  await nextApp.prepare();
  const handle = nextApp.getRequestHandler();
  let origin = '';
  let closing = false;
  const server = createServer(async (req, res) => {
    try {
      if (closing) { res.writeHead(503); res.end('Server closing'); return; }
      // Host binding prevents DNS rebinding; Origin checking prevents another site mutating data.
      if (req.headers.host !== new URL(origin).host) { res.writeHead(403); res.end('Invalid host'); return; }
      const requestOrigin = req.headers.origin;
      if (requestOrigin && requestOrigin !== origin) { res.writeHead(403); res.end('Invalid origin'); return; }
      res.setHeader('x-content-type-options', 'nosniff');
      res.setHeader('referrer-policy', 'same-origin');
      res.setHeader('content-security-policy', "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; frame-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'");
      const url = new URL(req.url ?? '/', origin);
      if (url.pathname === '/') { res.writeHead(302, { location: '/app' }); res.end(); return; }
      if ((req.method === 'GET' || req.method === 'HEAD') && await serveRenderer(req, res, rendererDir, url.pathname)) return;
      await handle(req, res);
    } catch (error) {
      console.error('Local request failed:', error instanceof Error ? error.message : 'unknown error');
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'local_server_error' }));
    }
  });
  await new Promise<void>((resolveReady, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? 4317, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') return reject(new Error('Missing local address'));
      origin = `http://127.0.0.1:${address.port}`;
      resolveReady();
    });
  });
  return { url: `${origin}/app`, async close() {
    closing = true;
    await closeStreams();
    server.closeAllConnections();
    await new Promise<void>((done, reject) => server.close(error => error ? reject(error) : done()));
    await nextApp.close();
    closeStore();
  } };
}
