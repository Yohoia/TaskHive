// Add a GitHub account (original route module 1431: GithubConnectGate → GitHub App install). The
// local build has no GitHub App flow; the page keeps the original title and says so.
import { Text } from 'react-native';
import { PageShell } from '../../components/PageShell';
import { Card } from '../../components/ui';
import { useT } from '../../lib/i18n';

export default function GithubConnectPage() {
  const { t } = useT();
  return (
    <PageShell title={t('connect_repo.add_account')}>
      <Card>
        <Text className="text-sm leading-6 text-content-secondary">{t('github_local_body')}</Text>
      </Card>
    </PageShell>
  );
}
