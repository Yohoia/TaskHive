// New project (original route 1517 with NewProjectForm, entry module ~133771): a 560px column,
// step one is the name with an optional icon, "Next" leads to the source step. Locally there is
// only one source — a project without a repository — and the step says why before "Create".
import { useState } from 'react';
import { Image, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Button, ErrorText } from '../../components/ui';
import { Icon } from '../../components/icons';
import { ProjectAvatar } from '../../components/ProjectAvatar';
import { api } from '../../lib/api';
import { localizeApiError } from '../../lib/apiErrors';
import { useT } from '../../lib/i18n';
import { useStore } from '../../lib/store';
import { loadProjects, teamsStore, type Project } from '../../lib/stores';
import { toast } from '../../lib/toast';
import { pickIconDataUrl } from '../../lib/todos';
import { DrawerButton } from '../../components/AppDrawer';

export default function NewProjectPage() {
  const { t } = useT();
  const router = useRouter();
  const { teamId } = useStore(teamsStore);
  const [step, setStep] = useState<'name' | 'repo'>('name');
  const [name, setName] = useState('');
  const [icon, setIcon] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const next = () => { if (name.trim()) setStep('repo'); };

  const create = async () => {
    if (!teamId || !name.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const project = await api<Project>('/api/projects', { method: 'POST', body: { teamId, name: name.trim() } });
      if (icon) await api(`/api/projects/${encodeURIComponent(project.id)}`, { method: 'PATCH', body: { iconUrl: icon } }).catch(() => null);
      await loadProjects(teamId);
      toast.success(t('new_project.created_toast'));
      router.replace({ pathname: '/project/[id]', params: { id: project.id, name: project.name } });
    } catch (cause) {
      setError(localizeApiError(t, cause));
      setBusy(false);
    }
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
                <Pressable accessibilityRole="button" disabled={busy} onPress={() => setStep('name')} hitSlop={6}>
                  <Text className="text-xs text-indigo-500">{t('new_project.change')}</Text>
                </Pressable>
              </View>
              <View className="gap-1.5">
                <Text className="text-xs font-medium text-content-secondary">{t('new_project.source_label')}</Text>
                <View className="rounded-lg border border-line bg-surface-secondary px-4 py-3">
                  <Text className="text-xs leading-5 text-content-secondary">{t('new_project_local_source')}</Text>
                </View>
              </View>
              <ErrorText error={error} />
              <Button variant="primary" disabled={busy || !name.trim()} onPress={() => void create()}>{busy ? '…' : t('new_project.create')}</Button>
            </>
          )}
        </View>
      </View>
    </ScrollView>
  );
}
