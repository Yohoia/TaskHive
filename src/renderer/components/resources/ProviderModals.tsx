// Provider forms shared by the resources page and the team setup modal.
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Button, ErrorText, Modal, TextField } from '../ui';
import { Icon } from '../icons';
import { ModelRowForm, ProviderFields, providerDraftBody, providerDraftFrom, providerDraftValid, verifyDraftOnDevice, type ProviderDraft } from './ProviderForm';
import { api } from '../../lib/api';
import { localizeApiError } from '../../lib/apiErrors';
import { toast } from '../../lib/toast';
import type { ProviderRow } from '../../lib/stores';
import { useT, type TKey } from '../../lib/i18n';
import { MODEL_PROVIDER_ID_RE, upsertModelRow, type ModelDef, type ModelRow } from '../../lib/resources';

export interface Preset { id: string; label: string; auth?: string }
type Step = { kind: 'pick' } | { kind: 'custom' } | { kind: 'api_key'; providerId: string; label: string; typed?: boolean };

const KIND_CHIP: Record<string, { labelKey: TKey; tone: string }> = {
  builtin_api_key: { labelKey: 'providers.kind_api_key', tone: 'text-content-secondary' },
  builtin_oauth: { labelKey: 'providers.kind_oauth', tone: 'text-accent' },
  custom: { labelKey: 'providers.kind_custom', tone: 'text-amber-600 dark:text-amber-500' },
};
export const chipOf = (row: ProviderRow) => KIND_CHIP[row.kind ?? 'custom'] ?? KIND_CHIP.custom;
export const nameOf = (row: ProviderRow) => row.label || row.providerId;

export function ProviderDetail({ row }: { row: ProviderRow }) {
  const { t } = useT();
  const chip = chipOf(row);
  const models = (row.models ?? []) as ModelDef[];
  return (
    <View className="gap-4">
      <View className="flex flex-row items-center gap-3">
        <View className="h-10 w-10 items-center justify-center rounded-xl bg-amber-500/10">
          <Icon name="layers" size={18} className="text-amber-500" />
        </View>
        <View className="min-w-0 flex-1">
          <Text className={`text-xs font-medium ${chip.tone}`} numberOfLines={1}>{t(chip.labelKey)}</Text>
          <Text className="font-mono text-[11px] text-content-dim" numberOfLines={1}>{row.baseUrl ?? row.providerId}</Text>
        </View>
      </View>
      <View>
        <Text className="mb-1.5 text-xs font-medium text-content-secondary">{t('providers.provider_models_title')}</Text>
        {models.length === 0 ? (
          <Text className="text-xs text-content-dim">—</Text>
        ) : (
          <View className="max-h-72 overflow-scroll rounded-lg border border-line">
            {models.map((model, index) => (
              <View key={`${model.id ?? model.modelId}-${index}`} className={`flex flex-row items-center gap-2 px-3 py-2 ${index < models.length - 1 ? 'border-b border-line' : ''}`}>
                <View className="min-w-0 flex-1">
                  <Text className="text-sm text-content" numberOfLines={1}>{model.name ?? model.label ?? model.id ?? model.modelId}</Text>
                  <Text className="font-mono text-[10px] text-content-dim" numberOfLines={1}>{model.id ?? model.modelId}</Text>
                </View>
                {model.contextWindow ? (
                  <Text className="text-[10px] text-content-dim">{t('providers.runtime_model_context', { size: `${Math.round(model.contextWindow / 1000)}k` })}</Text>
                ) : null}
              </View>
            ))}
          </View>
        )}
      </View>
    </View>
  );
}

// The original's useProviderSave: save, and when "verify" is on, check the endpoint on this device
// first; a failed check offers "skip verification and save".
function useProviderSave(onDone: () => void) {
  const { t } = useT();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const save = async (request: { path: string; method: string; body: Record<string, unknown> }, verifyDraft: ProviderDraft | null) => {
    setSaving(true);
    setError(null);
    setVerifyError(null);
    try {
      if (verifyDraft) {
        const result = await verifyDraftOnDevice(verifyDraft);
        if (!result.ok) {
          setVerifyError(result.error ?? t('common.failed'));
          return;
        }
      }
      await api(request.path, { method: request.method, body: request.body });
      if (verifyDraft) toast.success(t('providers.verified_locally_toast'));
      onDone();
    } catch (cause) {
      setError(localizeApiError(t, cause));
    } finally {
      setSaving(false);
    }
  };
  return { save, saving, error, verifyError, reset: () => { setError(null); setVerifyError(null); } };
}

