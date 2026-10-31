// Global search, after the original's GlobalSearchProvider/Host/Modal (entry modules 1238–1241):
// three scopes (all ⌘K, todos ⌘P, topics ⌘J — the same key again closes, another key switches,
// Tab cycles), ↑↓ to move and Enter to open. "All" mixes the server's todo/project/member hits
// (`/api/teams/:id/search`) with locally matched topics and the "Go to" actions; "Todos" with an
// empty query lists the recent unfinished todos.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal as RNModal, Pressable, ScrollView, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { router } from 'expo-router';
import { api } from '../../lib/api';
import { createStore, useStore } from '../../lib/store';
import { useT, type TKey } from '../../lib/i18n';
import { hotkeyLabel, useGlobalHotkey, type HotkeyId } from '../../lib/hotkeys';
import { membersStore, openNewTodo, progressStore, projectsStore, teamsStore, threadsStore, type ChiefThread } from '../../lib/stores';
import { selectTopic, threadLabel } from '../../lib/shell';
import { phaseDotClass } from '../../lib/phase';
import { relativeTime } from '../../lib/relTime';
import { avatarInitial } from '../../../../packages/core/src/avatar';
import type { TodoPhase } from '../../../../packages/types/src/todo';
import { Icon, type IconName } from '../icons';
import { ProjectAvatar } from '../ProjectAvatar';

export const SEARCH_SCOPES = ['all', 'todos', 'threads'] as const;
export type SearchScope = (typeof SEARCH_SCOPES)[number];

const searchStore = createStore<{ visible: boolean; scope: SearchScope }>({ visible: false, scope: 'all' });

export function openSearch(_source: string, scope: SearchScope = 'all'): void {
  searchStore.set({ visible: true, scope });
}

const closeSearch = () => searchStore.set(prev => ({ ...prev, visible: false }));

const SCOPE_META: Record<SearchScope, { labelKey: TKey; placeholderKey: TKey; hotkey: HotkeyId }> = {
  all: { labelKey: 'search.scope_all', placeholderKey: 'search.placeholder', hotkey: 'search' },
  todos: { labelKey: 'search.scope_todos', placeholderKey: 'search.placeholder_todos', hotkey: 'searchTodos' },
  threads: { labelKey: 'search.scope_threads', placeholderKey: 'search.placeholder_threads', hotkey: 'searchThreads' },
};

interface Action { key: string; labelKey: TKey; icon: IconName; needsProject?: boolean; run: () => void }
const ACTIONS: Action[] = [
  { key: 'new_todo', labelKey: 'sidebar.new_task', icon: 'todoMention', needsProject: true, run: () => openNewTodo() },
  { key: 'workspace', labelKey: 'sidebar.workspace', icon: 'kanban', run: () => router.navigate('/') },
  { key: 'schedules', labelKey: 'schedule.title', icon: 'clock', run: () => router.navigate('/schedules') },
  { key: 'team', labelKey: 'search.team_page', icon: 'users', run: () => router.navigate('/team') },
  { key: 'mcp', labelKey: 'sidebar.connections', icon: 'grid', run: () => router.navigate('/resources/connections') },
  { key: 'skills', labelKey: 'sidebar.skills', icon: 'puzzle', run: () => router.navigate('/resources/skills') },
  { key: 'secrets', labelKey: 'sidebar.secrets', icon: 'key', run: () => router.navigate('/resources/secrets') },
  { key: 'machines', labelKey: 'sidebar.machines', icon: 'machine', run: () => router.navigate('/resources/machines') },
  { key: 'providers', labelKey: 'sidebar.providers', icon: 'layers', run: () => router.navigate('/resources/providers') },
  { key: 'settings', labelKey: 'sidebar.settings', icon: 'settings', run: () => router.navigate('/settings') },
  { key: 'account', labelKey: 'sidebar.account', icon: 'person', run: () => router.navigate({ pathname: '/settings', params: { tab: 'account' } }) },
  { key: 'api_keys', labelKey: 'sidebar.api_keys', icon: 'key', run: () => router.navigate({ pathname: '/settings', params: { tab: 'api-keys' } }) },
];

interface TodoHit { kind: 'todo'; id: string; name: string; seqNum: number; phase: TodoPhase; projectId: string; updatedAt: number }
interface ProjectHit { kind: 'project'; id: string; name: string }
interface MemberHit { kind: 'member'; id: string; name: string; memberType?: 'user' | 'agent' }
type Hit = TodoHit | ProjectHit | MemberHit;
type Result = Hit | { kind: 'thread'; thread: ChiefThread } | { kind: 'action'; action: Action };

