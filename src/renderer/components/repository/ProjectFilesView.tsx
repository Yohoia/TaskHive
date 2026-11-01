// The project files page body (web entry module 1487 ProjectFilesView, layout from 1492
// useFileBrowserLayout/FileBrowserBody): `?ref=` (branch, or a commit SHA from History), `?dir=`
// and `?path=` in the URL; a rail with Files/History tabs beside the open file on wide layouts
// (foldable, remembered under the original's `files.railFolded`), one or the other when narrow.
// Header: back, rail toggle and branch picker on the left, the open file with the project name
// in the middle, preview back/forward, preview toggle and download on the right. Left out
// locally: upload/Add files, branch sync and the rail's drag-resize (fixed width).
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { api, ApiError } from '../../lib/api';
import { useT } from '../../lib/i18n';
import { relativeTime } from '../../lib/relTime';
import { getItem, setItem } from '../../lib/storage';
import { toast } from '../../lib/toast';
import {
  downloadRepoFile, fileCanPreview, isBuildBranch, isCommitRef,
  type ProjectBranchesResponse, type ProjectCommit, type ProjectCommitsResponse, type ProjectTreeResponse,
} from '../../lib/repository';
import type { Project } from '../../lib/stores';
import { CenteredState } from '../project/CenteredState';
import { ScreenHeader } from '../project/ScreenHeader';
import { Button } from '../ui';
import { Icon } from '../icons';
import { BranchPicker, CommitHistory, DenseTabs, FileTree, Skeleton, type BranchOption } from './FileBrowser';
import { FileSource } from './FileSource';

const RAIL_WIDTH = 280, WIDE = 760, FOLD_KEY = 'files.railFolded';
type TreeLoad = { status: 'loading' } | { status: 'ok'; data: ProjectTreeResponse } | { status: 'error'; code: 'not_found' | 'other' };
interface History { items: ProjectCommit[]; nextCursor: string | null; loading: boolean; error: boolean; loaded: boolean }
const EMPTY_HISTORY: History = { items: [], nextCursor: null, loading: false, error: false, loaded: false };

function IconButton({ label, onPress, disabled, selected, children }: { label: string; onPress: () => void; disabled?: boolean; selected?: boolean; children: ReactNode }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected, disabled }} disabled={disabled} onPress={onPress}
      className={`h-7 w-7 items-center justify-center rounded-md hover:bg-surface-hover ${selected ? 'bg-surface-secondary' : ''}`}>
      {children}
    </Pressable>
  );
}

