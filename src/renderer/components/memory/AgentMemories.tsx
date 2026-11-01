// An agent's memory tab, after the original's AgentMemories (web-beautified entry module 1395),
// shown on the agent page and under Chief settings → Memory: the "memory · n / 100" label, search
// and sort, one row per entry (title, admin edit/delete, Markdown body clamped with an expand, a
// meta line with the scope chip, the version menu on the time and the source task link), the
// version switcher and "Compare versions…" diff, and the edit dialog (borderless title and body
// over a tray with the reason, the Markdown hint, the character count and the actions). Humans
// correct memory here; they never author new entries.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { Button, ConfirmDialog, Modal, Select } from '../ui';
import { Icon } from '../icons';
import { ProjectAvatar } from '../ProjectAvatar';
import { SpecMarkdown } from '../todo/SpecMarkdown';
import { useStore } from '../../lib/store';
import { projectsStore, type Project } from '../../lib/stores';
import { localizeApiError } from '../../lib/apiErrors';
import { toast } from '../../lib/toast';
import { relativeTime } from '../../lib/relTime';
import { bcp47, useT, type TKey } from '../../lib/i18n';
import {
  MAX_MEMORY_ENTRIES_PER_AGENT, MEMORY_ENTRY_CONTENT_MAX_CHARS, MEMORY_ENTRY_TITLE_MAX_CHARS, MEMORY_SORT_KEYS,
  deleteMemory, diffText, fetchMemories, fetchMemoryHistory, fetchMemoryVersion, filterMemories, updateMemory,
  type AgentMemoryEntry, type DiffLine, type MemorySort, type ProjectCommit,
} from '../../lib/memory';

export function AgentMemories({ teamId, agentId, isAdmin, onCount }: { teamId: string; agentId: string; isAdmin: boolean; onCount?: (count: number) => void }) {
  const { t } = useT();
  const projects = useStore(projectsStore);
  const [list, setList] = useState<AgentMemoryEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<MemorySort>('updated');
  const [editing, setEditing] = useState<AgentMemoryEntry | null>(null);
  const [removing, setRemoving] = useState<AgentMemoryEntry | null>(null);
  const [deleting, setDeleting] = useState(false);
  const byId = useMemo(() => new Map(projects.map(project => [project.id, project])), [projects]);

  const countRef = useRef(onCount); countRef.current = onCount;
  const reload = useCallback(async () => {
    try { const rows = await fetchMemories(teamId, agentId); setList(rows); setError(null); countRef.current?.(rows.length); }
    catch (cause) { setError(localizeApiError(t, cause)); setList(current => current ?? []); }
  }, [teamId, agentId, t]);
  useEffect(() => { setList(null); }, [teamId, agentId]);
  // The page stays mounted under the stack: refetch on focus, so corrections and new entries show.
  useFocusEffect(useCallback(() => { void reload(); }, [reload]));

  const shown = useMemo(() => filterMemories(list ?? [], query, sort, id => byId.get(id)?.name), [list, query, sort, byId]);
  const remove = async () => {
    if (!removing) return;
    setDeleting(true);
    try { await deleteMemory(teamId, agentId, removing.id); setRemoving(null); await reload(); }
    catch (cause) { toast.error(localizeApiError(t, cause)); }
    finally { setDeleting(false); }
  };

  return (
    <View className="gap-1.5">
      <Text className="px-1 text-xs font-medium text-content-tertiary">
        {list?.length ? `${t('agent_modal.memories_heading')} · ${t('agent_modal.memories_count', { count: list.length, max: MAX_MEMORY_ENTRIES_PER_AGENT })}` : t('agent_modal.memories_heading')}
      </Text>
      {list === null ? <AgentMemoriesSkeleton /> : error ? (
        <Text className="rounded-xl border border-danger/30 bg-danger/5 px-4 py-3 text-xs text-danger">{error}</Text>
      ) : list.length === 0 ? (
        <View className="items-center rounded-xl border border-dashed border-line bg-surface-secondary px-4 py-6">
          <Text className="text-center text-xs text-content-tertiary">{t('agent_modal.memories_empty')}</Text>
        </View>
      ) : (
        <View className="gap-2.5">
          <View className="z-10 flex flex-row items-start gap-2">
            <View className="flex-1 flex-row items-center gap-2 rounded-md border border-line bg-surface-inset px-3">
              <Icon name="search" size={14} />
              <TextInput value={query} onChangeText={setQuery} placeholder={t('agent_modal.memories_search')} placeholderTextColor="rgb(var(--text-dim) / 1)" className="min-w-0 flex-1 py-2 text-sm text-content" />
            </View>
            <View className="w-36">
              <Select value={sort} options={MEMORY_SORT_KEYS.map(key => ({ value: key, label: t(`resources.sort_${key}` as TKey) }))} onChange={value => setSort((value || 'updated') as MemorySort)} />
            </View>
          </View>
          {shown.length === 0 ? <Text className="py-6 text-center text-sm text-content-tertiary">{t('common.no_results')}</Text> : (
            <View className="rounded-xl border border-line">
              {shown.map((entry, index) => (
                <MemoryRow key={`${entry.id}:${entry.updatedAt}`} teamId={teamId} agentId={agentId} entry={entry} project={entry.projectId ? byId.get(entry.projectId) : undefined}
                  isAdmin={isAdmin} divided={index < shown.length - 1} raised={shown.length - index} onEdit={setEditing} onRemove={setRemoving} />
              ))}
            </View>
          )}
        </View>
      )}
      {editing ? <EditMemory teamId={teamId} agentId={agentId} entry={editing} onClose={() => setEditing(null)} onSaved={reload} /> : null}
      {removing ? (
        <ConfirmDialog title={t('agent_modal.memory_delete_title')} message={t('agent_modal.memory_delete_message', { title: removing.title })}
          confirmText={t('common.delete')} cancelText={t('common.cancel')} danger busy={deleting} onConfirm={() => void remove()} onClose={() => setRemoving(null)} />
      ) : null}
    </View>
  );
}

