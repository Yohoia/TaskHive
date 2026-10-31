// A changes document's diff, after the original's ChangesBody (entry module 1423) and
// FileDiffBlock (module 1426): the header bar (file count, +/− totals, expand / collapse all),
// then one block per DiffFile — a pressable path row with its counts (and a preview eye for
// Markdown), the omitted-file notes, the parsed rows of `patch` (packages/core/src/diff.ts) in
// the two-number gutter, and the "show full file" bar for files with canExpand. Every file starts
// collapsed like the original. Search, path filters and syntax colours are not rebuilt yet.
import { memo, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { parseDiff, patchStatus, type Row } from '../../../../packages/core/src/diff';
import { stashDiffPreview, type ChangesDiffState, type DiffFile, type DiffPreview } from '../../lib/builds';
import { useT } from '../../lib/i18n';
import { CenteredState } from '../project/CenteredState';
import { Icon } from '../icons';

const ROW_BG: Record<Row['kind'], string> = { add: 'bg-emerald-500/10', del: 'bg-rose-500/10', hunk: 'bg-surface-secondary', ctx: '', meta: '' };
const MARK: Record<Row['kind'], string> = { add: '+', del: '-', hunk: '', ctx: '', meta: '' };
const CHAR_W = 7.2;

export function DiffCounts({ additions, deletions, textClassName = 'text-[11px] font-mono' }: { additions: number; deletions: number; textClassName?: string }) {
  if (additions <= 0 && deletions <= 0) return null;
  return (
    <View className="shrink-0 flex-row items-center gap-1">
      {additions > 0 ? <Text className={`${textClassName} text-emerald-600 dark:text-emerald-400`}>+{additions}</Text> : null}
      {deletions > 0 ? <Text className={`${textClassName} text-rose-600 dark:text-rose-400`}>−{deletions}</Text> : null}
    </View>
  );
}

const previewKindOf = (path: string): DiffPreview['kind'] | null => (/\.(md|mdx|markdown)$/i.test(path) ? 'markdown' : null);

const FileDiffBlock = memo(function FileDiffBlock({ file, collapsed, onToggle, fullView, onToggleFull, onPreview }: {
  file: DiffFile; collapsed: boolean; onToggle: () => void;
  fullView?: 'loading' | 'expanded' | 'collapsed'; onToggleFull?: () => void; onPreview?: (preview: Omit<DiffPreview, 'projectId' | 'gitRef'>) => void;
}) {
  const { t } = useT();
  const [opened, setOpened] = useState(!collapsed);
  useEffect(() => { if (!collapsed) setOpened(true); }, [collapsed]);
  const parsed = useMemo(() => (opened ? parseDiff(file.patch) : null), [file.patch, opened]);
  const kind = previewKindOf(file.path);
  const previewText = kind && parsed ? (patchStatus(file.patch) === 'removed' ? parsed.oldText : parsed.newText) : '';
  const gutter = ((parsed ? Math.max(2, String(parsed.maxLineNo).length) : 2) + 1) * CHAR_W;
  const showRows = !collapsed && !!parsed && !file.omitted;
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: !collapsed }}
        onPress={onToggle}
        className="flex-row items-center gap-2 border-b border-line bg-surface-secondary py-2.5 pl-3 pr-5"
      >
        <View style={{ transform: [{ rotate: collapsed ? '-90deg' : '0deg' }] }}>
          <Icon name="chevronDown" size={11} className="text-content-tertiary" />
        </View>
        <Text className="min-w-0 shrink font-mono text-xs text-content-secondary" numberOfLines={1} ellipsizeMode="head">{file.path}</Text>
        {onPreview && kind ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('document.diff_show_preview')}
            hitSlop={8}
            onPress={() => {
              const text = previewText || (patchStatus(file.patch) === 'removed' ? parseDiff(file.patch).oldText : parseDiff(file.patch).newText);
              onPreview({ path: file.path, kind, content: text });
            }}
          >
            <Icon name="eye" size={14} className="text-content-tertiary" />
          </Pressable>
        ) : null}
        <View className="flex-1" />
        <DiffCounts additions={file.additions} deletions={file.deletions} />
      </Pressable>
      {!collapsed && file.omitted ? (
        <View className="border-b border-line px-3 py-3">
          <Text className="text-xs text-content-tertiary">{t(file.omitted === 'budget' ? 'document.diff_file_deferred' : 'document.diff_file_too_large')}</Text>
        </View>
      ) : null}
      {showRows ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <View style={{ minWidth: '100%' }}>
            {parsed.rows.map((row, index) => (
              <View key={index} className={`flex-row ${ROW_BG[row.kind]}`} style={{ minHeight: 20 }}>
                {'side' in row ? (
                  <>
                    <Text className="text-right font-mono text-[12px] leading-5 text-content-dim" style={{ width: gutter, paddingRight: 4 }}>{row.oldNo ?? ''}</Text>
                    <Text className="text-right font-mono text-[12px] leading-5 text-content-dim" style={{ width: gutter, paddingRight: 4 }}>{row.newNo ?? ''}</Text>
                    <Text className="text-center font-mono text-[12px] leading-5 text-content-dim opacity-60" style={{ width: 2 * CHAR_W }}>{MARK[row.kind]}</Text>
                    <Text selectable className="pr-4 font-mono text-[12px] leading-5 text-content-secondary">{row.text || ' '}</Text>
                  </>
                ) : (
                  <Text className="pr-4 font-mono text-[12px] leading-5 text-content-tertiary" style={{ paddingLeft: 2 * gutter + 2 * CHAR_W }} numberOfLines={1}>{row.text}</Text>
                )}
              </View>
            ))}
          </View>
        </ScrollView>
      ) : null}
      {!collapsed && fullView && onToggleFull ? (
        <Pressable accessibilityRole="button" onPress={fullView === 'loading' ? undefined : onToggleFull} className="border-b border-line bg-surface-secondary py-1.5">
          <View className="flex-row items-center gap-2 px-3">
            <Icon name={fullView === 'expanded' ? 'chevronsDownUp' : 'chevronsUpDown'} size={12} className={fullView === 'loading' ? 'animate-pulse text-content' : 'text-content'} />
            <Text className="text-[11px] text-content">{t(fullView === 'expanded' ? 'document.diff_collapse_full' : 'document.diff_load_full')}</Text>
          </View>
        </Pressable>
      ) : null}
    </View>
  );
});

