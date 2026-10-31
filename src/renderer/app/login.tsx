// Login (original route module 1483: email code / OAuth). The local session is always signed in,
// so visitors move on to the workspace.
import { useEffect } from 'react';
import { Text } from 'react-native';
import { useRouter } from 'expo-router';
import { PageShell } from '../components/PageShell';
import { Card } from '../components/ui';
import { useT } from '../lib/i18n';

export default function LoginPage() {
  const { t } = useT();
  const router = useRouter();
  useEffect(() => {
    const timer = setTimeout(() => router.replace('/'), 600);
    return () => clearTimeout(timer);
  }, [router]);
  return (
    <PageShell title={t('auth.title')}>
      <Card>
        <Text className="text-sm leading-6 text-content-secondary">{t('login_local_body')}</Text>
      </Card>
    </PageShell>
  );
}
