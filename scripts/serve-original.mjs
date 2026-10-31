// Dev-only side-by-side reference: serves the original Todos web export (../todos/web, strictly
// read-only) at http://127.0.0.1:4399/app and reverse-proxies /api/* to the local TaskHive server
// (--api, default http://127.0.0.1:4398), so the original UI renders against the same local data
// the rewritten frontend uses. The proxy rewrites the Origin header to the target — the local
// server's same-origin write check stays intact for real clients, this is a dev reference only.
// Usage: node scripts/serve-original.mjs [--port 4399] [--api http://127.0.0.1:4398]
import { createServer, request as httpRequest } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const arg = (name, fallback) => {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? fallback : process.argv[index + 1];
};
const root = resolve(fileURLToPath(new URL('../../todos/web', import.meta.url)));
const port = Number(arg('port', 4399)) || 4399;
const apiOrigin = arg('api', 'http://127.0.0.1:4398');
const apiUrl = new URL(apiOrigin);

const types = {
  '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8', '.json': 'application/json', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.ico': 'image/x-icon',
};

const send = (res, status, type, body, cacheControl = 'no-store') => {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': cacheControl });
  res.end(body);
};

// Pass the request to the local API unchanged except for the Origin/Host the server validates.
const proxyApi = (req, res) => {
  const proxied = httpRequest(
    { hostname: apiUrl.hostname, port: apiUrl.port, method: req.method, path: req.url, headers: { ...req.headers, host: apiUrl.host, origin: apiOrigin } },
    upstream => {
      res.writeHead(upstream.statusCode ?? 502, upstream.headers);
      upstream.pipe(res);
    },
  );
  proxied.on('error', () => send(res, 502, 'text/plain', `local API unreachable at ${apiOrigin} — start it with: npm run server`));
  req.pipe(proxied);
};

createServer(async (req, res) => {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url ?? '/', `http://127.0.0.1:${port}`).pathname);
  } catch {
    pathname = '/';
  }
  if (pathname.startsWith('/api/')) return proxyApi(req, res);

  // The original build expects its /app mount (absolute asset URLs); Chromium may normalize the
  // URL to a trailing slash, so both spellings are accepted.
  let file = pathname === '/app' || pathname === '/app/' ? '/index.html' : pathname.startsWith('/app/') ? pathname.slice(4) : null;
  if (file === null) return send(res, 404, 'text/plain', 'only /app is served here (API proxied to the local server)');
  const target = normalize(join(root, file));
  if (!target.startsWith(root + sep)) return send(res, 400, 'text/plain', 'bad path');
  try {
    const info = await stat(target);
    if (!info.isFile()) throw new Error('not a file');
    const cache = file.startsWith('/_expo/') || file.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';
    res.writeHead(200, { 'Content-Type': types[extname(target)] ?? 'application/octet-stream', 'Cache-Control': cache });
    createReadStream(target).pipe(res);
  } catch {
    // SPA history fallback for extensionless paths inside /app.
    if (!extname(file)) {
      try {
        const index = join(root, 'index.html');
        await stat(index);
        return createReadStream(index).pipe(res.writeHead(200, { 'Content-Type': types['.html'], 'Cache-Control': 'no-store' }));
      } catch { /* fall through */ }
    }
    send(res, 404, 'text/plain', 'not found');
  }
}).listen(port, '127.0.0.1', () => {
  console.log(`original reference (read-only): http://127.0.0.1:${port}/app — /api proxied to ${apiOrigin}`);
});
