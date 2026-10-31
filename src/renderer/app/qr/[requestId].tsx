// QR sign-in approval (original route module 1519): hands the cloud session to a phone. Without
// the cloud there is nothing to approve.
import { Text } from 'react-native';
import { PageShell } from '../../components/PageShell';
import { Card } from '../../components/ui';
import { useT } from '../../lib/i18n';

export default function QrRequestPage() {
  const { t } = useT();
  return (
    <PageShell title={t('qr.approve_title')}>
      <Card>
        <Text className="text-sm leading-6 text-content-secondary">{t('qr_local_body')}</Text>
      </Card>
    </PageShell>
  );
}
