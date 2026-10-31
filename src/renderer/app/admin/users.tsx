// Admin: users (original route module 1388). Staff only; the local build has one local user.
import { PageShell } from '../../components/PageShell';
import { Card, EmptyState } from '../../components/ui';
import { useT } from '../../lib/i18n';

export default function AdminUsersPage() {
  const { t } = useT();
  return (
    <PageShell title={t('admin_users.title')}>
      <Card>
        <EmptyState icon="person" title={t('admin_local_title')} body={t('admin_local_body')} />
      </Card>
    </PageShell>
  );
}
