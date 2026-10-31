// Admin: feedback queue (original route module 1249). Staff only; locally there is no queue.
import { PageShell } from '../../components/PageShell';
import { Card, EmptyState } from '../../components/ui';
import { useT } from '../../lib/i18n';

export default function AdminFeedbackPage() {
  const { t } = useT();
  return (
    <PageShell title={t('feedback.admin_title')}>
      <Card>
        <EmptyState icon="person" title={t('admin_local_title')} body={t('admin_local_body')} />
      </Card>
    </PageShell>
  );
}
