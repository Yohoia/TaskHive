// Resource-page helpers rebuilt from the original's shared modules: the agent permission constants
// (web-beautified entry module 689 / recovered types/index.ts), the provider model-row editor
// state (module 737 modelRowsFromDefs/modelRowsToDefs), skill import rules (modules 1579/1582)
// and the skill list filter (module 750).
import { api } from './api';
import type { SkillRow } from './stores';

export const ALL_SECRETS = '*';
export const AGENT_CONFIGURABLE_TOOLS = ['remote_shell', 'merge_branch', 'create_tag', 'push_branch', 'create_skill', 'update_skill'] as const;
export type AgentConfigurableTool = (typeof AGENT_CONFIGURABLE_TOOLS)[number];
export const AGENT_DESCRIPTION_MAX_CHARS = 800;
export const MAX_SKILLS_PER_BUILD = 10;
export const MAX_MCP_SERVERS_PER_AGENT = 10;

export const MODEL_PROVIDER_ID_RE = /^[a-z][a-z0-9_-]*$/;
export const MODEL_PROVIDER_MAX_MODELS = 200;
export const MCP_SERVER_SLUG_RE = /^[a-z][a-z0-9_-]*$/;
export const defaultMaxTokens = (reasoning: boolean): number => (reasoning ? 64000 : 16384);

// Bearer auth is a choice only for the non-OpenAI protocols.
export const offersAuthHeader = (api: string): boolean => api !== 'openai-completions' && api !== 'openai-responses';

export const API_TYPE_LABELS: Record<string, string> = {
  'openai-completions': 'OpenAI Completions',
  'openai-responses': 'OpenAI Responses',
  'anthropic-messages': 'Anthropic Messages',
  'google-generative-ai': 'Google Generative AI',
};

// A provider model as stored (pi's model definition subset the form edits).
export interface ModelDef {
  id: string; name?: string; contextWindow?: number; maxTokens?: number; reasoning?: boolean;
  thinkingLevelMap?: Record<string, string | null>; input?: string[];
  // Older rows may carry these instead.
  modelId?: string; label?: string;
}

// The editor's row: numbers as text, the thinking cap as a level.
export interface ModelRow {
  key: string; id: string; name: string; contextWindow: string; maxTokens: string;
  reasoning: boolean; thinkingCap: ThinkingCap; image: boolean;
}

export const THINKING_CAPS = ['high', 'xhigh', 'max'] as const;
export type ThinkingCap = (typeof THINKING_CAPS)[number];
const CAP_MAPS: Record<ThinkingCap, Record<string, string> | undefined> = {
  high: undefined,
  xhigh: { xhigh: 'xhigh' },
  max: { xhigh: 'xhigh', max: 'max' },
};

let rowSeq = 0;
const rowKey = () => `m${++rowSeq}`;
const numText = (value?: number) => (value ? String(value) : '');
const positiveInt = (value: string) => {
  const n = Number(value.trim());
  return value.trim() && Number.isInteger(n) && n > 0 ? n : undefined;
};
export const digitsOnly = (value: string) => value.replace(/[^0-9]/g, '');

export function emptyModelRow(): ModelRow {
  return { key: rowKey(), id: '', name: '', contextWindow: '', maxTokens: '', reasoning: false, thinkingCap: 'high', image: false };
}

export function modelRowsFromDefs(defs: ModelDef[]): ModelRow[] {
  return defs.map(def => ({
    key: rowKey(),
    id: def.id ?? def.modelId ?? '',
    name: def.name ?? def.label ?? '',
    contextWindow: numText(def.contextWindow),
    maxTokens: numText(def.maxTokens),
    reasoning: !!def.reasoning,
    thinkingCap: def.thinkingLevelMap?.max != null ? 'max' : def.thinkingLevelMap?.xhigh != null ? 'xhigh' : 'high',
    image: !!def.input?.includes('image'),
  }));
}

export function modelRowsToDefs(rows: ModelRow[]): ModelDef[] {
  return rows.filter(row => row.id.trim()).map(row => {
    const contextWindow = positiveInt(row.contextWindow);
    const maxTokens = positiveInt(row.maxTokens);
    const map = CAP_MAPS[row.thinkingCap];
    return {
      id: row.id.trim(),
      ...(row.name.trim() ? { name: row.name.trim() } : {}),
      ...(contextWindow ? { contextWindow } : {}),
      ...(maxTokens ? { maxTokens } : {}),
      ...(row.reasoning ? { reasoning: true, ...(map ? { thinkingLevelMap: map } : {}) } : {}),
      input: row.image ? ['text', 'image'] : ['text'],
    };
  });
}