export function AgentMemoriesSkeleton() {
  const bar = (width: string) => <View className={`h-3 rounded bg-surface-hover ${width}`} />;
  return (
    <View className="rounded-xl border border-line">
      {[0, 1, 2].map(row => (
        <View key={row} className={`gap-1.5 bg-surface-secondary px-4 py-3 ${row < 2 ? 'border-b border-line' : ''}`}>
          {bar('w-40')}{bar('w-full')}{bar('w-3/4')}
        </View>
      ))}
    </View>
  );
}

// ── One entry ────────────────────────────────────────────────────────────────────────────────
function MemoryRow({ teamId, agentId, entry, project, isAdmin, divided, raised, onEdit, onRemove }: {
  teamId: string; agentId: string; entry: AgentMemoryEntry; project?: Project; isAdmin: boolean; divided: boolean; raised: number;
  onEdit: (entry: AgentMemoryEntry) => void; onRemove: (entry: AgentMemoryEntry) => void;
}) {
  const { t } = useT();
  const router = useRouter();
  // The version shown: null = latest; otherwise the sha and that version's entry.
  const [version, setVersion] = useState<{ sha: string; entry: AgentMemoryEntry } | null>(null);
  const [compare, setCompare] = useState<{ other: string; commits: ProjectCommit[] } | null>(null);
  const shown = version?.entry ?? entry;
  return (
    // A row whose menu is open must sit above the rows after it (each RNW View is its own layer).
    <View style={{ zIndex: raised }} className={`gap-1.5 bg-surface-secondary px-4 py-3 ${divided ? 'border-b border-line' : ''}`}>
      <View className="flex flex-row items-start gap-2">
        <Text className="flex-1 text-sm font-medium text-content" numberOfLines={2}>{shown.title}</Text>
        {isAdmin ? (
          <View className="flex shrink-0 flex-row items-center gap-1">
            <Pressable accessibilityRole="button" accessibilityLabel={t('common.edit')} onPress={() => onEdit(entry)} className="rounded p-1 hover:bg-surface-hover"><Icon name="pencil" size={13} /></Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={t('common.delete')} onPress={() => onRemove(entry)} className="rounded p-1 hover:bg-surface-hover"><Icon name="trash" size={13} /></Pressable>
          </View>
        ) : null}
      </View>
      <ClampedMarkdown text={shown.content} />
      <View className="flex flex-row flex-wrap items-center gap-x-1.5 gap-y-1">
        <ScopeChip entry={entry} project={project} />
        <VersionMenu teamId={teamId} agentId={agentId} entry={entry} sha={version?.sha ?? ''} onChange={setVersion} onCompare={(other, commits) => setCompare({ other, commits })} />
        {entry.sourceTodoId ? (
          <>
            <Text className="text-[11px] text-content-dim">·</Text>
            <Pressable accessibilityRole="link" hitSlop={6} onPress={() => router.push(`/todo/${entry.sourceTodoId}`)} className="flex shrink-0 flex-row items-center gap-0.5">
              <Text className="text-[11px] text-indigo-500">{t('agent_modal.memory_source_todo')}</Text>
              <Icon name="arrowUpRight" size={10} className="text-indigo-500" />
            </Pressable>
          </>
        ) : null}
      </View>
      {compare ? <CompareVersions teamId={teamId} agentId={agentId} latest={entry} commits={compare.commits} shas={[version?.sha ?? '', compare.other]} onClose={() => setCompare(null)} /> : null}
    </View>
  );
}

