// MCP (original route module 1484: remote MCP endpoint + API key setup). The local server has no
// inbound MCP endpoint, so the page says so and links to the real API key page.
import { Text } from 'react-native';
import { useRouter } from 'expo-router';
import { PageShell } from '../components/PageShell';
import { Button, Card } from '../components/ui';
import { useT } from '../lib/i18n';

export default function McpPage() {
  const { t } = useT();
  const router = useRouter();
  return (
    <PageShell title={t('mcp.title')}>
      <Card title={t('mcp.heading')}>
        <Text className="mb-3 text-sm leading-6 text-content-secondary">{t('mcp_local_body')}</Text>
        <Text className="text-sm leading-6 text-content-secondary">{t('mcp_local_keys')}</Text>
      </Card>
      <Button onPress={() => router.push('/settings?tab=api-keys')}>{t('mcp.auth_manage')}</Button>
    </PageShell>
  );
}