export const upsertModelRow = (rows: ModelRow[], row: ModelRow): ModelRow[] =>
  rows.some(item => item.key === row.key) ? rows.map(item => (item.key === row.key ? row : item)) : [...rows, row];

// Skills.
export const MAX_SKILL_UPLOAD_BYTES = 10 * 1024 * 1024;
export const SKILL_SCAN_ROOTS = ['~/.claude/skills', '~/.agents/skills', '~/.codex/skills', '~/.cursor/skills'];
export const isSkillMd = (path: string): boolean => (path.split('/').pop() ?? '').toUpperCase() === 'SKILL.MD';
export const skillNameKey = (name: string): string => name.trim().toLowerCase();

export const SKILL_SORT_KEYS = ['default', 'created', 'updated'] as const;
export type SkillSort = (typeof SKILL_SORT_KEYS)[number];

export function filterSkills(skills: SkillRow[], query: string, sort: SkillSort): SkillRow[] {
  const matched = skills.filter(skill => !query || skill.name.toLowerCase().includes(query) || (skill.description ?? '').toLowerCase().includes(query));
  if (sort === 'default') return matched;
  return [...matched].sort((a, b) => (sort === 'created' ? b.createdAt - a.createdAt : (b.updatedAt ?? 0) - (a.updatedAt ?? 0)));
}

// A picked folder's files grouped into skills: the folder itself when SKILL.md sits at its top,
// otherwise each direct subfolder that has one.
export interface PickedFile { path: string; file: File }
export function groupSkillFolders(files: PickedFile[]): { folder: string; files: PickedFile[] }[] {
  const visible = files.filter(item => !item.path.split('/').some(part => part.startsWith('.')));
  if (visible.some(item => !item.path.includes('/') && isSkillMd(item.path))) return [{ folder: '', files: visible }];
  const groups = new Map<string, { folder: string; files: PickedFile[] }>();
  for (const item of visible) {
    const slash = item.path.indexOf('/');
    if (slash < 0) continue;
    const folder = item.path.slice(0, slash);
    const group = groups.get(folder) ?? { folder, files: [] };
    group.files.push({ path: item.path.slice(slash + 1), file: item.file });
    groups.set(folder, group);
  }
  return [...groups.values()]
    .filter(group => group.files.some(item => !item.path.includes('/') && isSkillMd(item.path)))
    .sort((a, b) => a.folder.localeCompare(b.folder));
}

// The browser folder picker (webkitdirectory), paths relative to the picked folder.
export function pickFolder(): Promise<{ folderName: string; files: PickedFile[] } | null> {
  return new Promise(resolve => {
    if (typeof document === 'undefined') return resolve(null);
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.setAttribute('webkitdirectory', '');
    input.setAttribute('directory', '');
    input.addEventListener('change', () => {
      const list = Array.from(input.files ?? []);
      if (list.length === 0) return resolve(null);
      const files = list.map(file => ({ file, path: file.webkitRelativePath.split('/').slice(1).join('/') || file.name }));
      resolve({ folderName: list[0]?.webkitRelativePath.split('/')[0] ?? '', files });
    });
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
}

// The local server stores skill files as JSON: name, size and the text content.
export interface SkillUploadFile { name: string; size: number; content: string }
export async function skillFilesFromPicked(files: PickedFile[]): Promise<SkillUploadFile[]> {
  return Promise.all(files.map(async item => ({ name: item.path, size: item.file.size, content: await item.file.text() })));
}
export function skillFilesFromBytes(files: { path: string; data: Uint8Array }[]): SkillUploadFile[] {
  const decoder = new TextDecoder();
  return files.map(file => ({ name: file.path, size: file.data.byteLength, content: decoder.decode(file.data) }));
}

// Create a skill, or replace an existing one's name/description/files (the original's uploadSkill:
// POST /api/skills, PUT /api/teams/:t/skills/:id).
export async function uploadSkill(input: { teamId: string; skillId?: string; name: string; description: string; files: SkillUploadFile[] }): Promise<SkillRow> {
  const { teamId, skillId, name, description, files } = input;
  return skillId
    ? api<SkillRow>(`/api/teams/${encodeURIComponent(teamId)}/skills/${encodeURIComponent(skillId)}`, { method: 'PUT', body: { name, description, files } })
    : api<SkillRow>('/api/skills', { method: 'POST', body: { teamId, name, description, files } });
}
