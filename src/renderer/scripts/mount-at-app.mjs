// Post-export mount patch: this SDK's `web.output:"single"` template writes asset URLs without
// the `web.basePath` prefix (/_expo/...), while the app is served under /app (the original build's
// index.html carried absolute /app/... URLs for the same reason — its own comment notes the mount
// has no trailing slash). This rewrites the two asset references in the exported index.html.
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const file = resolve(process.argv[2] ?? '../../out/renderer', 'index.html');
let html = await readFile(file, 'utf8');
const before = html;
html = html
  .replace(/(src|href)="\/_expo\//g, '$1="/app/_expo/')
  .replace(/(src|href)="\/assets\//g, '$1="/app/assets/');
if (html === before) {
  console.warn('  mount-at-app: no /_expo or /assets URLs found in index.html — nothing rewritten');
} else {
  await writeFile(file, html);
  console.log('  mount-at-app: rewrote asset URLs to /app in index.html');
}
