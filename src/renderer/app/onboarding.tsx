// Team setup (original route module 1485: machine → runtime → team → project). Locally there is
// no execution machine, so the steps are provider → team → project, each linking to its real page.
import { Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { PageShell } from '../components/PageShell';
import { Button, Card } from '../components/ui';
import { useT, type TKey } from '../lib/i18n';

const STEPS: { title: TKey; body: TKey; action: TKey; href: string }[] = [
  { title: 'onboarding.step2_runtime_title', body: 'onboarding_providers_body', action: 'onboarding.step2_provider_cta', href: '/resources/providers' },
  { title: 'onboarding.step_team_title', body: 'onboarding_team_body', action: 'onboarding_go_team', href: '/team' },
  { title: 'onboarding.step3_project_title', body: 'onboarding_project_body', action: 'new_project', href: '/project/new' },
];

export default function OnboardingPage() {
  const { t } = useT();
  const router = useRouter();
  return (
    <PageShell title={t('onboarding.title')} subtitle={t('onboarding_local_lede')}>
      {STEPS.map((step, index) => (
        <Card key={step.title} title={`${index + 1} · ${t(step.title)}`}>
          <Text className="mb-3 text-sm leading-6 text-content-secondary">{t(step.body)}</Text>
          <Button onPress={() => router.push(step.href as never)}>{t(step.action)}</Button>
        </Card>
      ))}
      <View className="mt-2">
        <Text className="px-1 text-xs leading-5 text-content-dim">{t('onboarding_machine_note')}</Text>
      </View>
    </PageShell>
  );
}