const SECTION_KEY: Record<Result['kind'], TKey> = {
  todo: 'chat.mention_todos', thread: 'sidebar.conversations', project: 'chat.mention_projects',
  member: 'search.members', action: 'search.go_to',
};
const LISTED = new Set<Result['kind']>(['todo', 'thread']);
const ALL_THREAD_LIMIT = 5;
const isBlank = (query: string) => query.replace(/^#/, '') === '';
const usesServer = (scope: SearchScope, query: string) => scope === 'todos' || (scope === 'all' && !isBlank(query));

const resultKey = (result: Result) => (result.kind === 'action' ? `action:${result.action.key}` : result.kind === 'thread' ? `thread:${result.thread.id}` : `${result.kind}:${result.id}`);

export function GlobalSearchHost({ enabled }: { enabled: boolean }) {
  const { visible, scope } = useStore(searchStore);
  const toggle = (next: SearchScope) => {
    if (!visible) openSearch('hotkey', next);
    else if (scope === next) closeSearch();
    else searchStore.set({ visible: true, scope: next });
  };
  useGlobalHotkey(enabled ? () => toggle('all') : null, 'search');
  useGlobalHotkey(enabled ? () => toggle('todos') : null, 'searchTodos');
  useGlobalHotkey(enabled ? () => toggle('threads') : null, 'searchThreads');
  if (!enabled || !visible) return null;
  return <SearchModal scope={scope} onScope={next => searchStore.set({ visible: true, scope: next })} />;
}

function SearchModal({ scope, onScope }: { scope: SearchScope; onScope: (scope: SearchScope) => void }) {
  const { t, locale } = useT();
  const { width } = useWindowDimensions();
  const desktop = width >= 768;
  const { teamId } = useStore(teamsStore);
  const projects = useStore(projectsStore);
  const members = useStore(membersStore);
  const threads = useStore(threadsStore);
  const { todos } = useStore(progressStore);
  const inputRef = useRef<TextInput>(null);
  const [query, setQuery] = useState('');
  const trimmed = query.trim();
  const [debounced, setDebounced] = useState(trimmed);
  const [hits, setHits] = useState<{ scope: SearchScope; hits: Hit[] } | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [cursor, setCursor] = useState(0);
  const latest = useRef(0);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(trimmed), 250);
    return () => clearTimeout(timer);
  }, [trimmed]);

  useEffect(() => {
    const request = ++latest.current;
    if (!teamId || !usesServer(scope, debounced) || isBlank(debounced)) {
      setHits(null);
      setLoading(false);
      setFailed(false);
      return;
    }
    setLoading(true);
    const kind = scope === 'todos' ? '&kind=todo' : '';
    api<{ hits: Hit[] }>(`/api/teams/${encodeURIComponent(teamId)}/search?q=${encodeURIComponent(debounced)}${kind}`)
      .then(data => {
        if (request !== latest.current) return;
        setHits({ scope, hits: data.hits });
        setFailed(false);
      })
      .catch(() => { if (request === latest.current) setFailed(true); })
      .finally(() => { if (request === latest.current) setLoading(false); });
  }, [teamId, debounced, scope]);

  const blank = isBlank(trimmed);
  // An empty todo search lists the recent unfinished todos (the server has no "recent" query).
  const serverHits = useMemo<Hit[]>(() => {
    if (scope === 'todos' && blank) {
      return todos
        .filter(todo => todo.phase !== 'done')
        .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
        .slice(0, 20)
        .map(todo => ({ kind: 'todo', id: todo.id, name: todo.title, seqNum: todo.seqNum, phase: todo.phase, projectId: todo.projectId, updatedAt: todo.updatedAt ?? todo.createdAt }));
    }
    return hits?.scope === scope ? hits.hits : [];
  }, [scope, blank, todos, hits]);
  const pending = usesServer(scope, trimmed) && !blank && (trimmed !== debounced || loading);

  const results = useMemo<Result[]>(() => {
    const lower = trimmed.toLowerCase();
    const topicResults: Result[] = scope === 'todos' || (scope === 'all' && blank)
      ? []
      : (blank ? threads : threads.filter(thread => (thread.title ?? '').toLowerCase().includes(lower)))
        .slice(0, scope === 'all' ? ALL_THREAD_LIMIT : undefined)
        .map(thread => ({ kind: 'thread', thread }));
    if (scope === 'todos') return serverHits;
    if (scope === 'threads') return topicResults;
    const actions: Result[] = ACTIONS
      .filter(action => (!action.needsProject || projects.length > 0) && (blank || t(action.labelKey).toLowerCase().includes(lower)))
      .map(action => ({ kind: 'action', action }));
    if (blank) return actions;
    return [
      ...serverHits.filter(hit => hit.kind === 'todo'),
      ...topicResults,
      ...serverHits.filter(hit => hit.kind !== 'todo'),
      ...actions,
    ];
  }, [scope, blank, trimmed, threads, serverHits, projects.length, t]);

  useEffect(() => setCursor(0), [results]);

  const choose = (index: number) => {
    const result = results[index];
    if (!result) return;
    closeSearch();
    if (result.kind === 'action') result.action.run();
    else if (result.kind === 'thread') selectTopic(result.thread.id);
    else if (result.kind === 'todo') router.push(`/todo/${result.id}`);
    else if (result.kind === 'project') router.push(`/project/${result.id}`);
    else router.push(result.memberType === 'agent' ? `/resources/agents/${result.id}` : `/resources/members/${result.id}`);
  };

  const empty = !pending && !failed && results.length === 0;
  const notice = failed
    ? t('search.error')
    : empty
      ? blank
        ? scope === 'todos' ? t('search.no_recent_todos') : scope === 'threads' ? t('search.no_threads') : null
        : t('search.no_results', { query: trimmed })
      : null;
  const sectionLabel = (result: Result) => (result.kind === 'todo' && scope === 'todos' && blank ? t('search.recent_todos') : t(SECTION_KEY[result.kind]));
  const projectName = (projectId: string) => projects.find(project => project.id === projectId)?.name;

  return (
    <RNModal visible transparent animationType="fade" onRequestClose={closeSearch}>
      <View className="h-full w-full items-center bg-scrim p-6" style={{ paddingTop: desktop ? 80 : 24 }}>
        <Pressable accessibilityRole="none" onPress={closeSearch} className="absolute inset-0" />
        <View className="w-full overflow-hidden rounded-xl border border-line bg-surface-elevated shadow-2xl" style={{ maxWidth: 640, height: desktop ? 460 : undefined, maxHeight: '100%' }}>
          {!desktop ? (
            <View className="h-11 flex-row items-center justify-between border-b border-line px-4">
              <Text className="text-sm font-semibold text-content">{t('search.title')}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel={t('common.close')} onPress={closeSearch} className="rounded p-1">
                <Icon name="x" size={14} className="text-content-tertiary" />
              </Pressable>
            </View>
          ) : null}
          <View className="flex-row items-center gap-2 border-b border-line px-4">
            <Icon name="search" size={14} className="text-content-tertiary" />
            <TextInput
              ref={inputRef}
              autoFocus
              value={query}
              onChangeText={setQuery}
              placeholder={t(SCOPE_META[scope].placeholderKey)}
              placeholderTextColor="rgb(var(--text-dim) / 1)"
              className="h-12 min-w-0 flex-1 text-sm text-content"
              onKeyPress={event => {
                const native = event.nativeEvent as unknown as { key: string; shiftKey?: boolean; isComposing?: boolean; keyCode?: number };
                const key = native.key;
                if (key === 'ArrowDown' || key === 'ArrowUp') {
                  event.preventDefault();
                  setCursor(at => Math.min(results.length - 1, Math.max(0, at + (key === 'ArrowDown' ? 1 : -1))));
                } else if (key === 'Tab') {
                  event.preventDefault();
                  const delta = native.shiftKey ? -1 : 1;
                  onScope(SEARCH_SCOPES[(SEARCH_SCOPES.indexOf(scope) + delta + SEARCH_SCOPES.length) % SEARCH_SCOPES.length]);
                } else if (key === 'Enter') {
                  if (native.isComposing || native.keyCode === 229) return;
                  event.preventDefault();
                  choose(cursor);
                }
              }}
            />
          </View>
          <View className="flex-row items-center gap-2 px-3 pt-2">
            <View className="flex-row gap-1">
              {SEARCH_SCOPES.map(key => {
                const active = key === scope;
                const keys = hotkeyLabel(SCOPE_META[key].hotkey);
                return (
                  <Pressable
                    key={key}
                    accessibilityRole="tab"
                    accessibilityLabel={t(SCOPE_META[key].labelKey)}
                    accessibilityState={{ selected: active }}
                    onPress={() => { onScope(key); inputRef.current?.focus(); }}
                    className={`flex-row items-center gap-1.5 rounded-md px-2.5 py-0.5 ${active ? 'bg-surface-secondary' : ''}`}
                  >
                    <Text className={`text-xs font-medium ${active ? 'text-content' : 'text-content-tertiary'}`} numberOfLines={1}>{t(SCOPE_META[key].labelKey)}</Text>
                    {keys ? <Text className="text-[10px] text-content-dim">{keys}</Text> : null}
                  </Pressable>
                );
              })}
            </View>
            {desktop ? <Text className="ml-auto text-[10px] text-content-dim">{t('search.scope_hint')}</Text> : null}
          </View>
          <ScrollView style={desktop ? { flex: 1 } : undefined} contentContainerStyle={{ paddingBottom: 8 }} keyboardShouldPersistTaps="handled">
            {pending && serverHits.length === 0 ? (
              <View className="px-4 pt-3">
                {[0, 1, 2].map(index => (
                  <View key={index} className="flex-row items-center gap-2.5 py-2">
                    <View className="h-7 w-7 animate-pulse rounded-md bg-surface-tertiary" />
                    <View className={`h-3 animate-pulse rounded bg-surface-tertiary ${index === 1 ? 'w-28' : 'w-44'}`} />
                  </View>
                ))}
              </View>
            ) : null}
            {notice ? <Text className="px-4 pt-4 text-xs text-content-dim">{notice}</Text> : null}
            {results.map((result, index) => {
              const first = index === 0 || results[index - 1].kind !== result.kind;
              const selected = index === cursor;
              return (
                <View key={resultKey(result)}>
                  {first ? (
                    <View className="px-4 pb-1 pt-3">
                      <Text className="text-[11px] font-semibold uppercase tracking-wide text-content-tertiary">{sectionLabel(result)}</Text>
                    </View>
                  ) : null}
                  {LISTED.has(result.kind) && !first ? <View className="mx-4 h-px bg-line" /> : null}
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => choose(index)}
                    onHoverIn={() => setCursor(index)}
                    className={`mx-2 flex-row items-center gap-2.5 rounded-md px-2 py-1.5 active:bg-surface-hover ${selected ? 'bg-surface-secondary' : ''}`}
                  >
                    {!LISTED.has(result.kind) ? (
                      <View className={`h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-md`}>
                        {result.kind === 'project' ? (
                          <ProjectAvatar name={result.name} size={28} rounded={6} />
                        ) : result.kind === 'member' ? (
                          <MemberFace name={members.find(member => member.actorId === result.id)?.actor?.displayName ?? result.name} />
                        ) : result.kind === 'action' ? (
                          <Icon name={result.action.icon} size={16} className="text-content-secondary" />
                        ) : null}
                      </View>
                    ) : null}
                    {result.kind === 'todo' ? (
                      <View className="min-w-0 flex-1 gap-0.5">
                        <View className="min-w-0 flex-row items-center gap-1.5">
                          <View accessible accessibilityLabel={t(`phase_labels.${result.phase}` as TKey)} className={`h-2 w-2 rounded-full ${phaseDotClass(result.phase)}`} />
                          <Text className="min-w-0 flex-1 text-xs font-medium text-content" numberOfLines={1}>
                            <Text className="text-[11px] font-normal tabular-nums text-content-dim">#{result.seqNum}</Text>
                            {'  '}{result.name}
                          </Text>
                        </View>
                        <Text className="text-[10px] text-content-tertiary" style={{ paddingLeft: 14 }} numberOfLines={1}>
                          {projectName(result.projectId) ? `${projectName(result.projectId)} · ` : ''}
                          {result.phase === 'done' ? t('search.done_at', { time: relativeTime(result.updatedAt, locale) }) : relativeTime(result.updatedAt, locale)}
                        </Text>
                      </View>
                    ) : result.kind === 'thread' ? (
                      <View className="min-w-0 flex-1 gap-0.5">
                        <View className="min-w-0 flex-row items-center gap-1.5">
                          <View className="w-2 items-center overflow-visible">
                            <Icon name="hash" size={10} strokeWidth={2.25} className="text-content-dim" />
                          </View>
                          <Text className={`min-w-0 flex-1 text-xs font-medium ${result.thread.title ? 'text-content' : 'italic text-content-tertiary'}`} numberOfLines={1}>
                            {threadLabel(t, result.thread)}
                          </Text>
                        </View>
                        <Text className="text-[10px] text-content-tertiary" style={{ paddingLeft: 14 }} numberOfLines={1}>
                          {t('search.created_at', { time: relativeTime(result.thread.createdAt, locale) })} · {t('search.active_at', { time: relativeTime(result.thread.updatedAt, locale) })}
                        </Text>
                      </View>
                    ) : (
                      <View className="min-w-0 flex-1">
                        <Text className={`text-xs ${result.kind === 'action' ? 'font-medium text-content-secondary' : 'text-content'}`} numberOfLines={1}>
                          {result.kind === 'action' ? t(result.action.labelKey) : result.name}
                        </Text>
                      </View>
                    )}
                  </Pressable>
                </View>
              );
            })}
          </ScrollView>
        </View>
      </View>
    </RNModal>
  );
}

function MemberFace({ name }: { name: string }) {
  return (
    <View className="h-7 w-7 items-center justify-center rounded-full bg-accent/15">
      <Text className="text-[11px] font-semibold text-accent">{avatarInitial({ displayName: name }).toUpperCase()}</Text>
    </View>
  );
}
