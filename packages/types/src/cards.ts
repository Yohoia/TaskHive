// Narrow recovery of index.ts:2049 (DocumentKind 'confirm' | 'input'), 2508–2531 (ConfirmItem,
// ConfirmPayload, parseConfirmPayload, InputPayload, SetSecretInput), 2566–2573 (UpdateTeamInput),
// 2639–2646 (parseInputPayload) and 2811–2815 (team secret limits). The recorded decision rides the
// Document's `answer`/`answeredAt` like a question's (web module 969 useDecisionRecord:
// `[{chosen:['confirmed'|'cancelled'|'submitted']}]`).
export interface ConfirmItem { id: string; label: string; subtitle?: string; detail?: string }
export interface ConfirmPayload { action: string; items: ConfirmItem[]; reason?: string }
export function parseConfirmPayload(content: string): ConfirmPayload | null {
  try { const parsed = JSON.parse(content) as ConfirmPayload; return parsed && typeof parsed.action === 'string' && Array.isArray(parsed.items) ? parsed : null; } catch { return null; }
}
export interface InputPayload { action: string; [key: string]: unknown }
export interface SetSecretInput extends InputPayload {
  action: 'set_secret'
  mode: 'create' | 'update'
  name: string
  description: string
  secretId?: string
  projectId?: string
  projectName?: string
}
export interface UpdateTeamInput extends InputPayload { action: 'update_team'; name?: string; charter?: string }
export function parseInputPayload(content: string): InputPayload | null {
  try { const parsed = JSON.parse(content) as InputPayload; return parsed && typeof parsed.action === 'string' ? parsed : null; } catch { return null; }
}
export type CardDecision = 'confirmed' | 'cancelled' | 'submitted';
export const cardDecisionOf = (doc: { answer?: { chosen: string[] }[] }): CardDecision | null => (doc.answer?.[0]?.chosen[0] as CardDecision | undefined) ?? null;
// The local server's confirm/input actions (the original confirm actions and a subset of input actions, see docs/API-CONTRACTS.md).
export const LOCAL_CONFIRM_ACTIONS = ['delete_todos', 'delete_agents', 'delete_secrets', 'delete_skills', 'delete_mcp_servers', 'delete_providers', 'delete_topics'] as const;
export const LOCAL_INPUT_ACTIONS = ['set_secret', 'update_team'] as const;
export const TEAM_SECRET_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
export const TEAM_SECRET_MAX_PER_TEAM = 50;
export const TEAM_SECRET_MAX_VALUE_BYTES = 64 * 1024;
export const TEAM_SECRET_MAX_DESCRIPTION_CHARS = 500;
