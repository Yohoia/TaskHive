// The project page (original route 1501 with TodosView, module 1506): header actions (new task,
// pin, settings), the repository callout of an unbound project, then the todo list — search,
// filter menu (phase / owner / tags, with tag creation), sort, list ↔ grid, and batch selection
// (close / reopen / delete / copy links). Done and closed tasks stay out of the list unless a
// phase filter asks for them; search hits there go to a "matches in other phases" group. Batch
// complete and merge need the run loop / Git and are left out.
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import Svg, { Path, Rect } from 'react-native-svg';
import { Button, ConfirmDialog } from '../../../components/ui';
import { Icon } from '../../../components/icons';
import { ActorAvatar } from '../../../components/todo/ActorAvatar';
import { PhaseDot } from '../../../components/todo/PhasePill';
import { NewTagForm, createTag } from '../../../components/todo/Tags';
import { FilterMenu, FilterSection, LayoutToggle, SortMenu, type FilterOption } from '../../../components/project/FilterMenu';
import { TodoItem } from '../../../components/project/TodoItem';
import { api } from '../../../lib/api';
import { localizeApiError } from '../../../lib/apiErrors';
import { useT, type TKey } from '../../../lib/i18n';
import { useStore } from '../../../lib/store';
import {
  loadMe, loadProjectTags, membersStore, openNewTodo, projectsStore, sessionStore, subscribeTeamEvents, tagsStore, userStore,
} from '../../../lib/stores';
import { toast } from '../../../lib/toast';
import {
  absoluteUrl, copyText, isMissing, ownerOptions, setTodosLayout, tagColor, todoHref, todosLayoutStore, togglePinProject,
} from '../../../lib/todos';
import {
  BULK_SUCCESS_KEY, TODO_SORT_KEYS, filterTodos, isClosable, isDeletable, isReopenable, resolveSelectedTodos, todoPhaseCounts,
  type TodoSortKey,
} from '../../../../../packages/core/src/todoList';
import type { Todo } from '../../../../../packages/types/src/todo';
import { DrawerButton } from '../../../components/AppDrawer';

