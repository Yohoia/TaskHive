// Picking a local folder for a project (web entry module 1150 LocalFolderPanel, with the radio
// option card `B` and the desktop-required card `G` of NewProjectForm, module 1145). The folder is
// read by the shell (bridge localImport.pick → main/services/localImport.ts inspectFolder). The
// original then pushes it into a new hosted repo; locally the project links the existing
// repository in place, so the summary says what linking does and a folder that cannot be linked
// as it is (no repository, no commit, uncommitted changes, detached HEAD) says how to fix it.
import { useState, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import type { DesktopFolderInspection } from '../../../../packages/types/src/desktop';
import { desktopBridge } from '../../lib/bridge';
import { useT, type TKey } from '../../lib/i18n';
import { folderProblem, formatBytes } from '../../lib/repository';
import { Button } from '../ui';
import { Icon } from '../icons';

export function ErrorNotice({ message }: { message: string }) {
  return (
    <View className="gap-1.5 rounded-xl border border-red-500/40 bg-red-500/10 p-3">
      <Text accessibilityRole="alert" className="text-xs text-red-500">{message}</Text>
    </View>
  );
}

export function RadioOption({ title, desc, selected, onPress, disabled }: { title: string; desc: ReactNode; selected: boolean; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: selected, disabled }}
      onPress={onPress}
      disabled={disabled}
      className={`flex flex-row items-start gap-2.5 rounded-md border px-3 py-2.5 ${selected ? 'border-indigo-500 bg-indigo-500/5' : disabled ? 'border-line opacity-50' : 'border-line hover:border-line-strong active:bg-surface-hover'}`}
    >
      <View className={`mt-0.5 h-4 w-4 items-center justify-center rounded-full border ${selected ? 'border-indigo-500' : 'border-line-strong'}`}>
        {selected ? <View className="h-2 w-2 rounded-full bg-indigo-500" /> : null}
      </View>
      <View className="flex-1 gap-0.5">
        <Text className={`text-sm font-medium ${selected ? 'text-indigo-500' : 'text-content'}`}>{title}</Text>
        <Text className="text-xs leading-5 text-content-tertiary">{desc}</Text>
      </View>
    </Pressable>
  );
}

export function DesktopRequiredCard() {
  const { t } = useT();
  return (
    <View className="flex flex-row items-center gap-3 rounded-md border border-line bg-surface-secondary px-3 py-2.5">
      <View className="text-content-tertiary"><Icon name="download" size={15} /></View>
      <View className="flex-1 gap-0.5">
        <Text className="text-sm font-medium text-content">{t('local_import.desktop_required_title')}</Text>
        <Text className="text-xs leading-4 text-content-tertiary">{t('local_import_desktop_required_body')}</Text>
      </View>
    </View>
  );
}

const PROBLEM_KEYS: Record<NonNullable<ReturnType<typeof folderProblem>>, TKey> = {
  empty: 'local_import.empty', plain: 'local_import_plain', unborn: 'local_import_unborn',
  dirty: 'local_import.dirty', detached: 'local_import_detached',
};

export function LocalFolderPanel({ folder, onPicked, disabled }: { folder: DesktopFolderInspection | null; onPicked: (folder: DesktopFolderInspection) => void; disabled?: boolean }) {
  const { t } = useT();
  const [error, setError] = useState<string | null>(null);
  const pick = async () => {
    const bridge = desktopBridge()?.localImport;
    if (!bridge) return;
    setError(null);
    try {
      const picked = await bridge.pick();
      if (picked) onPicked(picked);
    } catch (failure) {
      setError(t((failure as Error).message?.includes('git_missing') ? 'local_import.error_git_missing' : 'local_import.error_inspect'));
    }
  };
  return (
    <View className="gap-3">
      {folder
        ? <FolderCard folder={folder} onChange={disabled ? undefined : () => void pick()} />
        : <View className="self-start"><Button disabled={disabled} onPress={() => void pick()}>{t('local_import.choose_folder')}</Button></View>}
      {error ? <ErrorNotice message={error} /> : null}
      {folder ? <FolderSummary folder={folder} /> : null}
    </View>
  );
}

function FolderCard({ folder, onChange }: { folder: DesktopFolderInspection; onChange?: () => void }) {
  const { t } = useT();
  const size = formatBytes(folder.sizeBytes);
  const stats = folder.hasCommits
    ? t('local_import.stats_git', { count: folder.fileCount, size, branch: folder.branch ?? 'HEAD' })
    : t('local_import.stats_plain', { count: folder.fileCount, size });
  return (
    <View className="flex flex-row items-center gap-3 rounded-lg border border-line px-3 py-2.5">
      <View className="text-content-tertiary"><Icon name="folder" size={16} /></View>
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="text-sm font-medium text-content" numberOfLines={1}>{folder.name}</Text>
        <Text className="text-xs text-content-dim" numberOfLines={1}>{folder.dir}</Text>
        {folder.kind !== 'empty' ? <Text className="text-xs text-content-tertiary" numberOfLines={1}>{stats}</Text> : null}
      </View>
      {onChange ? (
        <Pressable accessibilityRole="button" onPress={onChange} hitSlop={6}>
          <Text className="text-xs text-indigo-500">{t('new_project.change')}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function FolderSummary({ folder }: { folder: DesktopFolderInspection }) {
  const { t } = useT();
  const problem = folderProblem(folder);
  if (problem) return <ErrorNotice message={t(PROBLEM_KEYS[problem])} />;
  const branch = folder.branch ?? 'HEAD';
  const lines = [t('local_import_summary_branch', { branch }), t('local_import_summary_merge', { branch }), t('local_import_summary_no_push')];
  return (
    <View className="gap-1.5">
      {lines.map(line => (
        <View key={line} className="flex flex-row gap-2">
          <Text className="text-xs leading-5 text-content-dim">{'•'}</Text>
          <Text className="flex-1 text-xs leading-5 text-content-secondary">{line}</Text>
        </View>
      ))}
      {folder.remotes.length > 0 ? (
        <View className="mt-1 gap-1 rounded-lg bg-surface-secondary px-3 py-2">
          {folder.remotes.map(remote => <Text key={remote.name} className="font-mono text-xs text-content-dim" numberOfLines={1}>{remote.name} {'→'} {remote.url}</Text>)}
        </View>
      ) : null}
    </View>
  );
}
