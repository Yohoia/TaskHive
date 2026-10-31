// /team/new (original new-team route, entry module 1606): the hint, the team name field and the
// "Create team" button; on success the new team becomes current and the app goes home.
import { useState } from 'react';
import { Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { PageShell } from '../../components/PageShell';
import { Button, TextField } from '../../components/ui';
import { ErrorNotice } from '../../components/settings/rows';
import { api } from '../../lib/api';
import { localizeApiError } from '../../lib/apiErrors';
import { loadTeams, switchTeam, type Team } from '../../lib/stores';
import { useT } from '../../lib/i18n';

export default function NewTeamPage() {
  const { t } = useT();
  const router = useRouter();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const create = async () => {
    const value = name.trim();
    if (!value || busy) return;
    setBusy(true);
    setError(null);
    try {
      const team = await api<Team>('/api/teams', { method: 'POST', body: { name: value } });
      switchTeam(team.id);
      await loadTeams();
      router.replace('/');
    } catch (cause) {
      setError(localizeApiError(t, cause));
      setBusy(false);
    }
  };

  return (
    <PageShell title={t('new_team.title')}>
      <View className="mt-4 gap-4">
        <Text className="text-sm text-content-secondary">{t('new_team.subtitle')}</Text>
        {error ? <ErrorNotice message={error} /> : null}
        <TextField label={t('new_team.name_label')} value={name} onChangeText={setName} placeholder={t('new_team.name_placeholder')} />
        <Button variant="primary" disabled={busy || !name.trim()} onPress={() => void create()}>{t('new_team.create')}</Button>
      </View>
    </PageShell>
  );
}