export default function ProjectPage() {
  const { t } = useT();
  const { id, name: nameParam, phase: phaseParam } = useLocalSearchParams<{ id: string; name?: string; phase?: string }>();
  const router = useRouter();
  const projects = useStore(projectsStore);
  const members = useStore(membersStore);
  const allTags = useStore(tagsStore);
  const { session } = useStore(sessionStore);
  const { me } = useStore(userStore);
  const layout = useStore(todosLayoutStore);
  const [todos, setTodos] = useState<Todo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [phases, setPhases] = useState<Set<string>>(() => new Set((phaseParam ?? '').split(',').filter(Boolean)));
  const [tagFilter, setTagFilter] = useState<Set<string>>(new Set());
  const [ownerFilter, setOwnerFilter] = useState<Set<string>>(new Set());
  const [sort, setSort] = useState<TodoSortKey>('default');
  const [creatingTag, setCreatingTag] = useState(false);
  const [tagBusy, setTagBusy] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState<string | null>(null);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState<Todo[] | null>(null);
  const tRef = useRef(t);
  tRef.current = t;

  useEffect(() => {
    if (phaseParam) setPhases(new Set(phaseParam.split(',').filter(Boolean)));
  }, [phaseParam]);

  const load = useCallback(() => {
    if (!id) return;
    api<Todo[]>(`/api/projects/${encodeURIComponent(id)}/todos`).then(rows => {
      setTodos(rows);
      setError(null);
    }).catch((cause: unknown) => {
      setTodos(prev => prev ?? []);
      setError(isMissing(cause) ? tRef.current('branch_sync.project_not_found') : localizeApiError(tRef.current, cause));
    });
    void loadProjectTags(id);
  }, [id]);

  useEffect(() => {
    setTodos(null);
    setError(null);
    setSelected(new Set());
  }, [id]);
  // The Stack keeps this page mounted: refetch on focus, and patch from the team stream meanwhile.
  useFocusEffect(useCallback(() => { load(); }, [load]));
  useEffect(() => subscribeTeamEvents(event => {
    if (event.type === 'reconnect') load();
    else if (event.type === 'todo') {
      const doc = event.doc as unknown as Todo | undefined;
      if (!doc) return;
      setTodos(rows => {
        if (!rows) return rows;
        const index = rows.findIndex(row => row.id === doc.id);
        if (doc.projectId !== id) return index === -1 ? rows : rows.filter(row => row.id !== doc.id);
        if (index === -1) return [...rows, doc];
        if ((rows[index].v ?? 0) > (doc.v ?? 0)) return rows;
        const next = [...rows];
        next[index] = doc;
        return next;
      });
    } else if (event.type === 'todo_delete' && event.todoId) {
      setTodos(rows => rows?.filter(row => row.id !== event.todoId) ?? rows);
      setSelected(prev => { if (!prev.has(event.todoId!)) return prev; const next = new Set(prev); next.delete(event.todoId!); return next; });
    }
  }), [id, load]);

  useEffect(() => { if (!me) void loadMe(); }, [me]);

  const project = projects.find(row => row.id === id) ?? null;
  // isUnboundProject (types:1505): provider 'none' has no repository; a linked one shows its files.
  const bound = !!project && project.provider !== 'none';
  const title = nameParam ?? project?.name ?? t('schedule.project_label');
  const pinned = !!id && (me?.pinnedProjectIds ?? []).includes(id);
  const tags = useMemo(() => allTags.filter(tag => tag.projectId === id), [allTags, id]);
  const list = todos ?? [];
  const counts = todoPhaseCounts(list);
  const { visible, outOfScope } = filterTodos(list, { search: search.trim().toLowerCase(), phase: phases, tags: tagFilter, owner: ownerFilter, sort });
  const filterCount = phases.size + tagFilter.size + ownerFilter.size;
  const owners = useMemo(() => ownerOptions(members, session?.esUserId, t('todos.owner_me')), [members, session?.esUserId, t]);
  const selectionMode = selected.size > 0;
  const selectedTodos = (keep?: (todo: Todo) => boolean) => resolveSelectedTodos(list, selected, keep);
  const allReopenable = selectedTodos().length > 0 && selectedTodos().every(isReopenable);

  const phaseOptions: FilterOption[] = [
    { key: 'todo', label: t('todos.phase_todo'), badge: <PhaseDot phase="todo" />, count: counts.todo },
    { key: 'active', label: t('todos.phase_active'), badge: <PhaseDot phase="building" />, count: counts.active },
    { key: 'confirm', label: t('todos.phase_confirm'), badge: <PhaseDot phase="confirm" />, count: counts.confirm },
    { key: 'review', label: t('todos.phase_review'), badge: <PhaseDot phase="review" />, count: counts.review },
    { key: 'failed', label: t('todos.phase_failed'), badge: <PhaseDot phase="failed" />, count: counts.failed },
    { key: 'done', label: t('todos.phase_done'), badge: <PhaseDot phase="done" />, count: counts.done, dividerBefore: true },
    { key: 'closed', label: t('todos.phase_closed'), badge: <PhaseDot phase="closed" />, count: counts.closed },
  ];
  const ownerFilterOptions: FilterOption[] = owners.map(owner => ({
    key: owner.value, label: owner.label, badge: <ActorAvatar actor={owner.actor} size="xs" />, count: list.filter(todo => todo.ownerId === owner.value).length,
  }));
  const tagOptions: FilterOption[] = tags.map(tag => ({
    key: tag.id, label: tag.name, badge: <View className="h-2 w-2 rounded-full" style={{ backgroundColor: tagColor(tag.color) }} />,
    count: list.filter(todo => todo.tagIds.includes(tag.id)).length,
  }));

  const toggleSelect = useCallback((todoId: string) => {
    setSelected(prev => { const next = new Set(prev); if (next.has(todoId)) next.delete(todoId); else next.add(todoId); return next; });
  }, []);
  const toggleTagFilter = useCallback((tagId: string) => {
    setTagFilter(prev => { const next = new Set(prev); if (next.has(tagId)) next.delete(tagId); else next.add(tagId); return next; });
  }, []);
  const openTodo = useCallback((todoId: string) => router.push(`/todo/${todoId}`), [router]);

  const addTag = async (tagName: string, color: string) => {
    if (!id) return;
    setTagBusy(true);
    try {
      const tag = await createTag(id, tagName, color);
      tagsStore.set(rows => (rows.some(row => row.id === tag.id) ? rows : [...rows, tag]));
      setCreatingTag(false);
    } catch (cause) {
      toast.error(t('todos.action_failed', { message: localizeApiError(t, cause) }));
    } finally {
      setTagBusy(false);
    }
  };

  // Settled bulk results → one success toast with the count, one error toast per distinct failure.
  const report = (results: PromiseSettledResult<unknown>[], kind: keyof typeof BULK_SUCCESS_KEY | 'close', pending?: string) => {
    const failures = results.filter((result): result is PromiseRejectedResult => result.status === 'rejected');
    const ok = results.length - failures.length;
    const key = (kind === 'close' ? 'todos.bulk_closed' : BULK_SUCCESS_KEY[kind]) as TKey;
    if (ok > 0) toast.success(t(key, { count: ok }), { id: pending });
    else if (pending) toast.error(localizeApiError(t, failures[0]?.reason), { id: pending });
    const seen = new Set<string>();
    for (const failure of ok > 0 ? failures : failures.slice(1)) {
      const message = localizeApiError(t, failure.reason);
      if (!seen.has(message)) { seen.add(message); toast.error(message); }
    }
  };

  const runBulk = async (kind: 'close' | 'reopen', targets: Todo[]) => {
    if (targets.length === 0) { setSelected(new Set()); return; }
    setBulkBusy(kind);
    const results = await Promise.allSettled(targets.map(todo => api<Todo>(`/api/todos/${encodeURIComponent(todo.id)}/${kind}`, { method: 'POST' })));
    report(results, kind);
    setSelected(new Set());
    setBulkBusy(null);
    load();
  };

  const bulkClose = () => {
    const skipped = selectedTodos(todo => todo.phase === 'done').length;
    if (skipped > 0) toast.error(t('todos.bulk_close_done_skipped', { count: skipped }));
    void runBulk('close', selectedTodos(isClosable));
  };

  const bulkDelete = async (targets: Todo[]) => {
    setConfirmBulkDelete(null);
    const pending = toast.loading(t('todos.deleting'));
    const results = await Promise.allSettled(targets.map(todo => api(`/api/todos/${encodeURIComponent(todo.id)}`, { method: 'DELETE' })));
    report(results, 'delete', pending);
    setSelected(new Set());
    load();
  };

  const copyLinks = async () => {
    const targets = selectedTodos();
    if (targets.length === 0) return;
    if (await copyText(targets.map(todo => absoluteUrl(todoHref(todo.id))).join('\n'))) {
      toast.success(t('todos.bulk_links_copied', { count: targets.length }));
    }
  };

  const renderItems = (rows: Todo[]) => {
    const items = rows.map(todo => (
      <TodoItem
        key={todo.id}
        todo={todo}
        layout={layout}
        tags={tags}
        members={members}
        selected={selected.has(todo.id)}
        selectionMode={selectionMode}
        onToggleSelect={toggleSelect}
        onOpen={openTodo}
        onToggleTagFilter={toggleTagFilter}
      />
    ));
    return layout === 'grid'
      ? <View style={{ display: 'grid' as 'flex', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 8, alignItems: 'stretch' } as object}>{items}</View>
      : <View className="gap-1">{items}</View>;
  };

  return (
    <View className="flex-1 bg-surface">
      <View className="flex h-11 flex-row items-center gap-1 border-b border-line px-4">
        <DrawerButton />
        <Text className="min-w-0 flex-1 text-sm font-semibold text-content" numberOfLines={1}>{title}</Text>
        {bound ? (
          // Module 1501's IconTabs: a bound project switches between its files and its tasks.
          <View className="mr-1 flex flex-row items-center rounded-md bg-surface-secondary p-0.5">
            <Pressable accessibilityRole="tab" accessibilityLabel={t('file_browser.title')} onPress={() => router.push(`/project/${id}/files`)} className="h-6 w-7 items-center justify-center rounded">
              <Icon name="folder" size={14} className="text-content-tertiary" />
            </Pressable>
            <View accessibilityRole="tab" accessibilityLabel={t('project.tab_tasks')} accessibilityState={{ selected: true }} className="h-6 w-7 items-center justify-center rounded bg-surface-elevated shadow-sm">
              <Icon name="list" size={14} className="text-content" />
            </View>
          </View>
        ) : null}
        <HeaderIconButton label={t('sidebar.new_task')} onPress={() => openNewTodo(id ?? null)}><Icon name="plus" size={15} /></HeaderIconButton>
        <HeaderIconButton
          label={t(pinned ? 'project.unpin' : 'project.pin')}
          active={pinned}
          onPress={() => { if (id) togglePinProject(id).catch((cause: unknown) => toast.error(localizeApiError(t, cause))); }}
        >
          <Icon name="pin" size={15} />
        </HeaderIconButton>
        <HeaderIconButton label={t('project.settings')} onPress={() => router.push(`/project/${id}/settings`)}><Icon name="settings" size={16} /></HeaderIconButton>
      </View>

      {project && !bound ? (
        <View className="px-4 pt-3">
          <View className="flex flex-row flex-wrap items-center gap-x-4 gap-y-2.5 rounded-xl border border-indigo-500/30 bg-indigo-500/5 px-4 py-3.5">
            <View className="h-9 w-9 items-center justify-center rounded-full bg-indigo-500/10 text-indigo-500"><Icon name="folder" size={16} /></View>
            <View className="min-w-[14rem] flex-1 gap-0.5">
              <Text className="text-sm font-medium text-content">{t('project.not_connected')}</Text>
              <Text className="text-xs leading-4 text-content-dim">{t('project_repo_local_note')}</Text>
            </View>
          </View>
        </View>
      ) : null}

      <View className="z-10 flex flex-row items-center gap-2 px-4 pb-2 pt-3">
        <View className="flex min-w-0 flex-1 flex-row items-center gap-2 rounded-md border border-line bg-surface-inset px-2.5">
          <View className="text-content-dim"><Icon name="search" size={12} /></View>
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder={t('todos.search_placeholder')}
            placeholderTextColor="rgb(var(--text-dim) / 1)"
            className="h-8 min-w-0 flex-1 text-sm text-content"
          />
          {search ? <Pressable accessibilityRole="button" accessibilityLabel={t('common.close')} onPress={() => setSearch('')} className="text-content-dim"><Icon name="x" size={12} /></Pressable> : null}
        </View>
        <FilterMenu label={t('todos.filters')} count={filterCount} onClear={() => { setPhases(new Set()); setTagFilter(new Set()); setOwnerFilter(new Set()); }}>
          <FilterSection label={t('todos.phase')} options={phaseOptions} value={phases} onChange={setPhases} />
          <View className="my-1 border-t border-line" />
          <FilterSection label={t('todos.owner')} options={ownerFilterOptions} value={ownerFilter} onChange={setOwnerFilter} />
          <View className="my-1 border-t border-line" />
          <FilterSection
            label={t('todos.tags')}
            options={tagOptions}
            value={tagFilter}
            onChange={setTagFilter}
            emptyLabel={t('todos.no_tags')}
            footer={creatingTag ? (
              <View className="px-3 py-2"><NewTagForm busy={tagBusy} submitLabel={t('todos.save_tag')} onSubmit={(tagName, color) => void addTag(tagName, color)} /></View>
            ) : (
              <Pressable accessibilityRole="button" onPress={() => setCreatingTag(true)} className="px-3 py-2">
                <Text className="text-xs font-medium text-accent">+ {t('todos.new_tag')}</Text>
              </Pressable>
            )}
          />
        </FilterMenu>
        <SortMenu
          label={t('todos.sort')}
          value={sort}
          options={TODO_SORT_KEYS.map(key => ({ value: key, label: t(`todos.sort_${key}` as TKey) }))}
          onChange={setSort}
        />
        <LayoutToggle layout={layout} setLayout={setTodosLayout} />
      </View>

      {error ? (
        <View className="px-4 pb-2">
          <View className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2"><Text className="text-xs text-danger">{error}</Text></View>
        </View>
      ) : null}

      {todos === null ? (
        <View className="gap-2 px-4">
          {[160, 224, 128, 192].map(width => (
            <View key={width} className="flex flex-row items-center gap-2 rounded-md border border-line bg-white px-3 py-2 dark:bg-surface-secondary">
              <View className="h-[18px] w-[18px] rounded bg-surface-tertiary" />
              <View className="h-3.5 rounded bg-surface-tertiary" style={{ width }} />
            </View>
          ))}
        </View>
      ) : visible.length === 0 && outOfScope.length === 0 ? (
        error ? null : list.length === 0 ? (
          <View className="flex-1 items-center justify-center px-8">
            <View className="max-w-xs items-center gap-4">
              <View className="h-14 w-14 items-center justify-center rounded-full bg-surface-secondary"><EmptyGlyph /></View>
              <View className="gap-1">
                <Text className="text-center text-sm font-medium text-content">{t('todos.empty_title')}</Text>
                <Text className="text-center text-xs leading-5 text-content-tertiary">{t('todos.empty_desc')}</Text>
              </View>
              <Button small onPress={() => openNewTodo(id ?? null)}>{`+ ${t('todos.new_todo')}`}</Button>
            </View>
          </View>
        ) : (
          <Text className="py-12 text-center text-xs text-content-tertiary">{t('todos.empty_filtered')}</Text>
        )
      ) : (
        <ScrollView className="flex-1" contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24 }}>
          {visible.length > 0 ? renderItems(visible) : null}
          {outOfScope.length > 0 ? (
            <>
              <GroupHeader label={t('todos.other_phase_matches')} count={outOfScope.length} className={visible.length > 0 ? 'pb-1 pt-4' : 'pb-1'} />
              {renderItems(outOfScope)}
            </>
          ) : null}
        </ScrollView>
      )}

      {selectionMode ? (
        <View className="border-t border-line bg-surface pb-2">
          <View className="flex flex-row flex-wrap items-center gap-3 px-4 pt-2">
            <Text className="text-xs text-content-secondary">{t('todos.selected_count', { count: selected.size })}</Text>
            <Button variant="ghost" small disabled={bulkBusy !== null} onPress={() => setSelected(new Set())}>{t('common.cancel')}</Button>
            <View className="flex-1" />
            <Button small variant="ghost" disabled={bulkBusy !== null} onPress={() => void copyLinks()}>{t('todos.bulk_copy_link')}</Button>
            <Button
              small
              variant="danger"
              disabled={bulkBusy !== null}
              onPress={() => { const targets = selectedTodos(isDeletable); if (targets.length) setConfirmBulkDelete(targets); else setSelected(new Set()); }}
            >
              {t('todos.bulk_delete')}
            </Button>
            {allReopenable ? (
              <Button small variant="primary" disabled={bulkBusy !== null} onPress={() => void runBulk('reopen', selectedTodos(isReopenable))}>
                {bulkBusy === 'reopen' ? '…' : t('todos.bulk_reopen')}
              </Button>
            ) : (
              <Button small disabled={bulkBusy !== null} onPress={bulkClose}>{bulkBusy === 'close' ? '…' : t('todos.bulk_close')}</Button>
            )}
          </View>
        </View>
      ) : null}

      {confirmBulkDelete ? (
        <ConfirmDialog
          title={t('todos.bulk_delete_confirm', { count: confirmBulkDelete.length })}
          body={(
            <View className="mb-4 gap-1">
              {confirmBulkDelete.slice(0, 8).map(todo => (
                <View key={todo.id} className="flex flex-row items-baseline gap-1.5">
                  <Text className="text-[10px] text-content-tertiary">#{todo.seqNum}</Text>
                  <Text className="flex-1 text-xs text-content" numberOfLines={1}>{todo.title}</Text>
                </View>
              ))}
              {confirmBulkDelete.length > 8 ? <Text className="text-xs text-content-tertiary">+{confirmBulkDelete.length - 8}</Text> : null}
            </View>
          )}
          danger
          confirmText={t('common.delete')}
          cancelText={t('common.cancel')}
          onConfirm={() => void bulkDelete(confirmBulkDelete)}
          onClose={() => setConfirmBulkDelete(null)}
        />
      ) : null}
    </View>
  );
}

function HeaderIconButton({ label, onPress, active, children }: { label: string; onPress: () => void; active?: boolean; children: ReactNode }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      className={`h-8 w-8 items-center justify-center rounded-md hover:bg-surface-hover ${active ? 'text-indigo-500' : 'text-content-secondary'}`}
    >
      {children}
    </Pressable>
  );
}

function GroupHeader({ label, count, className }: { label: string; count: number; className: string }) {
  return (
    <View className={`flex flex-row items-center gap-2 ${className}`}>
      <Text className="text-xs font-medium text-content-secondary">{label}</Text>
      <Text className="text-xs tabular-nums text-content-tertiary">{count}</Text>
    </View>
  );
}

// The empty-list glyph of the original (a card with two text lines), drawn at 26px.
function EmptyGlyph() {
  return (
    <View className="text-content-tertiary">
      <Svg width={26} height={26} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round">
        <Rect x="3" y="4" width="18" height="16" rx="2" />
        <Path d="M8 10h8" />
        <Path d="M8 14h5" />
      </Svg>
    </View>
  );
}
