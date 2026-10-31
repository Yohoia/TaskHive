// Settings and team helpers, following the original's settings modules (web-beautified entry
// modules 1600 SETTINGS_TABS, 1598 notification prefs, 713/1111 API-key access, 1604 team members
// layout; the keymap rows live in lib/hotkeys.ts) and the local API (/api/user/*, /api/teams/:id).
import { api } from './api';
import type { MessageKey, Translate } from './i18n';
import { createStore } from './store';
import { getItem, setItem } from './storage';
import type { ApiKeyRow } from './stores';

// ── /settings tabs ────────────────────────────────────────────────────────────
export const SETTINGS_TABS = [
  { key: 'general', labelKey: 'settings.tab_general' },
  { key: 'account', labelKey: 'settings.tab_account' },
  { key: 'notifications', labelKey: 'settings.tab_notifications' },
  { key: 'api-keys', labelKey: 'settings.tab_api_keys' },
  { key: 'mcp', labelKey: 'settings.tab_mcp' },
  { key: 'shortcuts', labelKey: 'settings.tab_shortcuts' },
] as const satisfies readonly { key: string; labelKey: MessageKey }[];
export type SettingsTab = (typeof SETTINGS_TABS)[number]['key'];

// ── Notifications ─────────────────────────────────────────────────────────────
export const NOTIFICATION_KEYS = ['push', 'dailyDigest', 'weeklyDigest', 'failureEmail'] as const;
export type NotificationKey = (typeof NOTIFICATION_KEYS)[number];
export type NotificationPrefs = Record<NotificationKey, boolean>;

// Every preference defaults to on, as the original reads them.
export function notificationPrefsOf(stored: Record<string, boolean> | undefined): NotificationPrefs {
  return {
    push: stored?.push ?? true,
    dailyDigest: stored?.dailyDigest ?? true,
    weeklyDigest: stored?.weeklyDigest ?? true,
    failureEmail: stored?.failureEmail ?? true,
  };
}

// ── API keys ──────────────────────────────────────────────────────────────────
export const GIT_SCOPES = ['read', 'write'] as const;
export type GitScope = (typeof GIT_SCOPES)[number];
export interface McpTool { name: string; label: string; group: 'read' | 'write' }

export const gitEnabled = (key: ApiKeyRow): boolean => !!key.gitScopes?.length;
export const mcpEnabled = (key: ApiKeyRow): boolean => !!key.mcpTools?.length;

// Write implies read; dropping read drops write.
export function toggleGitScope(selected: ReadonlySet<string>, scope: GitScope): Set<string> {
  const next = new Set(selected);
  if (next.has(scope)) {
    next.delete(scope);
    if (scope === 'read') next.delete('write');
  } else {
    next.add(scope);
    if (scope === 'write') next.add('read');
  }
  return next;
}

export function mcpSelection(key: ApiKeyRow, tools: McpTool[]): Set<string> {
  return new Set(key.mcpTools?.includes('*') ? tools.map(tool => tool.name) : (key.mcpTools ?? []));
}

export function accessSummary(key: ApiKeyRow, tools: McpTool[], t: Translate): string {
  const git = gitEnabled(key) ? (key.gitScopes!.includes('write') ? t('account.git_read_write') : t('account.git_read')) : t('account.git_off');
  const selected = mcpSelection(key, tools);
  const mcp = mcpEnabled(key)
    ? tools.length > 0 && selected.size === tools.length ? t('account.mcp_all') : t('account.mcp_count', { n: key.mcpTools!.length })
    : t('account.mcp_off');
  return [git, tools.length > 0 ? mcp : null].filter(Boolean).join(' · ');
}

export async function fetchApiKeys(): Promise<ApiKeyRow[]> {
  return api<ApiKeyRow[]>('/api/user/api-keys');
}
export async function fetchMcpTools(): Promise<McpTool[]> {
  return api<McpTool[]>('/api/user/mcp-tools');
}
export async function createApiKey(body: { name: string; gitScopes?: string[]; mcpTools?: string[] }): Promise<ApiKeyRow & { key: string }> {
  return api<ApiKeyRow & { key: string }>('/api/user/api-keys', { method: 'POST', body });
}
export async function patchApiKey(id: string, patch: { gitScopes?: string[]; mcpTools?: string[] }): Promise<ApiKeyRow> {
  return api<ApiKeyRow>(`/api/user/api-keys/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch });
}
export async function revokeApiKey(id: string): Promise<void> {
  await api(`/api/user/api-keys/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

// ── Clipboard ─────────────────────────────────────────────────────────────────
export async function copyText(text: string): Promise<void> {
  await navigator.clipboard?.writeText(text);
}

// ── Team ──────────────────────────────────────────────────────────────────────
export interface TeamPlan {
  plan: string;
  local?: boolean;
  usage: { members: number; agents: number; projects: number; machines: number; storageBytes: number };
}
export async function fetchTeamPlan(teamId: string): Promise<TeamPlan> {
  return api<TeamPlan>(`/api/teams/${encodeURIComponent(teamId)}/plan`);
}
export async function fetchMemoryCounts(teamId: string): Promise<Record<string, number>> {
  return api<Record<string, number>>(`/api/teams/${encodeURIComponent(teamId)}/agents/memory-counts`).catch(() => ({}));
}
export async function patchTeam(teamId: string, patch: { name?: string; avatarStyle?: string }): Promise<void> {
  await api(`/api/teams/${encodeURIComponent(teamId)}`, { method: 'PATCH', body: patch });
}

// The team page's grid / org-chart toggle, persisted like the original (`tds.teamMembersLayout`).
export type TeamMembersLayout = 'list' | 'chart';
const LAYOUT_KEY = 'tds.teamMembersLayout';
const storedLayout = getItem(LAYOUT_KEY);
export const teamLayoutStore = createStore<TeamMembersLayout>(storedLayout === 'chart' ? 'chart' : 'list');
export function setTeamMembersLayout(layout: TeamMembersLayout): void {
  setItem(LAYOUT_KEY, layout);
  teamLayoutStore.set(layout);
}
