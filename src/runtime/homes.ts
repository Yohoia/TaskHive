// Runtime-owned data stays in TaskHive. Existing CLI sign-ins/config are read, never rewritten.
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseEnv } from 'node:util';
import { isMap, isSeq, parseDocument, visit } from 'yaml';
export function readObject(file: string): any { try { const value = JSON.parse(readFileSync(file, 'utf8')); return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; } catch { return {}; } }
export function privateFile(file: string, value: unknown, raw = false): void { mkdirSync(dirname(file), { recursive: true, mode: 0o700 }); writeFileSync(file, raw ? String(value) : JSON.stringify(value), { mode: 0o600 }); }
export const ownerCodexHome = () => process.env.CODEX_HOME || join(homedir(), '.codex');
export function codexHome(root: string): string {
  const home = join(root, 'codex-home'); mkdirSync(home, { recursive: true, mode: 0o700 });
  const auth = join(ownerCodexHome(), 'auth.json'); const target = join(home, 'auth.json');
  if (existsSync(auth) && !existsSync(target)) symlinkSync(auth, target);
  return home;
}
export function claudeAuth() {
  const config = readObject(join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'settings.json'));
  return { env: Object.fromEntries(Object.entries(config.env ?? {}).filter((entry): entry is [string, string] => typeof entry[1] === 'string')), settings: typeof config.apiKeyHelper === 'string' ? { apiKeyHelper: config.apiKeyHelper } : {} };
}
export const ownerDshHome = () => process.env.DSH_HOME || join(homedir(), '.dsh');
export function dshLogin(): { apiKey: boolean; account: boolean; custom: boolean; env: Record<string, string> } {
  let doc: any = {}; try { doc = parseDocument(readFileSync(join(ownerDshHome(), '.credentials.yaml'), 'utf8')).toJSON() ?? {}; } catch { /* absent */ }
  let dotenv: NodeJS.Dict<string> = {}; try { dotenv = parseEnv(readFileSync(join(ownerDshHome(), '.env'), 'utf8')); } catch { /* optional */ }
  const env: Record<string, string> = {};
  const credential = (key: string) => { const value = process.env[key] ?? dotenv[key]; if (value?.trim()) env[key] = value; return !!value?.trim(); };
  let custom = false;
  for (const row of dshModelRoutes()) for (const provider of Object.values(row.config?.providers ?? {}) as any[]) {
    if (!provider || provider.disabled === true) continue;
    const configured = typeof provider.apiKeyEnv === 'string' ? credential(provider.apiKeyEnv) : typeof provider.apiKey === 'string' && !!provider.apiKey.trim();
    custom = configured || custom;
  }
  const apiKey = credential('DEEPSEEK_API_KEY') || !!(doc.DEEPSEEK_API_KEY || doc.refs?.DEEPSEEK_API_KEY);
  return { apiKey, account: !!doc.records?.['deepseek-account-platform/default'], custom, env };
}
function dshModelRoutes(): any[] {
  const rows = new Map<string, any>();
  for (const layer of ['profiles/headless', 'profiles/desktop', 'profiles/web', '']) {
    try {
      const doc = parseDocument(readFileSync(join(ownerDshHome(), layer, 'cordis.patch.yml'), 'utf8'));
      if (doc.errors.length || !isSeq(doc.contents)) continue;
      for (const item of doc.contents.items) {
        if (!isMap(item) || !String(item.get('id')).startsWith('llm-')) continue;
        let executable = false; visit(item, { Node: (_, node) => { if (node.tag?.endsWith(':js')) { executable = true; return visit.BREAK; } } });
        if (!executable) rows.set(String(item.get('id')), item.toJSON());
      }
    } catch { /* optional owner layer */ }
  }
  return [...rows.values()];
}
export function dshPatch(file: string, instructions = ''): void {
  const credentials = join(ownerDshHome(), '.credentials.yaml');
  privateFile(file, [...dshModelRoutes(), ...(existsSync(credentials) ? [{ id: 'credentials', config: { path: credentials } }] : []),
    { id: 'system-prompt', config: { personaPrefix: `You are a coding agent powered by the {{model}} model.\n\n${instructions.replaceAll('{{', '{\u200b{')}` } }]);
}
export const ownerZcodeBase = () => process.env.ZCODE_DATA_BASE_DIR || homedir();
export const ownerZcodeDir = () => join(ownerZcodeBase(), '.zcode/v2');
export const ownerZcodeProviderFile = () => process.env.ZCODE_PERSONAL_PROVIDER_CONFIG_FILE || join(ownerZcodeDir(), 'provider_config.json');
export function zcodeCredentials() { return readObject(join(ownerZcodeDir(), 'credentials.json')); }
export function zcodeCredentialSecret(): string {
  let user = 'unknown'; try { user = userInfo().username; } catch { /* no passwd record */ }
  return process.env.ZCODE_CREDENTIAL_SECRET || `zcode-credential-fallback:${process.platform}:${homedir()}:${user}`;
}
export function zcodeCatalogFiles(): string[] {
  const files: string[] = [];
  const walk = (dir: string, depth: number) => { let entries; try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries.slice(0, 100)) { const path = join(dir, entry.name); if (entry.isDirectory() && depth < 3) walk(path, depth + 1); else if (entry.name === 'zcode-builtin.json') files.push(path); } };
  walk(join(ownerZcodeDir(), 'runtime/provider'), 0);
  return files.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs).slice(0, 1);
}
export function zcodeProviderConfig(modelId: string): any {
  const base = readObject(ownerZcodeProviderFile()); const slash = modelId.indexOf('/');
  return { ...base, schemaVersion: base.schemaVersion ?? 1, config: { ...base.config, ...(slash > 0 ? { defaultModelSelection: { providerId: modelId.slice(0, slash), modelId: modelId.slice(slash + 1) } } : {}) } };
}
