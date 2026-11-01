// The file browser's rail pieces: FileTree (web entry module 1491: breadcrumb, folders then
// files rebuilt from the leaf list), CommitHistory (1490: subject, short SHA, author and age,
// "Load more"), the dense Files/History tab strip and the branch picker (the SelectField the
// files header uses in module 1487: ghost trigger with a branch icon, options with a todo hint
// and recency, a note under the list).
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useT } from '../../lib/i18n';
import { relativeTime } from '../../lib/relTime';
import type { ProjectCommit, RepoTreeEntry } from '../../lib/repository';
import { Icon } from '../icons';

const baseName = (path: string) => { const at = path.lastIndexOf('/'); return at < 0 ? path : path.slice(at + 1); };

export function Skeleton({ widths = ['w-2/3', 'w-1/2', 'w-3/4'] }: { widths?: string[] }) {
  return (
    <View className="gap-2 p-4">
      {widths.map(width => <View key={width} className={`h-3 animate-pulse rounded bg-surface-tertiary ${width}`} />)}
    </View>
  );
}

export function FileTree({ entries, dir, activePath, onOpenDir, onOpenFile }: {
  entries: RepoTreeEntry[]; dir: string; activePath?: string; onOpenDir: (dir: string) => void; onOpenFile: (path: string) => void;
}) {
  const { t } = useT();
  const { dirs, files } = useMemo(() => {
    const prefix = dir ? `${dir}/` : '';
    const folders = new Set<string>(); const leaves: RepoTreeEntry[] = [];
    for (const entry of entries) {
      if (!entry.path.startsWith(prefix)) continue;
      const rest = entry.path.slice(prefix.length); const slash = rest.indexOf('/');
      if (slash < 0) { if (entry.type === 'blob') leaves.push(entry); } else folders.add(rest.slice(0, slash));
    }
    leaves.sort((a, b) => baseName(a.path).localeCompare(baseName(b.path)));
    return { dirs: [...folders].sort((a, b) => a.localeCompare(b)), files: leaves };
  }, [entries, dir]);
  const crumbs = dir ? dir.split('/') : [];
  return (
    <View className="flex-1">
      {crumbs.length > 0 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} className="grow-0 border-b border-line">
          <View className="flex flex-row items-center px-3 py-2">
            <Pressable accessibilityRole="button" onPress={() => onOpenDir('')} hitSlop={6}><Text className="font-mono text-xs text-content-tertiary">/</Text></Pressable>
            {crumbs.map((crumb, index) => {
              const last = index === crumbs.length - 1;
              return (
                <View key={`${crumb}-${index}`} className="flex flex-row items-center">
                  <View className="mx-0.5 text-content-dim"><Icon name="chevronRight" size={10} /></View>
                  <Pressable accessibilityRole="button" disabled={last} onPress={() => onOpenDir(crumbs.slice(0, index + 1).join('/'))} hitSlop={6}>
                    <Text className={`font-mono text-xs ${last ? 'text-content' : 'text-content-tertiary'}`}>{crumb}</Text>
                  </Pressable>
                </View>
              );
            })}
          </View>
        </ScrollView>
      ) : null}
      <ScrollView className="flex-1" contentContainerStyle={{ padding: 8, gap: 2 }}>
        {dirs.length === 0 && files.length === 0 ? <Text className="px-2 py-4 text-sm text-content-tertiary">{t('file_browser.empty_dir')}</Text> : null}
        {dirs.map(name => (
          <Pressable key={`d-${name}`} accessibilityRole="button" onPress={() => onOpenDir(dir ? `${dir}/${name}` : name)} className="flex flex-row items-center gap-2 rounded-md px-2 py-1.5 hover:bg-surface-hover active:bg-surface-hover">
            <View className="text-content-tertiary"><Icon name="folder" size={14} /></View>
            <Text className="flex-1 font-mono text-xs text-content-secondary" numberOfLines={1}>{name}</Text>
            <View className="text-content-dim"><Icon name="chevronRight" size={11} /></View>
          </Pressable>
        ))}
        {files.map(entry => {
          const active = entry.path === activePath;
          return (
            <Pressable key={`f-${entry.path}`} accessibilityRole="button" onPress={() => onOpenFile(entry.path)} className={`flex flex-row items-center gap-2 rounded-md px-2 py-1.5 hover:bg-surface-hover active:bg-surface-hover ${active ? 'bg-surface-secondary' : ''}`}>
              <View className="text-content-dim"><Icon name="document" size={14} /></View>
              <Text className={`flex-1 font-mono text-xs ${active ? 'text-content' : 'text-content-secondary'}`} numberOfLines={1}>{baseName(entry.path)}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

export function CommitHistory({ commits, nextCursor, loading, error, onLoadMore, onSelect, selectedSha }: {
  commits: ProjectCommit[]; nextCursor: string | null; loading: boolean; error: boolean; onLoadMore: () => void; onSelect: (sha: string) => void; selectedSha?: string;
}) {
  const { t, locale } = useT();
  if (commits.length === 0) {
    return loading ? <Skeleton widths={['w-11/12', 'w-2/3', 'w-3/4']} />
      : <Text className="px-3 py-4 text-sm text-content-tertiary">{t(error ? 'file_browser.history_error' : 'file_browser.history_empty')}</Text>;
  }
  return (
    <ScrollView className="flex-1" contentContainerStyle={{ padding: 8, gap: 2 }}>
      {commits.map(commit => {
        const selected = commit.sha === selectedSha;
        return (
          <Pressable key={commit.sha} accessibilityRole="button" onPress={() => onSelect(commit.sha)} className={`gap-0.5 rounded-md px-2 py-1.5 hover:bg-surface-hover active:bg-surface-hover ${selected ? 'bg-surface-secondary' : ''}`}>
            <Text className={`text-xs ${selected ? 'text-content' : 'text-content-secondary'}`} numberOfLines={1}>{commit.subject}</Text>
            <View className="flex flex-row items-center gap-2">
              <Text className="font-mono text-[11px] text-content-dim">{commit.shortSha.slice(0, 7)}</Text>
              <Text className="flex-1 text-[11px] text-content-tertiary" numberOfLines={1}>{commit.authorName} · {relativeTime(commit.authoredAt * 1000, locale)}</Text>
            </View>
          </Pressable>
        );
      })}
      {nextCursor ? (
        <Pressable accessibilityRole="button" disabled={loading} onPress={onLoadMore} className={`items-center rounded-md px-2 py-2 hover:bg-surface-hover ${loading ? 'opacity-50' : ''}`}>
          <Text className="text-xs text-indigo-500">{t('file_browser.load_more')}</Text>
        </Pressable>
      ) : null}
    </ScrollView>
  );
}

export function DenseTabs<T extends string>({ tabs, active, onChange }: { tabs: { key: T; label: string }[]; active: T; onChange: (key: T) => void }) {
  return (
    <View className="flex flex-row items-center gap-0.5 rounded-md bg-surface-secondary p-0.5">
      {tabs.map(tab => (
        <Pressable key={tab.key} accessibilityRole="tab" accessibilityState={{ selected: tab.key === active }} onPress={() => onChange(tab.key)}
          className={`rounded px-2.5 py-1 ${tab.key === active ? 'bg-surface-elevated shadow-sm' : 'hover:bg-surface-hover'}`}>
          <Text className={`text-xs font-medium ${tab.key === active ? 'text-content' : 'text-content-tertiary'}`}>{tab.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export interface BranchOption { value: string; label: string; hint?: string; triggerLabel?: string; meta?: string }
export function BranchPicker({ value, options, onChange, loading, note, maxWidth }: {
  value: string; options: BranchOption[]; onChange: (value: string) => void; loading?: boolean; note?: string; maxWidth: number;
}) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const current = options.find(option => option.value === value);
  return (
    <View className="relative" style={open ? { zIndex: 1000 } : undefined}>
      <Pressable accessibilityRole="button" accessibilityLabel={t('file_browser.branch')} onPress={() => setOpen(prev => !prev)} className="flex flex-row items-center gap-1 rounded-md px-1.5 py-1 hover:bg-surface-hover">
        <View className="shrink-0 text-content-tertiary"><Icon name="gitBranch" size={13} /></View>
        <Text className="shrink text-xs text-content-secondary" numberOfLines={1} style={{ maxWidth }}>{current?.triggerLabel ?? current?.label ?? value}</Text>
        <View className="text-content-dim"><Icon name="chevronDown" size={11} /></View>
      </Pressable>
      {open ? (
        <>
          <Pressable accessibilityRole="none" onPress={() => setOpen(false)} className="fixed inset-0 z-40" />
          <View className="absolute left-0 top-full z-50 mt-1 w-72 overflow-hidden rounded-md border border-line bg-surface-elevated shadow-lg">
            <Text className="border-b border-line px-3 py-2 text-xs font-medium text-content-secondary">{t('file_browser.branch')}</Text>
            <ScrollView style={{ maxHeight: 300 }} contentContainerStyle={{ paddingVertical: 4 }}>
              {loading && options.length <= 1 ? <Skeleton widths={['w-2/3', 'w-1/2']} /> : null}
              {options.map(option => (
                <Pressable key={option.value} accessibilityRole="menuitem" onPress={() => { setOpen(false); onChange(option.value); }}
                  className={`flex flex-row items-center gap-2 px-3 py-1.5 hover:bg-surface-hover ${option.value === value ? 'bg-surface-secondary' : ''}`}>
                  <View className="min-w-0 flex-1">
                    <Text className="font-mono text-xs text-content" numberOfLines={1}>{option.label}</Text>
                    {option.hint ? <Text className="text-[11px] text-content-tertiary" numberOfLines={1}>{option.hint}</Text> : null}
                  </View>
                  {option.meta ? <Text className="shrink-0 text-[11px] text-content-dim">{option.meta}</Text> : null}
                  {option.value === value ? <View className="text-indigo-500"><Icon name="check" size={12} /></View> : null}
                </Pressable>
              ))}
            </ScrollView>
            {note ? <Text className="border-t border-line px-3 py-2 text-[11px] leading-4 text-content-dim">{note}</Text> : null}
          </View>
        </>
      ) : null}
    </View>
  );
}
