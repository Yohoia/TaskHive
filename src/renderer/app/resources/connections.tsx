import { PageShell } from '../../components/PageShell';
import { McpConnectionsPage } from '../../components/McpConnections';
import { useT } from '../../lib/i18n';

// Connections (web-beautified entry module 1550): the team's outbound MCP servers.
export default function ConnectionsPage() {
  const { t } = useT();
  return (
    <PageShell title={t('connections.title')}>
      <McpConnectionsPage />
    </PageShell>
  );
}
