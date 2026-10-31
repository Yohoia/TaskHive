// Upgrade (original route module 1628: plan comparison and checkout). The local build has no plan
// or billing; nothing here pretends checkout exists.
import { Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { PageShell } from '../components/PageShell';
import { Badge, Button, Card } from '../components/ui';
import { useT } from '../lib/i18n';

export default function UpgradePage() {
  const { t } = useT();
  const router = useRouter();
  return (
    <PageShell title={t('upgrade.hero_title')}>
      <Card title={t('local_plan')}>
        <View className="mb-3 flex flex-row items-center gap-2">
          <Badge tone="accent">{t('upgrade_local_current')}</Badge>
          <Text className="text-sm text-content-secondary">{t('upgrade_local_plan')}</Text>
        </View>
        <Text className="mb-4 text-sm leading-6 text-content-secondary">{t('upgrade_local_body')}</Text>
        <Button onPress={() => router.push('/resources/providers')}>{t('upgrade_providers_cta')}</Button>
      </Card>
    </PageShell>
  );
}
