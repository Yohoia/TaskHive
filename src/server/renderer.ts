import { readFile, stat } from 'node:fs/promises';
import { resolve, sep, extname } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';

const types: Record<string, string> = {
  '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8', '.json': 'application/json', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.ico': 'image/x-icon',
};

// Shown until the rewritten Expo frontend has been exported to out/renderer.
const placeholder = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>TaskHive</title>
<style>body{margin:0;display:grid;place-items:center;min-height:100vh;font:15px/1.7 system-ui,sans-serif;background:#faf7f2;color:#18181b}
@media (prefers-color-scheme:dark){body{background:#18181b;color:#faf7f2}}main{max-width:480px;padding:24px}code{font-family:ui-monospace,monospace}</style>
</head><body><main><h2>TaskHive 前端尚未构建</h2><p>新的 Expo 前端正在编写中，还没有导出到 <code>out/renderer</code>。本地服务与 API 正常运行，可访问 <code>/api/health</code> 确认。</p></main></body></html>`;

// rendererRoot is out/renderer: the Expo web export of src/renderer, mounted at /app.
export async function serveRenderer(req: IncomingMessage, res: ServerResponse, rendererRoot: string, pathname: string): Promise<boolean> {
  if (pathname === '/favicon.svg') return sendFile(req, res, resolve(rendererRoot, 'favicon.svg'), 'no-cache');
  if (pathname !== '/app' && !pathname.startsWith('/app/')) return false;
  let path: string;
  try { path = decodeURIComponent(pathname.slice(4)); } catch { res.writeHead(400); res.end(); return true; }
  const file = resolve(rendererRoot, `.${path || '/'}`);
  if (!file.startsWith(resolve(rendererRoot) + sep) && file !== resolve(rendererRoot)) { res.writeHead(400); res.end(); return true; }
  // Expo export puts content-hashed files under _expo/ and assets/, so those may be cached forever.
  if (extname(path)) return sendFile(req, res, file, path.startsWith('/_expo/') || path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache');
  try {
    const html = await readFile(resolve(rendererRoot, 'index.html'));
    res.writeHead(200, { 'content-type': types['.html'], 'cache-control': 'no-store' });
    res.end(req.method === 'HEAD' ? undefined : html);
  } catch {
    res.writeHead(503, { 'content-type': types['.html'], 'cache-control': 'no-store' });
    res.end(req.method === 'HEAD' ? undefined : placeholder);
  }
  return true;
}

async function sendFile(req: IncomingMessage, res: ServerResponse, file: string, cacheControl: string): Promise<boolean> {
  try {
    if (!(await stat(file)).isFile()) throw new Error('Not a file');
    const bytes = await readFile(file);
    res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream', 'cache-control': cacheControl });
    res.end(req.method === 'HEAD' ? undefined : bytes);
  } catch { res.writeHead(404); res.end('Asset not found'); }
  return true;
}
