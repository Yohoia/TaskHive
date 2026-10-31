// Feedback (original route module 1429 posts to the cloud feedback queue). The local build has no
// channel and sends nothing; the page keeps the original title and points at the desktop log.
import { useEffect, useState } from 'react';
import { Text } from 'react-native';
import { PageShell } from '../components/PageShell';
import { Card } from '../components/ui';
import { desktopBridge } from '../lib/bridge';
import { useT } from '../lib/i18n';

interface MachineState { logPath?: string }

export default function FeedbackPage() {
  const { t } = useT();
  const [logPath, setLogPath] = useState<string | null>(null);
  useEffect(() => {
    void desktopBridge()?.machine.getState().then(state => setLogPath((state as MachineState)?.logPath ?? null)).catch(() => undefined);
  }, []);
  return (
    <PageShell title={t('feedback.title')} subtitle={t('feedback_local_lede')}>
      <Card title={t('feedback_log_label')}>
        <Text className="text-sm leading-6 text-content-secondary">{t('feedback_local_body')}</Text>
        {logPath ? (
          <Text className="mt-2 font-mono text-xs text-content-tertiary" selectable>{logPath}</Text>
        ) : (
          <Text className="mt-2 text-xs text-content-dim">{t('feedback_log_unavailable')}</Text>
        )}
      </Card>
    </PageShell>
  );
}