function VerifyNotice({ error, verifyError, busy, onSkip }: { error: string | null; verifyError: string | null; busy: boolean; onSkip: () => void }) {
  const { t } = useT();
  if (!error && !verifyError) return null;
  return (
    <View className="mt-2 gap-2">
      <ErrorText error={verifyError ?? error} />
      {verifyError ? (
        <View className="flex flex-row">
          <Button small disabled={busy} onPress={onSkip}>{t('providers.skip_verify_retry')}</Button>
        </View>
      ) : null}
    </View>
  );
}

export function ProviderAddModal({ teamId, presets, existing, onClose, onSaved }: {
  teamId: string; presets: Preset[]; existing: ProviderRow[]; onClose: () => void; onSaved: () => Promise<void>;
}) {
  const { t } = useT();
  const [step, setStep] = useState<Step>({ kind: 'pick' });
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState<ProviderDraft>(() => providerDraftFrom());
  const [providerId, setProviderId] = useState('');
  const [verify, setVerify] = useState(true);
  const [modelRow, setModelRow] = useState<{ row: ModelRow | null } | null>(null);
  const { save, saving, error, verifyError, reset } = useProviderSave(() => { void onSaved(); onClose(); });
  const path = `/api/teams/${encodeURIComponent(teamId)}/providers`;

  const back = () => { setStep({ kind: 'pick' }); reset(); setDraft(providerDraftFrom()); setProviderId(''); setVerify(true); };

  const id = (step.kind === 'api_key' && !step.typed ? step.providerId : providerId).trim();
  const idProblem = step.kind !== 'api_key' || step.typed
    ? !id ? null : !MODEL_PROVIDER_ID_RE.test(id) ? t('providers_invalid_id') : existing.some(row => row.providerId === id) ? t('providers.error_duplicate_provider') : null
    : null;
  const valid = !saving && !!id && !idProblem && (step.kind === 'api_key' ? providerDraftValid(draft, false, true) : providerDraftValid(draft, true, false));

  const submit = (withVerify: boolean) => {
    if (step.kind === 'api_key') {
      void save({ path, method: 'POST', body: { kind: 'builtin_api_key', providerId: id, apiKey: draft.apiKey } }, null);
    } else {
      void save({ path, method: 'POST', body: { kind: 'custom', providerId: id, ...providerDraftBody(draft, true) } }, withVerify ? draft : null);
    }
  };

  if (modelRow) {
    return (
      <Modal title={t(modelRow.row ? 'providers.model_edit_title' : 'providers.add_model_row')} onClose={onClose}>
        <ModelRowForm
          key={modelRow.row?.key ?? 'new'}
          row={modelRow.row}
          onBack={() => setModelRow(null)}
          onSave={row => { setDraft(current => ({ ...current, models: upsertModelRow(current.models, row) })); setModelRow(null); }}
        />
      </Modal>
    );
  }

  const query = search.trim().toLowerCase();
  const shown = query ? presets.filter(preset => preset.label.toLowerCase().includes(query) || preset.id.toLowerCase().includes(query)) : presets;
  const title = step.kind === 'pick' ? t('providers.add_title') : step.kind === 'custom' ? t('providers.custom_endpoint_label') : step.label;

  return (
    <Modal title={title} onClose={onClose} wide={step.kind !== 'pick'}>
      {step.kind === 'pick' ? (
        <View>
          {presets.length > 0 ? (
            <>
              <TextField value={search} onChangeText={setSearch} placeholder={t('common.search')} />
              <View className="max-h-80 overflow-scroll">
                {shown.length === 0 ? (
                  <Text className="px-4 py-6 text-center text-xs text-content-dim">{t('common.no_results')}</Text>
                ) : shown.map(preset => {
                  const added = existing.some(row => row.providerId === preset.id);
                  return (
                    <Pressable
                      key={preset.id}
                      accessibilityRole="button"
                      disabled={added || preset.auth === 'oauth'}
                      onPress={() => { reset(); setStep({ kind: 'api_key', providerId: preset.id, label: preset.label }); }}
                      className={`flex flex-row items-center gap-2.5 border-b border-line px-1 py-3 ${added || preset.auth === 'oauth' ? 'opacity-40' : 'hover:bg-surface-hover'}`}
                    >
                      <Text className="flex-1 text-sm text-content" numberOfLines={1}>{preset.label}</Text>
                      {added ? <Icon name="check" size={13} /> : preset.auth === 'oauth' ? <Text className="text-[10px] text-content-dim">{t('providers.kind_oauth')}</Text> : null}
                    </Pressable>
                  );
                })}
              </View>
            </>
          ) : (
            <Pressable
              accessibilityRole="button"
              onPress={() => { reset(); setStep({ kind: 'api_key', providerId: '', label: t('providers.kind_api_key'), typed: true }); }}
              className="my-1 flex flex-row items-center gap-2.5 rounded-md border border-dashed border-line px-3 py-3 hover:bg-surface-hover"
            >
              <Icon name="key" size={13} />
              <Text className="text-sm text-content">{t('providers.kind_api_key')}</Text>
            </Pressable>
          )}
          <Pressable
            accessibilityRole="button"
            onPress={() => { reset(); setStep({ kind: 'custom' }); }}
            className="my-2 flex flex-row items-center gap-2.5 rounded-md border border-dashed border-line px-3 py-3 hover:bg-surface-hover"
          >
            <Icon name="layers" size={13} />
            <Text className="text-sm text-content">{t('providers.custom_endpoint_label')}</Text>
          </Pressable>
        </View>
      ) : (
        <View>
          {step.kind === 'custom' || step.typed ? (
            <TextField
              label={t('providers.provider_id_label')}
              value={providerId}
              onChangeText={value => setProviderId(value.toLowerCase().replace(/[^a-z0-9_-]/g, ''))}
              mono
              placeholder={t('providers.provider_id_placeholder')}
              hint={idProblem ?? undefined}
            />
          ) : null}
          <ProviderFields
            draft={draft}
            onChange={patch => setDraft(current => ({ ...current, ...patch }))}
            custom={step.kind === 'custom'}
            verify={verify}
            onVerifyChange={step.kind === 'custom' ? setVerify : undefined}
            onEditModel={row => setModelRow({ row })}
          />
          <VerifyNotice error={error} verifyError={verifyError} busy={saving} onSkip={() => submit(false)} />
          <View className="mt-4 flex flex-row justify-end gap-2">
            <Button onPress={back}>{t('common.cancel')}</Button>
            <Button variant="primary" disabled={!valid} onPress={() => submit(verify)}>{saving ? '…' : t('providers.create')}</Button>
          </View>
        </View>
      )}
    </Modal>
  );
}

