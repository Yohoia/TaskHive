// Helpers shared by the todo detail and project pages: tag palette (entry modules 710/1160),
// task-list markers in a spec (module 698), todo links (todoHref/absoluteUrl), the list/grid
// preference (module 1507, `tds.todosLayout`), owner candidates (module 1512) and project pins.
import { ApiError, api } from './api';
import { bcp47, type Locale } from './i18n';
import { createStore } from './store';
import { getItem, setItem } from './storage';
import { patchMe, userStore, type Actor, type Member } from './stores';
import type { Todo } from '../../../packages/types/src/todo';
import { actorName } from '../../../packages/core/src/avatar';

export const DEFAULT_TAG_COLOR = '#6366f1';
export const TAG_FALLBACK_COLOR = '#64748b';
export const TAG_COLORS = [DEFAULT_TAG_COLOR, '#8b5cf6', '#10b981', '#f59e0b', '#f43f5e', '#06b6d4', '#f97316', '#64748b'];

// Tags store a hex colour; anything else (older rows) falls back to slate.
export function tagColor(color: string | null | undefined): string {
  return color && color.startsWith('#') ? color : TAG_FALLBACK_COLOR;
}

export function tagUsageCounts(todos: Todo[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const todo of todos) for (const tagId of todo.tagIds ?? []) counts[tagId] = (counts[tagId] ?? 0) + 1;
  return counts;
}

// `- [ ]` / `1. [x]` items outside fenced code, in document order.
const TASK_ITEM = /^((?:[ \t]*>)*[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+)\[([ xX])\](?=[ \t\r]|$)/;
const FENCE_OPEN = /^[ \t]*(`{3,}|~{3,})/;

export function findTaskMarkers(text: string): { at: number; checked: boolean }[] {
  const markers: { at: number; checked: boolean }[] = [];
  let fence: RegExp | null = null;
  let offset = 0;
  for (const line of text.split('\n')) {
    const open = FENCE_OPEN.exec(line)?.[1];
    if (fence) {
      if (fence.test(line)) fence = null;
    } else if (open) {
      fence = new RegExp(`^[ \\t]*${open[0]}{${open.length},}[ \\t\\r]*$`);
    } else {
      const match = TASK_ITEM.exec(line);
      if (match) markers.push({ at: offset + match[1].length, checked: match[2] !== ' ' });
    }
    offset += line.length + 1;
  }
  return markers;
}

// Original module 698: disguise task markers as code spans before marked lexes the list.
// This preserves the same source indexes used by setTaskChecked, including nested quotes/lists.
export function markTaskItems(text: string): string {
  let result = ''; let offset = 0;
  for (const [index, marker] of findTaskMarkers(text).entries()) {
    result += text.slice(offset, marker.at) + '`\ue001' + (marker.checked ? 'x' : '-') + index + '`';
    offset = marker.at + 3;
  }
  return result + text.slice(offset);
}

export function setTaskChecked(text: string, index: number, checked: boolean): string {
  const marker = findTaskMarkers(text)[index];
  return marker ? text.slice(0, marker.at) + (checked ? '[x]' : '[ ]') + text.slice(marker.at + 3) : text;
}

export const todoHref = (todoId: string): string => `/app/todo/${todoId}`;

export function absoluteUrl(path: string): string {
  return typeof window !== 'undefined' && window.location?.origin ? window.location.origin + path : path;
}

export async function copyText(value: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    return false;
  }
}

// 404/403 mean the task (or project) is gone or out of reach; anything else is a load failure.
export function isMissing(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 404 || error.status === 403);
}

// The creation stamp of the detail page: the year only when it is not this year.
export function createdStamp(ts: number, locale: Locale): string {
  const date = new Date(ts);
  return date.toLocaleString(bcp47(locale), {
    year: date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

export type TodosLayout = 'list' | 'grid';
const LAYOUT_KEY = 'tds.todosLayout';
export const todosLayoutStore = createStore<TodosLayout>(getItem(LAYOUT_KEY) === 'grid' ? 'grid' : 'list');
export function setTodosLayout(layout: TodosLayout): void {
  if (layout === todosLayoutStore.get()) return;
  setItem(LAYOUT_KEY, layout);
  todosLayoutStore.set(layout);
}

export interface OwnerOption { value: string; label: string; actor: Actor | null; subtitle?: string }

// People only, yourself first (labelled "Me"), then by name.
export function ownerOptions(members: Member[], myId: string | undefined, meLabel: string): OwnerOption[] {
  return members
    .filter(member => member.memberType === 'user' && member.actor)
    .sort((a, b) => Number(b.actorId === myId) - Number(a.actorId === myId) || a.actor!.displayName.localeCompare(b.actor!.displayName))
    .map(member => ({
      value: member.actorId,
      label: member.actorId === myId ? meLabel : actorName(member.actor!) || member.actorId,
      actor: member.actor ?? null,
      subtitle: member.actor?.email ?? undefined,
    }));
}

// The agent assigned to a phase; plan falls back to the build agent (module 689 assignedAgent).
export function assignedAgentId(assignment: Todo['assignment'], phase: 'plan' | 'build'): string | null {
  return assignment?.[phase]?.agentId ?? assignment?.build?.agentId ?? null;
}

export function findActor(members: Member[], actorId: string | null | undefined): Actor | null {
  if (!actorId) return null;
  return members.find(member => member.actorId === actorId)?.actor ?? null;
}

// Pin/unpin a project for the current user (PATCH /api/user/me {pinnedProjectIds}); throws.
export async function togglePinProject(projectId: string): Promise<void> {
  const me = userStore.get().me ?? await api<{ pinnedProjectIds?: string[] }>('/api/user/me');
  const pinned = me.pinnedProjectIds ?? [];
  await patchMe({ pinnedProjectIds: pinned.includes(projectId) ? pinned.filter(id => id !== projectId) : [...pinned, projectId] });
}

// A project icon picked from disk, scaled to a 128px square PNG data URL (the local server stores
// it inline). Resolves null when the picker is dismissed or the file is not an image.
export function pickIconDataUrl(): Promise<string | null> {
  return new Promise(resolve => {
    if (typeof document === 'undefined') { resolve(null); return; }
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/webp,image/gif';
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) { resolve(null); return; }
      const url = URL.createObjectURL(file);
      const image = new window.Image();
      image.onload = () => {
        const side = 128;
        const canvas = document.createElement('canvas');
        canvas.width = side;
        canvas.height = side;
        const scale = Math.max(side / image.width, side / image.height);
        const width = image.width * scale;
        const height = image.height * scale;
        canvas.getContext('2d')?.drawImage(image, (side - width) / 2, (side - height) / 2, width, height);
        URL.revokeObjectURL(url);
        resolve(canvas.toDataURL('image/png'));
      };
      image.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
      image.src = url;
    };
    input.click();
  });
}
