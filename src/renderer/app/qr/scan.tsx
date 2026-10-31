// QR scanner (original route module 1520): the phone side of the cloud sign-in hand-over, which
// the local build does not have.
import { Text } from 'react-native';
import { PageShell } from '../../components/PageShell';
import { Card } from '../../components/ui';
import { useT } from '../../lib/i18n';

export default function QrScanPage() {
  const { t } = useT();
  return (
    <PageShell title={t('qr.scan_title')}>
      <Card>
        <Text className="text-sm leading-6 text-content-secondary">{t('qr_local_body')}</Text>
      </Card>
    </PageShell>
  );
}
