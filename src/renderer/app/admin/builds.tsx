// Admin: build runs (original route module 1247). Needs a staff session; the local session is
// never staff, so the page stays empty.
import { PageShell } from '../../components/PageShell';
import { Card, EmptyState } from '../../components/ui';
import { useT } from '../../lib/i18n';

export default function AdminBuildsPage() {
  const { t } = useT();
  return (
    <PageShell title={t('admin_builds.title')}>
      <Card>
        <EmptyState icon="kanban" title={t('admin_local_title')} body={t('admin_local_body')} />
      </Card>
    </PageShell>
  );
}