export function ProjectFilesView({ project }: { project: Project }) {
  const { t, locale } = useT();
  const router = useRouter();
  const params = useLocalSearchParams<{ ref?: string; dir?: string; path?: string }>();
  const id = project.id;
  const ref = params.ref || project.defaultBranch || '';
  const dir = params.dir || '';
  const path = params.path || '';
  const atCommit = isCommitRef(ref);
  const [width, setWidth] = useState(0);
  const wide = width >= WIDE;
  const [folded, setFolded] = useState(() => getItem(FOLD_KEY) === '1');
  const fold = (next: boolean) => { setFolded(next); setItem(FOLD_KEY, next ? '1' : '0'); };
  const [tab, setTab] = useState<'files' | 'history'>('files');
  const [branches, setBranches] = useState<ProjectBranchesResponse | null>(null);
  const [tree, setTree] = useState<TreeLoad>({ status: 'loading' });
  const [history, setHistory] = useState<History>(EMPTY_HISTORY);
  const epoch = useRef(0);
  const [previewOn, setPreviewOn] = useState(() => ({ path, value: fileCanPreview(path) }));
  const preview = previewOn.path === path ? previewOn.value : fileCanPreview(path);
  const [stack, setStack] = useState(() => ({ items: path ? [path] : [], index: 0 }));
  const lastPath = useRef(path);
  const [downloading, setDownloading] = useState(false);

  // Back/forward over the files opened in this view (module 1487 `je`); a path from outside resets it.
  useEffect(() => { if (lastPath.current !== path) { lastPath.current = path; setStack({ items: path ? [path] : [], index: 0 }); } }, [path]);
  const openFile = useCallback((next: string) => {
    lastPath.current = next;
    setStack(prev => { const items = [...prev.items.slice(0, prev.index + 1), next]; return { items, index: items.length - 1 }; });
    router.setParams({ path: next });
  }, [router]);
  const step = (delta: number) => {
    const index = stack.index + delta; const next = stack.items[index];
    if (!next) return;
    lastPath.current = next; setStack(prev => ({ ...prev, index })); router.setParams({ path: next });
  };

  useEffect(() => {
    let gone = false;
    const resolve = params.ref && isBuildBranch(params.ref) ? params.ref : '';
    api<ProjectBranchesResponse>(`/api/projects/${encodeURIComponent(id)}/branches${resolve ? `?resolve=${encodeURIComponent(resolve)}` : ''}`).then(value => {
      if (gone) return;
      setBranches(value);
      if (value.staleRef && value.staleRef.requested === resolve) {
        router.setParams({ ref: value.staleRef.currentBranch });
        toast.info(t('file_browser.stale_ref_redirect', { seqNum: value.staleRef.todo.seqNum }));
      }
    }).catch(() => {});
    return () => { gone = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  useEffect(() => {
    let gone = false;
    setTree({ status: 'loading' });
    api<ProjectTreeResponse>(`/api/projects/${encodeURIComponent(id)}/tree?ref=${encodeURIComponent(ref)}`)
      .then(data => { if (!gone) setTree({ status: 'ok', data }); })
      .catch(error => { if (!gone) setTree({ status: 'error', code: error instanceof ApiError && error.status === 404 ? 'not_found' : 'other' }); });
    return () => { gone = true; };
  }, [id, ref]);
  useEffect(() => { epoch.current += 1; setHistory(EMPTY_HISTORY); }, [id, ref]);
  const loadHistory = useCallback((cursor?: string) => {
    const at = epoch.current;
    setHistory(prev => ({ ...prev, loading: true, error: false }));
    api<ProjectCommitsResponse>(`/api/projects/${encodeURIComponent(id)}/commits?ref=${encodeURIComponent(cursor ?? ref)}`)
      .then(page => { if (epoch.current === at) setHistory(prev => ({ items: cursor ? [...prev.items, ...page.commits] : page.commits, nextCursor: page.nextCursor, loading: false, error: false, loaded: true })); })
      .catch(() => { if (epoch.current === at) setHistory(prev => ({ ...prev, loading: false, error: true, loaded: true })); });
  }, [id, ref]);
  useEffect(() => { if (tab === 'history' && !history.loaded && !history.loading) loadHistory(); }, [tab, history.loaded, history.loading, loadHistory]);

  const selectRef = (next: string) => { setTab('files'); router.setParams({ ref: next === project.defaultBranch ? '' : next, dir: '', path: '' }); };
  const download = () => {
    if (!path || downloading) return;
    setDownloading(true);
    downloadRepoFile(id, ref, path).catch(() => toast.error(t('file_browser.download_failed'))).finally(() => setDownloading(false));
  };

  // Default branch, other branches, build branches with a todo (newest first), the rest (module 1487 `Re`).
  const options = useMemo<BranchOption[]>(() => {
    const names = branches?.branches ?? [ref];
    const todos = branches?.branchTodos ?? {}; const times = branches?.branchTimes ?? {};
    const at = (name: string) => times[name] ?? todos[name]?.updatedAt ?? 0;
    const base = branches?.defaultBranch || project.defaultBranch || '';
    const plain = names.filter(name => name !== base && !isBuildBranch(name)).sort((a, b) => a.localeCompare(b));
    const linked = names.filter(name => !!todos[name]).sort((a, b) => at(b) - at(a));
    const rest = names.filter(name => isBuildBranch(name) && !todos[name]).sort((a, b) => a.localeCompare(b));
    return [...(names.includes(base) ? [base] : []), ...plain, ...linked, ...rest].map(name => {
      const todo = todos[name]; const hint = todo ? `#${todo.seqNum} ${todo.title}` : '-';
      return { value: name, label: name, hint, ...(todo ? { triggerLabel: hint } : {}), ...(at(name) ? { meta: relativeTime(at(name), locale) } : {}) };
    });
  }, [branches, ref, project.defaultBranch, locale]);

  const base = branches?.defaultBranch || project.defaultBranch || '';
  const refControl = atCommit ? (
    <View className="flex min-w-0 shrink flex-row items-center gap-2 px-1.5">
      <Text className="shrink font-mono text-xs text-content-secondary" numberOfLines={1}>{t('file_browser.at_commit', { sha: ref.slice(0, 7) })}</Text>
      <Pressable accessibilityRole="button" onPress={() => selectRef(base)} hitSlop={8}><Text className="text-xs text-indigo-500" numberOfLines={1}>{t('file_browser.back_to_branch', { branch: base })}</Text></Pressable>
    </View>
  ) : <BranchPicker value={ref} options={options} onChange={selectRef} loading={!branches} maxWidth={wide ? 160 : 96} />;

  const sizeOf = tree.status === 'ok' ? tree.data.entries.find(entry => entry.path === path)?.size ?? null : null;
  const treePane = tree.status === 'loading' ? <Skeleton />
    : tree.status === 'error' ? <Text className="px-4 py-6 text-sm text-content-tertiary">{t(tree.code === 'not_found' ? 'file_browser.ref_not_found' : 'file_browser.error')}</Text>
    : (
      <View className="flex-1">
        {tree.data.truncated ? <View className="border-b border-line bg-amber-500/10 px-3 py-1.5"><Text className="text-[11px] text-amber-600 dark:text-amber-400">{t('file_browser.truncated_notice')}</Text></View> : null}
        <FileTree entries={tree.data.entries} dir={dir} activePath={path || undefined} onOpenDir={next => router.setParams({ dir: next, path: '' })} onOpenFile={openFile} />
      </View>
    );
  const pickerInHeader = wide || !path;
  const rail = (
    <View className="flex-1">
      <View className="flex flex-row items-center justify-between gap-2 border-b border-line px-3 py-2">
        <DenseTabs tabs={[{ key: 'files', label: t('file_browser.title') }, { key: 'history', label: t('file_browser.history') }]} active={tab} onChange={setTab} />
        {!pickerInHeader ? refControl : null}
      </View>
      {tab === 'files' ? treePane : (
        <CommitHistory commits={history.items} nextCursor={history.nextCursor} loading={history.loading} error={history.error}
          onLoadMore={() => { if (history.nextCursor) loadHistory(history.nextCursor); }} onSelect={selectRef} selectedSha={atCommit ? ref : undefined} />
      )}
    </View>
  );
  const filePane = path ? <View className="flex-1"><FileSource key={`${ref}:${path}`} projectId={id} path={path} gitRef={ref} sizeBytes={sizeOf} preview={preview} /></View> : null;
  const fileName = path ? path.split('/').pop() || path : '';
  const railToggle = wide ? (
    <IconButton label={t(folded ? 'file_browser.show_files' : 'file_browser.hide_files')} selected={!folded} onPress={() => fold(!folded)}>
      <View className={folded ? 'text-content-tertiary' : 'text-content'}><Icon name={folded ? 'folder' : 'folderOpen'} size={15} /></View>
    </IconButton>
  ) : null;

  return (
    <View className="flex-1 bg-surface">
      <ScreenHeader title={
        <View className="flex min-w-0 flex-1 flex-row items-center gap-1">
          <View className="flex min-w-0 shrink flex-row items-center gap-1">
            {railToggle}
            {!path ? <Text className="shrink text-sm font-medium text-content" numberOfLines={1}>{project.name}</Text> : null}
            {pickerInHeader ? refControl : null}
          </View>
          <View className="min-w-0 flex-1 items-center">
            <Text className="text-center text-sm font-medium text-content" numberOfLines={1}>{path ? fileName : t('file_browser.title')}</Text>
            <Text className="text-center text-[10px] text-content-tertiary" numberOfLines={1}>{project.name}</Text>
          </View>
        </View>
      }>
        {path ? (
          <View className="flex flex-row items-center gap-0.5">
            {stack.items.length > 1 ? (
              <>
                <IconButton label={t('file_browser.preview_back')} disabled={stack.index === 0} onPress={() => step(-1)}><View className={stack.index === 0 ? 'text-content-dim' : 'text-content-secondary'}><Icon name="back" size={14} /></View></IconButton>
                <IconButton label={t('file_browser.preview_forward')} disabled={stack.index >= stack.items.length - 1} onPress={() => step(1)}><View className={stack.index >= stack.items.length - 1 ? 'text-content-dim' : 'text-content-secondary'}><Icon name="forward" size={14} /></View></IconButton>
              </>
            ) : null}
            {fileCanPreview(path) ? (
              <IconButton label={t('document.diff_show_preview')} selected={preview} onPress={() => setPreviewOn({ path, value: !preview })}>
                <View className={preview ? 'text-content' : 'text-content-secondary'}><Icon name="eye" size={14} /></View>
              </IconButton>
            ) : null}
            <IconButton label={t('file_browser.download')} disabled={downloading} onPress={download}><View className="text-content-secondary"><Icon name="download" size={14} /></View></IconButton>
          </View>
        ) : null}
      </ScreenHeader>
      <View className="flex-1" onLayout={event => setWidth(event.nativeEvent.layout.width)}>
        {width === 0 ? null : wide ? (
          <View className="flex-1 flex-row" style={{ minHeight: 0 }}>
            {!folded ? <View className="border-r border-line bg-surface" style={{ width: Math.min(RAIL_WIDTH, Math.max(200, width - 320)), flexShrink: 0 }}>{rail}</View> : null}
            <View className="flex-1" style={{ minWidth: 0 }}>
              {filePane ?? (
                <CenteredState icon="file" title={t('file_browser.select_file')} action={folded ? (
                  <Button small onPress={() => fold(false)}><Icon name="folderOpen" size={14} /><Text className="text-xs font-medium text-content-secondary">{t('file_browser.show_files')}</Text></Button>
                ) : undefined} />
              )}
            </View>
          </View>
        ) : (filePane ?? rail)}
      </View>
    </View>
  );
}
