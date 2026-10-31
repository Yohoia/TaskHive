// Extracts the original Todos UI string tables into lib/locales/*.json.
// Source: ../todos/web-beautified/entry-1d22ce31f356e5dc91ba14d759c8d326.js, Metro modules
// 933 (en), 934 (zh), 935 (zh-TW), 936 (ja) and 937 (waiting tips, merged per locale under
// `waiting_tip` the way the original module 932 does). The tables are product copy from the
// original build, kept verbatim for fidelity and attributed in docs/DESKTOP.md.
// Run: node scripts/extract-locales.mjs (from src/renderer)
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const bundle = join(here, '../../../../todos/web-beautified/entry-1d22ce31f356e5dc91ba14d759c8d326.js');
const outDir = join(here, '../lib/locales');
const modules = { 933: 'en', 934: 'zh', 935: 'zh-TW', 936: 'ja', 937: 'waiting_tip' };

const lines = readFileSync(bundle, 'utf8').split('\n');
const found = {};
let start = -1;
for (let i = 0; i < lines.length; i++) {
  if (lines[i].startsWith('__d(')) start = i;
  const match = /^  (\d+),$/.exec(lines[i]);
  if (!match || !(match[1] in modules)) continue;
  const end = lines.findIndex((line, j) => j > i && line.startsWith(');'));
  const mod = { exports: {} };
  // Each module is a data-only `module.exports = {…}` factory; evaluate it with a stub __d.
  new Function('__d', lines.slice(start, end + 1).join('\n'))(factory => factory(null, null, null, null, mod, mod.exports, null));
  found[modules[match[1]]] = mod.exports;
}

const tips = found.waiting_tip;
mkdirSync(outDir, { recursive: true });
for (const locale of ['en', 'zh', 'zh-TW', 'ja']) {
  const table = found[locale];
  if (!table) throw new Error(`module for ${locale} not found`);
  const waiting = Object.fromEntries(Object.entries(tips).flatMap(([key, value]) => (value[locale] ? [[key, value[locale]]] : [])));
  writeFileSync(join(outDir, `${locale}.json`), `${JSON.stringify({ ...table, waiting_tip: waiting }, null, 1)}\n`);
  console.log(locale, Object.keys(table).length, 'sections');
}