// Clamped to three lines' height; tapping a clamped body expands it.
function ClampedMarkdown({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const [tall, setTall] = useState(false);
  const body = (
    <View style={open ? undefined : { maxHeight: 60, overflow: 'hidden' }}>
      <View className="shrink-0" onLayout={event => setTall(event.nativeEvent.layout.height > 61)}>
        <View className="text-xs"><SpecMarkdown content={text} /></View>
      </View>
    </View>
  );
  return tall ? <Pressable accessibilityRole="button" onPress={() => setOpen(value => !value)}>{body}</Pressable> : body;
}

function ScopeChip({ entry, project }: { entry: AgentMemoryEntry; project?: Project }) {
  const { t } = useT();
  const router = useRouter();
  const chip = 'flex min-w-0 shrink flex-row items-center gap-1 rounded-full border border-line bg-surface px-1.5 py-px';
  if (!entry.projectId) return <View className={chip}><Text className="text-[10px] text-content-dim">{t('agent_modal.memory_team_scoped')}</Text></View>;
  if (!project) return <View className={chip}><Text className="text-[10px] text-content-dim">{t('agent_modal.memory_project_scoped')}</Text></View>;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={project.name} onPress={() => router.push(`/project/${project.id}`)} className={`${chip} active:bg-surface-secondary`}>
      <ProjectAvatar name={project.name} iconUrl={project.iconUrl} size={12} rounded={3} />
      <Text className="shrink text-[10px] text-content-dim" numberOfLines={1}>{project.name}</Text>
    </Pressable>
  );
}

