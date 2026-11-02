// Shell helpers: in-app route opening (entry modules 918/1072), chief links and labels (module
// 686/1070), the sidebar's project ordering (module 749), the topic selection that opens the
// workspace (ChiefThreadsProvider.select, module 1068) and the unread-topic set the
// notifications endpoint reports.
import { router } from 'expo-router';
import { api } from './api';
import { createStore } from './store';
import type { Translate } from './i18n';
import { chiefStore, newConversation, selectThread, switchTeam, teamsStore, type ChiefThread } from './stores';

// An app-relative href (desktop notification click, deep link): same path → only the params
// change, otherwise push. Anything off-origin is refused.
export function toRoutePath(href: string): string | null {
  try {
    const url = new URL(href, window.location.origin);
    if (url.origin !== window.location.origin) return null;
    // The export is mounted at /app; routes are relative to it.
    const path = url.pathname.replace(/^\/app(?=\/|$)/, '') || '/';
    return path + url.search;
  } catch {
    return null;
  }
}

export function openRoutePath(href: string): boolean {
  const path = toRoutePath(href);
  if (!path) return false;
  const url = new URL(path, window.location.origin);
  const current = window.location.pathname.replace(/^\/app(?=\/|$)/, '') || '/';
  if (url.pathname === current) router.setParams(Object.fromEntries(url.searchParams));
  else router.push(path as never);
  return true;
}

// Top-level destinations from the sidebar: the stack goes back to the workspace and the
// destination is pushed over it (the original's openTopLevel), so it never grows unbounded.
export function openTopLevel(href: string): void {
  const current = typeof window === 'undefined' ? null : window.location.pathname.replace(/^\/app(?=\/|$)/, '') || '/';
  if (current === href) return;
  if (current !== '/') router.dismissTo('/');
  if (href !== '/') router.push(href as never);
}

export const chiefHref = (teamId: string, threadId?: string | null): string => {
  const params = new URLSearchParams({ team: teamId });
  if (threadId) params.set('id', threadId);
  return `/app/chat?${params}`;
};

export const threadLabel = (t: Translate, thread: Pick<ChiefThread, 'title'> | null | undefined): string =>
  thread?.title ?? t('chief.untitled_conversation');

// Picking a topic shows it in the workspace.
export function selectTopic(threadId: string): void {
  selectThread(threadId);
  openTopLevel('/');
}

export function startNewTopic(): void {
  newConversation();
  openTopLevel('/');
}

// A deep link may name another team: switch first, then pick the thread.
export function selectThreadIn(threadId: string | null, teamId: string | null): void {
  if (teamId && teamId !== teamsStore.get().teamId && teamsStore.get().teams.some(team => team.id === teamId)) switchTeam(teamId);
  if (threadId) chiefStore.set(prev => ({ ...prev, selected: threadId }));
}

export const SIDEBAR_PROJECT_LIMIT = 5;

// Pinned projects first (in pin order), then the rest; collapsed lists keep the active one.
export function sidebarProjects<T extends { id: string }>(rows: T[], pinned: string[], { expanded, activeId, limit = SIDEBAR_PROJECT_LIMIT }: {
  expanded: boolean; activeId?: string | null; limit?: number;
}): { visible: T[]; hidden: number } {
  const ordered = [...pinned.flatMap(id => rows.filter(row => row.id === id)), ...rows.filter(row => !pinned.includes(row.id))];
  if (expanded) return { visible: ordered, hidden: Math.max(0, ordered.length - limit) };
  const visible = ordered.slice(0, limit);
  const active = ordered.find(row => row.id === activeId);
  if (active && !visible.includes(active)) visible.push(active);
  return { visible, hidden: ordered.length - visible.length };
}

// Persisted unread Chief replies and watched-task notices.
export const unreadThreadsStore = createStore<Set<string>>(new Set());
export async function loadUnreadThreads(teamId: string): Promise<void> {
  const data = await api<{ unreadThreadIds: string[] }>(`/api/teams/${encodeURIComponent(teamId)}/notifications`).catch(() => null);
  if (teamsStore.get().teamId === teamId) unreadThreadsStore.set(new Set(data?.unreadThreadIds ?? []));
}
export async function markThreadRead(teamId: string, threadId: string): Promise<void> {
  const data = await api<{ unreadThreadIds: string[] }>(`/api/teams/${encodeURIComponent(teamId)}/notifications`, { method: 'PATCH', body: { threadId } });
  if (teamsStore.get().teamId === teamId) unreadThreadsStore.set(new Set(data.unreadThreadIds));
}
