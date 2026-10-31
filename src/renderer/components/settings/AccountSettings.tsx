// Settings → Account (original AccountSettings, entry module 1592): the avatar header, the name row
// (pencil → inline input + Save, PATCH /api/user/me {name}) and the read-only email row. The
// original's avatar upload has no local storage endpoint, so the avatar is display-only here.
import { useEffect, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { Button } from '../ui';
import { AgentAvatar } from '../team/AgentAvatar';
import { ErrorNotice, IconButton, InfoList, InfoRow } from './rows';
import { loadMe, patchMe, userStore } from '../../lib/stores';
import { useStore } from '../../lib/store';
import { localizeApiError } from '../../lib/apiErrors';
import { useT } from '../../lib/i18n';

export function AccountSettings() {
  const { t } = useT();
  const { me } = useStore(userStore);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void loadMe();
  }, []);

  const save = async () => {
    const next = name.trim();
    if (!next) return;
    setSaving(true);
    setError(null);
    try {
      await patchMe({ name: next });
      setEditing(false);
    } catch (cause) {
      setError(localizeApiError(t, cause));
    } finally {
      setSaving(false);
    }
  };

  const user = me as (typeof me & { displayName?: string; avatarUrl?: string | null }) | null;
  const displayName = user?.displayName ?? user?.name ?? '';
  return (
    <View className="gap-4">
      {error ? <ErrorNotice message={error} /> : null}
      <InfoList>
        <View className="items-center border-b border-line bg-surface px-4 py-4">
          <AgentAvatar actor={user ? { id: user.id, type: 'user', displayName, email: user.email, avatarUrl: user.avatarUrl ?? null } : null} size="xl" />
        </View>
        <InfoRow label={t('profile.name')}>
          {editing ? (
            <View className="flex-row items-center gap-2">
              <TextInput
                value={name}
                onChangeText={setName}
                autoFocus
                onSubmitEditing={() => void save()}
                className="h-9 w-40 rounded-md border border-line bg-surface-inset px-3 text-sm text-content"
              />
              <Button small variant="primary" disabled={saving || !name.trim()} onPress={() => void save()}>{t('common.save')}</Button>
            </View>
          ) : (
            <View className="flex-row items-center gap-1.5">
              <Text className="text-sm text-content">{displayName || '—'}</Text>
              <IconButton icon="pencil" size={12} label={t('common.edit')} onPress={() => { setName(displayName); setEditing(true); }} />
            </View>
          )}
        </InfoRow>
        <InfoRow label={t('profile.email')} divided={false}>
          <Text className="shrink text-xs text-content-tertiary" numberOfLines={1}>{me?.email || '—'}</Text>
        </InfoRow>
      </InfoList>
    </View>
  );
}