// Editing keeps kind and providerId: agents reference the provider by them.
export function ProviderEditModal({ teamId, provider, onClose, onSaved }: {
  teamId: string; provider: ProviderRow; onClose: () => void; onSaved: () => Promise<void>;
}) {
  const { t } = useT();
  const custom = (provider.kind ?? 'custom') === 'custom';
  const [draft, setDraft] = useState<ProviderDraft>(() => providerDraftFrom({ ...provider, models: provider.models as ModelDef[] }));
  const [verify, setVerify] = useState(true);
  const [modelRow, setModelRow] = useState<{ row: ModelRow | null } | null>(null);
  const { save, saving, error, verifyError } = useProviderSave(() => { void onSaved(); onClose(); });
  const submit = (withVerify: boolean) => void save(
    { path: `/api/teams/${encodeURIComponent(teamId)}/providers/${encodeURIComponent(provider.id)}`, method: 'PATCH', body: providerDraftBody(draft, custom) },
    custom && withVerify ? draft : null,
  );

  if (modelRow) {
    return (
      <Modal title={t(modelRow.row ? 'providers.model_edit_title' : 'providers.add_model_row')} onClose={onClose}>
        <ModelRowForm
          key={modelRow.row?.key ?? 'new'}
          row={modelRow.row}
          onBack={() => setModelRow(null)}
          onSave={row => { setDraft(current => ({ ...current, models: upsertModelRow(current.models, row) })); setModelRow(null); }}
        />
      </Modal>
    );
  }

  return (
    <Modal title={nameOf(provider)} onClose={onClose} wide>
      <View className="mb-3 flex flex-row items-center gap-2">
        <Text className={`text-xs font-medium ${chipOf(provider).tone}`}>{t(chipOf(provider).labelKey)}</Text>
        <Text className="text-xs text-content-dim">·</Text>
        <Text className="text-xs text-content-dim">{t('providers.provider_id_label')}</Text>
        <Text className="font-mono text-xs text-content-secondary" selectable>{provider.providerId}</Text>
      </View>
      <ProviderFields
        draft={draft}
        onChange={patch => setDraft(current => ({ ...current, ...patch }))}
        custom={custom}
        edit
        verify={verify}
        onVerifyChange={custom ? setVerify : undefined}
        onEditModel={row => setModelRow({ row })}
      />
      <VerifyNotice error={error} verifyError={verifyError} busy={saving} onSkip={() => submit(false)} />
      <View className="mt-4 flex flex-row justify-end gap-2">
        <Button onPress={onClose}>{t('common.cancel')}</Button>
        <Button variant="primary" disabled={saving || !providerDraftValid(draft, custom, !custom)} onPress={() => submit(verify)}>
          {saving ? '…' : t('common.save')}
        </Button>
      </View>
    </Modal>
  );
}
