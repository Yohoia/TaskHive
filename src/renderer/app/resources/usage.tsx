// Usage, after the original's resources/usage (web-beautified entry module 1586): a Token usage tab
// (ranges, totals, the per-model table) and a Subscription usage tab. The local server reports
// the real token figures it has (none until the execution loop runs) and has no machines that
// report subscription windows, so that tab shows the original's empty state.
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { PageShell } from '../../components/PageShell';
import { Button, EmptyState, LoadingRow, Tabs, useTabParam } from '../../components/ui';
import { useStore } from '../../lib/store';
import { fetchUsage, teamsStore, type UsageRange, type UsageResponse } from '../../lib/stores';
import { bcp47, useT } from '../../lib/i18n';

type Range = 'week' | 'days30' | 'year';
const RANGES: Range[] = ['week', 'days30', 'year'];
const TABS = ['tokens', 'subscription'] as const;
interface ModelUsage { provider?: string; modelId?: string; inputTokens?: number; outputTokens?: number; costUsd?: number }

export default function UsagePage() {
  const { t, locale } = useT();
  const router = useRouter();
  const { teamId } = useStore(teamsStore);
  const [tab, setTab] = useTabParam(TABS);
  const [usage, setUsage] = useState<UsageResponse | null>(null);
  const [range, setRange] = useState<Range>('week');
  const [loaded, setLoaded] = useState(false);

  useFocusEffect(useCallback(() => {
    if (!teamId) return;
    void fetchUsage(teamId).then(data => { setUsage(data); setLoaded(true); });
  }, [teamId]));

  const fmt = (value: number) => new Intl.NumberFormat(bcp47(locale), { notation: 'compact', maximumFractionDigits: 1 }).format(value);
  const current: UsageRange | null = usage?.[range] ?? null;
  const tokens = current ? current.total.inputTokens + current.total.outputTokens + current.total.cacheReadTokens + current.total.cacheWriteTokens : 0;
  const empty = !current || (current.runs === 0 && current.calls === 0 && tokens === 0);

  return (
    <PageShell title={t('runtime_usage.title')}>
      <View className="mt-4">
        <Tabs value={tab} tabs={TABS.map(key => ({ key, label: t(key === 'tokens' ? 'runtime_usage.tokens_heading' : 'runtime_usage.subscription_heading') }))} onChange={setTab} />
        {tab === 'tokens' ? (
          <View className="gap-4">
            <Text className="px-1 text-xs leading-5 text-content-dim">{t('runtime_usage.tokens_intro')}</Text>
            <View className="flex flex-row gap-1.5">
              {RANGES.map(key => (
                <Button key={key} small variant={range === key ? 'primary' : 'secondary'} onPress={() => setRange(key)}>
                  {t(key === 'week' ? 'runtime_usage.range_week' : key === 'days30' ? 'runtime_usage.range_days30' : 'runtime_usage.range_year')}
                </Button>
              ))}
            </View>
            {!loaded ? (
              <LoadingRow label={t('loading')} />
            ) : !usage ? (
              <Text className="text-sm text-danger">{t('common.failed')}</Text>
            ) : empty ? (
              <EmptyState icon="usage" title={t('runtime_usage.tokens_empty')} />
            ) : (
              <>
                <View className="flex flex-row overflow-hidden rounded-xl border border-line bg-surface-secondary">
                  <Stat label={t('runtime_usage.stat_tokens')} value={fmt(tokens)} />
                  <Stat label={t('runtime_usage.stat_cost')} value={`$${current!.total.costUsd.toFixed(2)}`} divided />
                  <Stat label={t('runtime_usage.stat_runs')} value={String(current!.runs)} divided />
                  <Stat label={t('runtime_usage.stat_calls')} value={String(current!.calls)} divided />
                </View>
                <Text className="px-1 text-xs text-content-tertiary">
                  {t('runtime_usage.breakdown', {
                    runs: current!.runs, calls: current!.calls, input: fmt(current!.total.inputTokens), output: fmt(current!.total.outputTokens),
                    cacheRead: fmt(current!.total.cacheReadTokens), cacheWrite: fmt(current!.total.cacheWriteTokens),
                  })}
                </Text>
                {(current!.byModel as ModelUsage[]).length > 0 ? (
                  <View className="gap-1.5">
                    <Text className="px-1 text-xs font-medium text-content-tertiary">{t('runtime_usage.by_model')}</Text>
                    <View className="overflow-hidden rounded-xl border border-line">
                      {(current!.byModel as ModelUsage[]).map((row, index) => (
                        <View key={`${row.provider}/${row.modelId}`} className={`flex flex-row items-center gap-3 px-4 py-2 ${index > 0 ? 'border-t border-line' : ''}`}>
                          <Text className="flex-1 font-mono text-xs text-content-secondary" numberOfLines={1}>{row.modelId ?? '—'}</Text>
                          <Text className="text-xs text-content-tertiary">{fmt((row.inputTokens ?? 0) + (row.outputTokens ?? 0))} {t('runtime_usage.tokens_unit')}</Text>
                          <Text className="w-16 text-right text-xs text-content-tertiary">${(row.costUsd ?? 0).toFixed(2)}</Text>
                        </View>
                      ))}
                    </View>
                  </View>
                ) : null}
              </>
            )}
          </View>
        ) : (
          <View className="gap-4">
            <Text className="px-1 text-xs leading-5 text-content-dim">{t('runtime_usage.subscription_intro')}</Text>
            <EmptyState icon="usage" title={t('runtime_usage.empty_title')} body={t('runtime_usage.empty_desc')} />
            <View className="items-center">
              <Button onPress={() => router.push('/resources/machines')}>{t('runtime_usage.empty_action')}</Button>
            </View>
          </View>
        )}
      </View>
    </PageShell>
  );
}

function Stat({ label, value, divided }: { label: string; value: string; divided?: boolean }) {
  return (
    <View className={`flex-1 items-center gap-0.5 px-2 py-3 ${divided ? 'border-l border-line' : ''}`}>
      <Text className="text-base font-semibold text-content" numberOfLines={1}>{value}</Text>
      <Text className="text-[10px] uppercase tracking-wider text-content-tertiary" numberOfLines={1}>{label}</Text>
    </View>
  );
}
