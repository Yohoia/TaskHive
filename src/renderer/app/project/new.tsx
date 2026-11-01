// New project (original route 1517 with NewProjectForm, entry module 1145): a 560px column,
// step one is the name with an optional icon, "Next" leads to the file-source step. The original
// offers hosted / GitHub / external repositories, a new hosted repo being empty or seeded by
// "Import a local folder" (desktop shell: pick → inspect → create the project → push). Locally
// there is no hosted Git, so the step offers the local folder, linked in place through POST
// /api/projects/:id/repository (never pushed), or no repository yet. The original's two-phase
// failure handling stays: a project created but not linked offers "Retry" or opening it as is.
import { useState } from 'react';
import { Image, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import type { DesktopFolderInspection } from '../../../../packages/types/src/desktop';
import { Button } from '../../components/ui';
import { Icon } from '../../components/icons';
import { ProjectAvatar } from '../../components/ProjectAvatar';
import { DesktopRequiredCard, ErrorNotice, LocalFolderPanel, RadioOption } from '../../components/repository/LocalFolderPanel';
import { api } from '../../lib/api';
import { localizeApiError } from '../../lib/apiErrors';
import { desktopBridge } from '../../lib/bridge';
import { useT } from '../../lib/i18n';
import { folderProblem } from '../../lib/repository';
import { useStore } from '../../lib/store';
import { loadProjects, teamsStore, type Project } from '../../lib/stores';
import { toast } from '../../lib/toast';
import { pickIconDataUrl } from '../../lib/todos';
import { DrawerButton } from '../../components/AppDrawer';

export default function NewProjectPage() {
  const { t } = useT();
  const router = useRouter();
  const { teamId } = useStore(teamsStore);
  const canPick = !!desktopBridge()?.localImport;
  const [step, setStep] = useState<'name' | 'repo'>('name');
  const [name, setName] = useState('');
  const [icon, setIcon] = useState<string | null>(null);
  const [source, setSource] = useState<'local' | 'none'>(canPick ? 'local' : 'none');
  const [folder, setFolder] = useState<DesktopFolderInspection | null>(null);
  const [created, setCreated] = useState<Project | null>(null);
  const [busy, setBusy] = useState(false);
  const [linking, setLinking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const next = () => { if (name.trim()) setStep('repo'); };
  const open = (project: Project) => router.replace({ pathname: '/project/[id]', params: { id: project.id, name: project.name } });
  const ready = !!name.trim() && (source === 'none' || (!!folder && !folderProblem(folder)));

  const create = async () => {
    if (!teamId || !ready || busy) return;
    setBusy(true);
    setError(null);
    let project = created;
    if (!project) {
      try {
        // The original's empty-project body (newProjectPayload, module 715).
        project = await api<Project>('/api/projects', { method: 'POST', body: { provider: 'platform', teamId, name: name.trim() } });
      } catch (cause) {
        setError(localizeApiError(t, cause));
        setBusy(false);
        return;
      }
      if (icon) await api(`/api/projects/${encodeURIComponent(project.id)}`, { method: 'PATCH', body: { iconUrl: icon } }).catch(() => null);
      await loadProjects(teamId).catch(() => null);
    }
    if (source === 'local' && folder) {
      setCreated(project);
      setLinking(true);
      try {
        await api<Project>(`/api/projects/${encodeURIComponent(project.id)}/repository`, { method: 'POST', body: { localPath: folder.dir } });
      } catch (cause) {
        setError(localizeApiError(t, cause));
        setLinking(false);
        setBusy(false);
        return;
      }
      setLinking(false);
      await loadProjects(teamId).catch(() => null);
      toast.success(t('local_import_done_toast', { dir: folder.dir }));
    } else toast.success(t('new_project.created_toast'));
    open(project);
  };

  return (
    <ScrollView className="flex-1 bg-surface">
      <View className="w-full self-center px-6 pb-16 pt-6" style={{ maxWidth: 560 }}>
        <View className="flex flex-row items-center gap-2">
          <DrawerButton />
          <Text className="text-2xl font-semibold leading-8 text-content">{t('sidebar.new_project')}</Text>
        </View>
        <View className="gap-5 pt-4">
          {step === 'name' ? (
            <>
              <View className="gap-1.5">
                <Text className="text-xs font-medium text-content-secondary">{t('new_project.name_label')}</Text>
                <View className="flex flex-row items-center gap-2">
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('new_project.icon_optional')}
                    onPress={() => { void pickIconDataUrl().then(url => { if (url) setIcon(url); }); }}
                    className="h-10 w-10 items-center justify-center overflow-hidden rounded-md border border-line bg-surface-secondary text-content-dim hover:opacity-80"
                  >
                    {icon ? <Image source={{ uri: icon }} style={{ width: 40, height: 40 }} /> : <Icon name="image" size={15} />}
                  </Pressable>
                  <TextInput
                    accessibilityLabel={t('new_project.name_label')}
                    value={name}
                    onChangeText={setName}
                    onSubmitEditing={next}
                    autoFocus
                    placeholder={t('new_project.name_placeholder')}
                    placeholderTextColor="rgb(var(--text-dim) / 1)"
                    className="h-10 min-w-0 flex-1 rounded-md border border-line bg-surface-inset px-3 text-sm text-content"
                  />
                </View>
                <Text className="text-xs text-content-dim">{t('new_project.icon_optional')}</Text>
              </View>
              <Button variant="primary" disabled={!name.trim()} onPress={next}>{t('new_project.next')}</Button>
            </>
          ) : (
            <>
              <View className="flex flex-row items-center gap-2">
                <ProjectAvatar name={name.trim()} iconUrl={icon} size={24} rounded={6} />
                <Text className="flex-1 text-sm font-medium text-content" numberOfLines={1}>{name}</Text>
                {!created ? (
                  <Pressable accessibilityRole="button" disabled={busy} onPress={() => setStep('name')} hitSlop={6}>
                    <Text className="text-xs text-indigo-500">{t('new_project.change')}</Text>
                  </Pressable>
                ) : null}
              </View>
              <View className="gap-1.5">
                <Text className="text-xs font-medium text-content-secondary">{t('new_project.source_label')}</Text>
                <View accessibilityRole="radiogroup" className="gap-2">
                  <RadioOption title={t('new_project.source_local')} desc={t('new_project_source_local_desc')} selected={source === 'local'} onPress={() => { setSource('local'); setError(null); }} disabled={!!created} />
                  <RadioOption title={t('new_project_source_none')} desc={t('new_project_source_none_desc')} selected={source === 'none'} onPress={() => { setSource('none'); setError(null); }} disabled={!!created} />
                </View>
              </View>
              {source === 'local' ? (canPick ? (
                <LocalFolderPanel
                  folder={folder}
                  disabled={!!created || busy}
                  onPicked={picked => { if (!name.trim() || name === folder?.name) setName(picked.name); setFolder(picked); setError(null); }}
                />
              ) : <DesktopRequiredCard />) : null}
              {error ? <ErrorNotice message={error} /> : null}
              {created && !busy ? <Text className="text-xs leading-5 text-content-secondary">{t('local_import_created_not_linked')}</Text> : null}
              <View className="gap-2">
                <Button variant="primary" disabled={!ready || busy} onPress={() => void create()}>{busy ? '…' : created ? t('local_import_retry') : t('new_project.create')}</Button>
                {linking ? <Text className="text-center text-xs text-content-dim">{t('local_import_linking')}</Text> : null}
                {created && !busy ? <Button onPress={() => open(created)}>{t('local_import_open_unlinked')}</Button> : null}
              </View>
            </>
          )}
        </View>
      </View>
    </ScrollView>
  );
}
