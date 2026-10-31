// GitHub install callback (original route module 1434). Nothing is ever installed locally, so
// there is no account to show; the page points at local projects instead.
import { Text } from 'react-native';
import { useRouter } from 'expo-router';
import { PageShell } from '../../components/PageShell';
import { Button, Card } from '../../components/ui';
import { useT } from '../../lib/i18n';

export default function GithubConnectedPage() {
  const { t } = useT();
  const router = useRouter();
  return (
    <PageShell title="GitHub">
      <Card>
        <Text className="mb-4 text-sm leading-6 text-content-secondary">{t('github_local_connected')}</Text>
        <Button onPress={() => router.push('/project/new')}>{t('github_go_new_project')}</Button>
      </Card>
    </PageShell>
  );
}
