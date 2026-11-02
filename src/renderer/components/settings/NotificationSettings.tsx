// Settings → Notifications (original NotificationSettings, entry module 1598): push plus the
// daily / weekly digest and task-failure email switches, all on by default, each saved on its own
// (PATCH /api/user/me {notificationPrefs: {key: value}}, rolled back with an error toast on
// failure). Locally nothing delivers them — the note under the list says so; the switches still
// persist the preference.
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Switch } from '../ui';
import { InfoList, InfoRow, LocalNote } from './rows';
import { NOTIFICATION_KEYS, notificationPrefsOf, type NotificationKey, type NotificationPrefs } from '../../lib/settings';
import { loadMe, patchMe, userStore } from '../../lib/stores';
import { useStore } from '../../lib/store';
import { localizeApiError } from '../../lib/apiErrors';
import { toast } from '../../lib/toast';
import { useT, type TKey } from '../../lib/i18n';
import { LocalNotifications } from './LocalNotifications';

const LABELS: Record<NotificationKey, TKey> = {
  push: 'profile.notifications',
  dailyDigest: 'profile.dailyDigest',
  weeklyDigest: 'profile.weeklyDigest',
  failureEmail: 'profile.failureEmail',
};

export function NotificationSettings() {
  const { t } = useT();
  const { me } = useStore(userStore);
  const [loaded, setLoaded] = useState(false);
  const [prefs, setPrefs] = useState<NotificationPrefs>(() => notificationPrefsOf(undefined));
  const [saving, setSaving] = useState<NotificationKey | null>(null);

  useEffect(() => {
    void loadMe().finally(() => setLoaded(true));
  }, []);
  useEffect(() => {
    if (me) setPrefs(notificationPrefsOf(me.notificationPrefs));
  }, [me]);

  const toggle = async (key: NotificationKey, value: boolean) => {
    setPrefs(prev => ({ ...prev, [key]: value }));
    setSaving(key);
    try {
      await patchMe({ notificationPrefs: { [key]: value } });
    } catch (cause) {
      setPrefs(prev => ({ ...prev, [key]: !value }));
      toast.error(localizeApiError(t, cause));
    } finally {
      setSaving(null);
    }
  };

  return (
    <View className="gap-3">
      <InfoList>
        {NOTIFICATION_KEYS.map(key => (
          <InfoRow key={key} label={t(LABELS[key])} divided={key !== 'failureEmail'}>
            <Switch
              value={prefs[key]}
              onChange={value => void toggle(key, value)}
              disabled={!loaded || saving === key}
              label={t(LABELS[key])}
            />
          </InfoRow>
        ))}
      </InfoList>
      <LocalNote>{t('settings_notifications_local')}</LocalNote>
      <LocalNotifications />
    </View>
  );
}
