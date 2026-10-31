import { useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { Button } from '../ui';
import { api } from '../../lib/api';
import { desktopBridge } from '../../lib/bridge';
import { useT } from '../../lib/i18n';
import { localizeApiError } from '../../lib/apiErrors';
import type { Project } from '../../lib/stores';

export function RepositoryBinding({ project, onUpdated, editable = true }: { project: Project; onUpdated: (project: Project) => void; editable?: boolean }) {
  const { t } = useT();
  const [path, setPath] = useState(project.localPath ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const bind = async () => {
    setBusy(true); setError('');
    try { onUpdated(await api<Project>(`/api/projects/${encodeURIComponent(project.id)}/repository`, { method: 'POST', body: { localPath: path.trim() } })); }
    catch (failure) { setError(localizeApiError(t, failure)); }
    finally { setBusy(false); }
  };
  const choose = async () => {
    try { const folder = await desktopBridge()?.localImport?.pick(); if (folder) setPath(folder.dir); }
    catch (failure) { setError(localizeApiError(t, failure)); }
  };
  return <View className="w-full gap-2">
    <Text className="text-xs leading-5 text-content-secondary">{t('repository_hint')}</Text>
    {project.localPath ? <Text selectable className="font-mono text-xs text-content">{project.localPath} · {project.defaultBranch}</Text> : null}
    {editable ? <>
      <TextInput accessibilityLabel={t('repository_path')} value={path} onChangeText={setPath} editable={!busy} placeholder={t('repository_path')} placeholderTextColor="rgb(var(--text-dim) / 1)" className="h-9 rounded-md border border-line bg-surface-inset px-3 text-xs text-content" />
      <View className="flex-row flex-wrap gap-2">
        {desktopBridge()?.localImport ? <Button small disabled={busy} onPress={() => void choose()}>{t('repository_choose_folder')}</Button> : null}
        <Button small variant="primary" disabled={busy || !path.trim()} onPress={() => void bind()}>{busy ? '…' : t('repository_bind')}</Button>
      </View>
    </> : null}
    {error ? <Text accessibilityRole="alert" className="text-xs text-red-500">{error}</Text> : null}
  </View>;
}
