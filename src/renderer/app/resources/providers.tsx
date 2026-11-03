// Resource management and team setup share the same provider forms.
import { useCallback, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { PageShell } from '../../components/PageShell';
import { Button, Card, ConfirmDialog, ListRow, LoadingRow, Modal, Tabs } from '../../components/ui';
import { Icon } from '../../components/icons';
import { ProviderAddModal, ProviderDetail, ProviderEditModal, chipOf, nameOf, type Preset } from '../../components/resources/ProviderModals';
import { api } from '../../lib/api';
import { localizeApiError } from '../../lib/apiErrors';
import { toast } from '../../lib/toast';
import { useStore } from '../../lib/store';
import { providersStore, teamsStore, type ProviderRow } from '../../lib/stores';
import { useMachines } from '../../lib/machines';
import { RuntimeReport } from '../../components/runtime/RuntimeReport';
import { EXTERNAL_RUNTIMES, runtimeLabel, type ExternalRuntime } from '../../lib/runtimes';
import { useT } from '../../lib/i18n';

export default function ProvidersPage() {
  const { t } = useT();
  const { teamId } = useStore(teamsStore);
  const providers = useStore(providersStore);
  const { machines, reload: reloadMachines } = useMachines(teamId);
  const [tab, setTab] = useState('pi');
  const installed = EXTERNAL_RUNTIMES.filter(runtime => machines?.some(machine => machine.runtimes?.includes(runtime)));
  const active = tab === 'pi' || installed.includes(tab as ExternalRuntime) ? tab : 'pi';
  const [presets, setPresets] = useState<Preset[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [detail, setDetail] = useState<ProviderRow | null>(null);
  const [editing, setEditing] = useState<ProviderRow | null>(null);
  const [adding, setAdding] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<ProviderRow | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    if (!teamId) return;
    const data = await api<{ providers: ProviderRow[]; presets?: Preset[] }>(`/api/teams/${encodeURIComponent(teamId)}/providers`).catch(() => null);
    providersStore.set(data?.providers ?? []);
    setPresets(data?.presets ?? []);
    setLoaded(true);
  }, [teamId]);

  useFocusEffect(useCallback(() => { void reload(); }, [reload]));

  const remove = async () => {
    if (!teamId || !confirmDelete) return;
    setBusy(true);
    try {
      await api(`/api/teams/${encodeURIComponent(teamId)}/providers/${encodeURIComponent(confirmDelete.id)}`, { method: 'DELETE' });
      setDetail(null);
      await reload();
    } catch (cause) {
      toast.error(localizeApiError(t, cause));
    } finally {
      setBusy(false);
      setConfirmDelete(null);
    }
  };

  return (
    <PageShell title={t('sidebar.providers')}>
      <View className="mt-4 gap-3">
        <Tabs value={active} tabs={['pi', ...installed].map(runtime => ({ key: runtime, label: runtimeLabel(t, runtime) }))} onChange={setTab} />
        {active !== 'pi' && teamId ? <RuntimeReport teamId={teamId} runtime={active as ExternalRuntime} machines={machines} reload={reloadMachines} /> : <>

        <Card>
          {!loaded ? (
            <LoadingRow label={t('loading')} />
          ) : providers.length === 0 ? (
            <Text className="py-2 text-sm text-content-tertiary">{t('providers.empty')}</Text>
          ) : (
            providers.map(row => (
              <ListRow
                key={row.id}
                onPress={() => setDetail(row)}
                title={nameOf(row)}
                subtitle={`${t(chipOf(row).labelKey)} · ${row.models?.length ?? 0} ${t('providers.provider_models_title').toLowerCase()}`}
                right={<Icon name="chevronRight" size={13} />}
              />
            ))
          )}
        </Card>

        {loaded ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => setAdding(true)}
            className="mb-4 flex flex-row items-center justify-center gap-2 rounded-lg border border-dashed border-line bg-surface px-3 py-2.5 hover:bg-surface-hover"
          >
            <View className="h-6 w-6 items-center justify-center rounded-full border border-dashed border-line-strong">
              <Icon name="plus" size={12} />
            </View>
            <Text className="text-xs font-medium text-content-dim">{t('providers.add_title')}</Text>
          </Pressable>
        ) : null}

        {loaded && providers.length === 0 ? <Text className="mb-3 px-1 text-xs leading-5 text-content-dim">{t('providers.page_hint')}</Text> : null}
        {loaded ? (
          <Text className="px-1 text-xs leading-5 text-content-dim">
            {t('providers.agent_model_hint', { agents: t('providers.agent_model_hint_agents'), chief: t('providers.agent_model_hint_chief') })}
          </Text>
        ) : null}
        </>}
      </View>

      {detail && !editing ? (
        <Modal title={nameOf(detail)} onClose={() => setDetail(null)}>
          <ProviderDetail row={detail} />
          <View className="mt-4 flex flex-row items-center border-t border-line pt-3">
            <Button variant="danger" small onPress={() => setConfirmDelete(detail)}>{t('common.delete')}</Button>
            <View className="flex-1" />
            <Button variant="primary" small onPress={() => setEditing(detail)}>{t('common.edit')}</Button>
          </View>
        </Modal>
      ) : null}

      {adding && teamId ? (
        <ProviderAddModal teamId={teamId} presets={presets} existing={providers} onClose={() => setAdding(false)} onSaved={reload} />
      ) : null}
      {editing && teamId ? (
        <ProviderEditModal
          key={editing.id}
          teamId={teamId}
          provider={editing}
          onClose={() => { setEditing(null); setDetail(null); }}
          onSaved={reload}
        />
      ) : null}

      {confirmDelete ? (
        <ConfirmDialog
          title={t('providers.delete_title')}
          message={t('providers.delete_message', { name: nameOf(confirmDelete) })}
          confirmText={t('common.delete')}
          cancelText={t('common.cancel')}
          danger
          busy={busy}
          onConfirm={() => void remove()}
          onClose={() => setConfirmDelete(null)}
        />
      ) : null}
    </PageShell>
  );
}