// The time line: opens the version list (fetched on first open), switches the row to a version,
// and offers "Compare versions…" once there are two.
function VersionMenu({ teamId, agentId, entry, sha, onChange, onCompare }: {
  teamId: string; agentId: string; entry: AgentMemoryEntry; sha: string;
  onChange: (version: { sha: string; entry: AgentMemoryEntry } | null) => void; onCompare: (other: string, commits: ProjectCommit[]) => void;
}) {
  const { t, locale } = useT();
  const [commits, setCommits] = useState<ProjectCommit[] | null>(null);
  const [open, setOpen] = useState<'versions' | 'compare' | null>(null);
  const [busy, setBusy] = useState(false);
  const stamp = (commit: ProjectCommit) => new Date(commit.authoredAt * 1000).toLocaleString(bcp47(locale), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  // The newest commit is the latest version, addressed as '' (no ref).
  const refOf = (commit: ProjectCommit, index: number) => (index === 0 ? '' : commit.sha);
  const labelOf = (commit: ProjectCommit, index: number) => (index === 0 ? t('skill.version_latest') : stamp(commit));
  const hintOf = (commit: ProjectCommit) => `${commit.authorName} · ${relativeTime(commit.authoredAt * 1000, locale)}`;
  const current = sha ? commits?.find(commit => commit.sha === sha) : undefined;
  const toggle = async () => {
    if (open) { setOpen(null); return; }
    if (!commits) {
      setBusy(true);
      try { setCommits(await fetchMemoryHistory(teamId, agentId, entry.id)); }
      catch (cause) { toast.error(localizeApiError(t, cause)); return; }
      finally { setBusy(false); }
    }
    setOpen('versions');
  };
  const pick = async (ref: string) => {
    setOpen(null);
    if (ref === sha) return;
    if (!ref) { onChange(null); return; }
    setBusy(true);
    try { onChange({ sha: ref, entry: await fetchMemoryVersion(teamId, agentId, entry.id, ref) }); }
    catch (cause) { toast.error(localizeApiError(t, cause)); }
    finally { setBusy(false); }
  };
  const tone = sha ? 'text-amber-500' : 'text-content-dim';
  const list = commits ?? [];
  return (
    <View className="relative min-w-0 shrink" style={open ? { zIndex: 1000 } : undefined}>
      <Pressable accessibilityRole="button" accessibilityLabel={t('skill.versions')} hitSlop={6} disabled={busy} onPress={() => void toggle()} className="flex min-w-0 shrink flex-row items-center gap-0.5">
        <Icon name="history" size={10} className={tone} />
        <Text className={`shrink text-[11px] ${tone}`} numberOfLines={1}>{current ? stamp(current) : relativeTime(entry.updatedAt, locale)}</Text>
        <Icon name="chevronDown" size={9} className="shrink-0 text-content-dim" />
      </Pressable>
      {open ? (
        <>
          <Pressable accessibilityRole="none" onPress={() => setOpen(null)} className="fixed inset-0 z-40" />
          <View className="absolute left-0 top-full z-50 mt-1 w-[300px] rounded-md border border-line bg-surface-elevated py-1 shadow-lg">
            <Text className="px-3 pb-1 pt-0.5 text-[11px] font-medium text-content-tertiary">{t(open === 'versions' ? 'skill.versions' : 'agent_modal.memory_compare_pick')}</Text>
            {list.map((commit, index) => {
              const ref = refOf(commit, index);
              if (open === 'compare' && ref === sha) return null;
              return (
                <Pressable key={commit.sha} accessibilityRole="menuitem" onPress={() => { if (open === 'compare') { setOpen(null); onCompare(ref, list); } else void pick(ref); }} className="flex flex-row items-center gap-2 px-3 py-1.5 hover:bg-surface-hover">
                  <View className="min-w-0 flex-1">
                    <Text className="text-sm text-content">{labelOf(commit, index)}</Text>
                    <Text className="text-xs text-content-tertiary" numberOfLines={1}>{hintOf(commit)}</Text>
                  </View>
                  <View style={{ width: 15 }} className="items-center">{open === 'versions' && ref === sha ? <Icon name="check" size={14} className="text-indigo-500" /> : null}</View>
                </Pressable>
              );
            })}
            {open === 'versions' && list.length >= 2 ? (
              <Pressable accessibilityRole="menuitem" onPress={() => setOpen('compare')} className="mt-1 border-t border-line px-3 py-1.5 hover:bg-surface-hover">
                <Text className="text-sm text-content">{t('agent_modal.memory_compare')}</Text>
              </Pressable>
            ) : null}
          </View>
        </>
      ) : null}
    </View>
  );
}

// ── Compare two versions: a line diff with word marks, older → newer ─────────────────────────
const LINE_BG: Record<DiffLine['kind'], string> = { add: 'bg-emerald-500/10', del: 'bg-rose-500/10', ctx: '' };
const MARK_BG: Record<DiffLine['kind'], string> = { add: 'bg-emerald-500/30', del: 'bg-rose-500/30', ctx: '' };
const SIGN: Record<DiffLine['kind'], string> = { add: '+', del: '-', ctx: ' ' };
function CompareVersions({ teamId, agentId, latest, commits, shas, onClose }: {
  teamId: string; agentId: string; latest: AgentMemoryEntry; commits: ProjectCommit[]; shas: [string, string]; onClose: () => void;
}) {
  const { t, locale } = useT();
  const position = (sha: string) => (sha ? commits.findIndex(commit => commit.sha === sha) : 0);
  // The older version (later in the newest-first list) goes on the left.
  const [older, newer] = position(shas[0]) >= position(shas[1]) ? shas : [shas[1], shas[0]];
  const [pair, setPair] = useState<[AgentMemoryEntry, AgentMemoryEntry] | null>(null);
  useEffect(() => {
    let gone = false;
    const read = (sha: string) => (sha ? fetchMemoryVersion(teamId, agentId, latest.id, sha) : Promise.resolve(latest));
    Promise.all([read(older), read(newer)]).then(both => { if (!gone) setPair(both); }, cause => { if (!gone) { toast.error(localizeApiError(t, cause)); onClose(); } });
    return () => { gone = true; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const label = (sha: string) => {
    const commit = commits[position(sha)];
    return sha && commit ? new Date(commit.authoredAt * 1000).toLocaleString(bcp47(locale), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : t('skill.version_latest');
  };
  const titleDiff = useMemo(() => (pair && pair[0].title !== pair[1].title ? diffText(pair[0].title, pair[1].title) : []), [pair]);
  const contentDiff = useMemo(() => (pair ? diffText(pair[0].content, pair[1].content) : []), [pair]);
  const same = !!pair && !titleDiff.length && contentDiff.every(line => line.kind === 'ctx');
  return (
    <Modal title={t('agent_modal.memory_compare_title')} onClose={onClose} wide>
      <View className="gap-3">
        <View className="flex flex-row items-center gap-1.5">
          <Text className="text-xs text-content-tertiary">{label(older)}</Text>
          <Text className="text-xs text-content-dim">→</Text>
          <Text className="text-xs font-medium text-content-secondary">{label(newer)}</Text>
        </View>
        {!pair ? <View className="gap-1.5"><View className="h-3 w-full rounded bg-surface-hover" /><View className="h-3 w-3/4 rounded bg-surface-hover" /></View>
          : same ? <Text className="py-6 text-center text-sm text-content-tertiary">{t('agent_modal.memory_compare_same')}</Text>
          : <>{titleDiff.length ? <DiffBlock lines={titleDiff} /> : null}<DiffBlock lines={contentDiff} /></>}
      </View>
    </Modal>
  );
}
function DiffBlock({ lines }: { lines: DiffLine[] }) {
  return (
    <View className="rounded-lg border border-line">
      {lines.map((line, index) => (
        <View key={index} className={`flex flex-row px-2 py-0.5 ${LINE_BG[line.kind]}`}>
          <Text className="w-4 shrink-0 font-mono text-xs leading-5 text-content-dim">{SIGN[line.kind]}</Text>
          <Text selectable className={`flex-1 text-xs leading-5 ${line.kind === 'ctx' ? 'text-content-secondary' : 'text-content'}`}>
            {line.parts ? line.parts.map((part, at) => <Text key={at} className={part.changed ? MARK_BG[line.kind] : undefined}>{part.text}</Text>) : line.text || ' '}
          </Text>
        </View>
      ))}
    </View>
  );
}

// ── Edit dialog ──────────────────────────────────────────────────────────────────────────────
function EditMemory({ teamId, agentId, entry, onClose, onSaved }: { teamId: string; agentId: string; entry: AgentMemoryEntry; onClose: () => void; onSaved: () => Promise<void> }) {
  const { t } = useT();
  const [title, setTitle] = useState(entry.title);
  const [content, setContent] = useState(entry.content);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const changed = title.trim() !== entry.title || content.trim() !== entry.content;
  const near = content.length > 0.9 * MEMORY_ENTRY_CONTENT_MAX_CHARS;
  const save = async () => {
    setSaving(true);
    try {
      await updateMemory(teamId, agentId, entry.id, { title: title.trim(), content: content.trim(), ...(reason.trim() ? { reason: reason.trim() } : {}) });
      await onSaved(); onClose();
    } catch (cause) { toast.error(localizeApiError(t, cause)); }
    finally { setSaving(false); }
  };
  return (
    <Modal title={t('agent_modal.memory_edit_title')} onClose={() => { if (!saving) onClose(); }} wide>
      <View className="-mx-4 -my-4">
        <View className="gap-2.5 px-4 pb-3 pt-1">
          <TextInput value={title} onChangeText={setTitle} placeholder={t('agent_modal.memory_title_label')} placeholderTextColor="rgb(var(--text-dim) / 1)"
            maxLength={MEMORY_ENTRY_TITLE_MAX_CHARS} editable={!saving} className="h-[34px] text-base font-semibold text-content" />
          <View className="border-t border-line" />
          <TextInput value={content} onChangeText={setContent} placeholder={t('agent_modal.memory_content_label')} placeholderTextColor="rgb(var(--text-dim) / 1)"
            maxLength={MEMORY_ENTRY_CONTENT_MAX_CHARS} editable={!saving} multiline textAlignVertical="top" className="h-[260px] text-sm leading-[22px] text-content" />
        </View>
        <View className="gap-2.5 rounded-b-xl border-t border-line bg-surface-secondary px-4 py-2.5">
          <TextInput value={reason} onChangeText={setReason} placeholder={t('agent_modal.memory_reason_label')} placeholderTextColor="rgb(var(--text-dim) / 1)"
            maxLength={500} editable={!saving} className="h-7 text-xs text-content" />
          <View className="flex flex-row items-center gap-2">
            <Text className="flex-1 text-[11px] text-content-dim">{t('agent_modal.memory_markdown_hint')}</Text>
            <Text className={`text-[11px] tabular-nums ${near ? 'text-amber-500' : 'text-content-dim'}`}>{content.length} / {MEMORY_ENTRY_CONTENT_MAX_CHARS}</Text>
            <Button small disabled={saving} onPress={onClose}>{t('common.cancel')}</Button>
            <Button small variant="primary" disabled={saving || !changed || !title.trim() || !content.trim()} onPress={() => void save()}>{t('common.save')}</Button>
          </View>
        </View>
      </View>
    </Modal>
  );
}