function Skeletons() {
  return (
    <View className="flex-1 gap-3 p-4">
      {['w-2/3', 'w-1/2', 'w-3/4'].map(size => <View key={size} className={`h-4 animate-pulse rounded bg-surface-tertiary ${size}`} />)}
    </View>
  );
}

export function ChangesBody({ state, renderHeader, emptyAction, projectId, gitRef, contentBottom = 24 }: {
  state: ChangesDiffState; renderHeader?: (children?: ReactNode) => ReactNode; emptyAction?: ReactNode;
  projectId?: string; gitRef?: string; contentBottom?: number;
}) {
  const { t } = useT();
  const router = useRouter();
  const { diff, files } = state;
  // null = every file collapsed (the original's initial state); otherwise the collapsed indexes.
  const [collapsedSet, setCollapsedSet] = useState<Set<number> | null>(null);
  useEffect(() => { setCollapsedSet(null); }, [diff, files.length]);
  const header = (children?: ReactNode) => (renderHeader
    ? renderHeader(children)
    : children ? <View className="z-10 h-9 flex-row items-center gap-2 border-b border-line bg-surface px-3">{children}</View> : null);
  const isCollapsed = (index: number) => collapsedSet === null || collapsedSet.has(index);
  const all = () => new Set(files.map((_, index) => index));
  const toggle = (index: number) => setCollapsedSet(prev => {
    const next = prev === null ? all() : new Set(prev);
    if (next.has(index)) next.delete(index); else next.add(index);
    return next;
  });
  const openPreview = (preview: Omit<DiffPreview, 'projectId' | 'gitRef'>) => {
    const key = stashDiffPreview({ ...preview, projectId, gitRef: diff?.headSha ?? gitRef });
    router.push({ pathname: '/diff-preview', params: { key, path: preview.path, ...(projectId ? { projectId } : {}) } });
  };

  if (diff === undefined) {
    return (
      <View className="flex-1">
        {header(
          <>
            <View className="h-3 w-24 animate-pulse rounded bg-surface-tertiary" />
            <View className="h-3 w-10 animate-pulse rounded bg-surface-tertiary" />
            <View className="flex-1" />
          </>,
        )}
        <Skeletons />
      </View>
    );
  }
  if (diff === null || diff.unavailableReason) {
    return (
      <View className="flex-1">
        {header()}
        {diff?.unavailableReason === 'too_large'
          ? <CenteredState icon="folder" title={t('document.diff_too_large_title')} />
          : <CenteredState icon="alertTriangle" title={t(state.againstId ? 'document.diff_compare_unavailable' : 'document.diff_load_unavailable')} />}
      </View>
    );
  }
  if (files.length === 0) {
    return (
      <View className="flex-1">
        {header()}
        <CenteredState icon="changes" title={t(state.againstId ? 'document.diff_compare_identical' : 'document.diff_unavailable')} action={emptyAction} />
      </View>
    );
  }
  const allCollapsed = files.every((_, index) => isCollapsed(index));
  const toggleAll = allCollapsed ? () => setCollapsedSet(new Set()) : () => setCollapsedSet(null);
  const countLabel = t('document.diff_files', { count: files.length });
  const toggleLabel = t(allCollapsed ? 'document.diff_expand_all' : 'document.diff_collapse_all');
  return (
    <View className="flex-1">
      {header(
        <>
          <View accessible accessibilityLabel={countLabel} className="shrink-0 flex-row items-center gap-1">
            <Icon name="file" size={12} className="text-content-tertiary" />
            <Text className="text-xs tabular-nums text-content-tertiary" numberOfLines={1}>{files.length}</Text>
          </View>
          <DiffCounts additions={state.additions} deletions={state.deletions} textClassName="text-xs font-mono" />
          <View className="flex-1" />
          <Pressable accessibilityRole="button" accessibilityLabel={toggleLabel} hitSlop={8} onPress={toggleAll} className="h-7 w-7 items-center justify-center rounded-md hover:bg-surface-hover">
            <Icon name={allCollapsed ? 'chevronsUpDown' : 'chevronsDownUp'} size={14} className="text-content-tertiary" />
          </Pressable>
        </>,
      )}
      <ScrollView className="flex-1" contentContainerStyle={{ paddingBottom: contentBottom }}>
        {files.map((file, index) => (
          <FileDiffBlock
            key={`${file.path}-${index}`}
            file={file}
            collapsed={isCollapsed(index)}
            onToggle={() => toggle(index)}
            onPreview={openPreview}
            fullView={diff.files[index]?.canExpand ? (state.expanding.has(index) ? 'loading' : state.showingFull.has(index) ? 'expanded' : 'collapsed') : undefined}
            onToggleFull={diff.files[index]?.canExpand && file.omitted !== 'too_large' ? () => state.toggleFull(index) : undefined}
          />
        ))}
      </ScrollView>
    </View>
  );
}
