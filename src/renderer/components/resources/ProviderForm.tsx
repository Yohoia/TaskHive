// Provider form pieces, after the original's provider modules (web-beautified entry module 1124
// ProviderFields/providerDraft*, 1127 ProviderModelsEditor/ModelRowModal): the custom-endpoint
// fields, the models list with discovery and hand-entered rows, and the model row editor.
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Button, Checkbox, Select, TextField } from '../ui';
import { Icon } from '../icons';
import { desktopBridge } from '../../lib/bridge';
import { thinkingLabel, useT } from '../../lib/i18n';
import {
  API_TYPE_LABELS, MODEL_PROVIDER_MAX_MODELS, THINKING_CAPS, defaultMaxTokens, digitsOnly, emptyModelRow,
  modelRowsFromDefs, modelRowsToDefs, offersAuthHeader, type ModelDef, type ModelRow,
} from '../../lib/resources';
import { MODEL_PROVIDER_API_TYPES, type ModelProviderApi } from '../../../../packages/types/src/modelProvider';
import { discoverModels, isLocalUrl, probeReachable } from '../../../../packages/core/src/providerDiscovery';
import { verifyProviderEndpoint } from '../../../../packages/core/src/providerVerify';

export interface ProviderDraft {
  label: string; baseUrl: string; api: ModelProviderApi; apiKey: string; authHeader: boolean; models: ModelRow[];
}

export function providerDraftFrom(row?: { label?: string; baseUrl?: string; api?: string; authHeader?: boolean; models?: ModelDef[] }): ProviderDraft {
  return {
    label: row?.label ?? '',
    baseUrl: row?.baseUrl ?? '',
    api: (MODEL_PROVIDER_API_TYPES as readonly string[]).includes(row?.api ?? '') ? (row!.api as ModelProviderApi) : 'openai-completions',
    apiKey: '',
    authHeader: row?.authHeader ?? true,
    models: modelRowsFromDefs(row?.models ?? []),
  };
}

// custom: the endpoint fields and ≥1 model are required; keyRequired: a vendor key must be typed.
export function providerDraftValid(draft: ProviderDraft, custom: boolean, keyRequired: boolean): boolean {
  if (keyRequired && !draft.apiKey.trim()) return false;
  if (!custom) return true;
  const defs = modelRowsToDefs(draft.models);
  return !!draft.label.trim() && !!draft.baseUrl.trim() && defs.length > 0 && defs.length <= MODEL_PROVIDER_MAX_MODELS;
}

export function providerDraftBody(draft: ProviderDraft, custom: boolean): Record<string, unknown> {
  return {
    ...(custom ? {
      label: draft.label.trim(),
      baseUrl: draft.baseUrl.trim(),
      api: draft.api,
      authHeader: offersAuthHeader(draft.api) ? draft.authHeader : undefined,
      models: modelRowsToDefs(draft.models),
    } : {}),
    ...(draft.apiKey ? { apiKey: draft.apiKey } : {}),
  };
}

// The on-device check the original falls back to when its server cannot verify: the desktop main
// process when present (no CORS), else the page itself.
export async function verifyDraftOnDevice(draft: ProviderDraft): Promise<{ ok: boolean; error?: string }> {
  const args = {
    api: draft.api,
    baseUrl: draft.baseUrl.trim(),
    modelId: modelRowsToDefs(draft.models)[0]?.id ?? '',
    apiKey: draft.apiKey || undefined,
    authHeader: offersAuthHeader(draft.api) ? draft.authHeader : undefined,
  };
  const bridge = desktopBridge();
  return (bridge?.verifyProvider ?? verifyProviderEndpoint)(args).catch((cause: unknown) => ({ ok: false, error: String(cause) }));
}

export function ProviderFields({ draft, onChange, custom, edit, verify, onVerifyChange, onEditModel }: {
  draft: ProviderDraft; onChange: (patch: Partial<ProviderDraft>) => void; custom: boolean; edit?: boolean;
  verify?: boolean; onVerifyChange?: (next: boolean) => void; onEditModel: (row: ModelRow | null) => void;
}) {
  const { t } = useT();
  const bearer = offersAuthHeader(draft.api);
  return (
    <View>
      {custom ? (
        <>
          <TextField label={t('providers.label_label')} value={draft.label} onChangeText={label => onChange({ label })} placeholder={t('providers.label_placeholder')} />
          <TextField label={t('providers.base_url_label')} value={draft.baseUrl} onChangeText={baseUrl => onChange({ baseUrl })} mono placeholder={t('providers.base_url_placeholder')} />
          <Text className="mb-1 text-xs font-medium text-content-secondary">{t('providers.api_type_label')}</Text>
          <Select
            value={draft.api}
            options={MODEL_PROVIDER_API_TYPES.map(value => ({ value, label: API_TYPE_LABELS[value] ?? value }))}
            onChange={value => value && onChange({ api: value })}
          />
        </>
      ) : null}
      <TextField
        label={t(custom ? 'providers.api_key_optional_label' : 'providers.api_key_label')}
        value={draft.apiKey}
        onChangeText={apiKey => onChange({ apiKey })}
        password
        placeholder={t(edit ? 'providers.api_key_placeholder_edit' : custom ? 'providers.api_key_optional_placeholder' : 'providers.api_key_placeholder')}
        hint={t('providers.write_only_hint')}
      />
      {custom && bearer ? (
        <View className="mb-3">
          <Checkbox checked={draft.authHeader} onChange={authHeader => onChange({ authHeader })} label={t('providers.auth_header_label')} />
        </View>
      ) : null}
      {custom ? (
        <View className="mb-3">
          <Text className="mb-1.5 text-xs font-medium text-content-secondary">{t('providers.models_label')}</Text>
          <ProviderModelsEditor draft={draft} onChange={models => onChange({ models })} onEdit={onEditModel} />
        </View>
      ) : null}
      {onVerifyChange ? <Checkbox checked={!!verify} onChange={onVerifyChange} label={t('providers.verify_checkbox_label')} /> : null}
    </View>
  );
}

type DiscoverState = 'idle' | 'loading' | 'failed' | 'failed_auth' | 'failed_cors' | 'empty';

function ProviderModelsEditor({ draft, onChange, onEdit }: {
  draft: ProviderDraft; onChange: (models: ModelRow[]) => void; onEdit: (row: ModelRow | null) => void;
}) {
  const { t } = useT();
  const [state, setState] = useState<DiscoverState>('idle');
  const baseUrl = draft.baseUrl.trim();
  const rows = draft.models;

  const discover = async () => {
    setState('loading');
    const args = { api: draft.api, baseUrl, apiKey: draft.apiKey || undefined, authHeader: offersAuthHeader(draft.api) ? draft.authHeader : undefined, timeoutMs: 5000 };
    const bridge = desktopBridge();
    const result = bridge?.discoverModels
      ? await bridge.discoverModels(args).catch(() => ({ models: null, unauthorized: false }))
      : await discoverModels(args);
    const found = result.models;
    if (!found || found.length === 0) {
      const cors = !found && !result.unauthorized && !bridge?.discoverModels && isLocalUrl(baseUrl) && (await probeReachable(baseUrl));
      setState(found ? 'empty' : result.unauthorized ? 'failed_auth' : cors ? 'failed_cors' : 'failed');
      return;
    }
    const known = new Set(rows.map(row => row.id));
    setState('idle');
    onChange([
      ...rows,
      ...found.filter(model => !known.has(model.id)).map(model => ({
        ...emptyModelRow(), id: model.id, name: model.label ?? '', contextWindow: model.contextWindow ? String(model.contextWindow) : '', image: model.image ?? false,
      })),
    ]);
  };

  const notice = state === 'failed' ? 'providers.discover_failed' : state === 'failed_auth' ? 'providers.discover_failed_auth'
    : state === 'failed_cors' ? 'providers.discover_failed_cors' : state === 'empty' ? 'providers.discover_empty' : null;

  return (
    <View className="gap-3">
      <View className="flex flex-row items-center gap-2">
        <Button small onPress={() => void discover()} disabled={!baseUrl || state === 'loading'}>
          {state === 'loading' ? '…' : t('providers.discover_button')}
        </Button>
        {notice ? <Text className="flex-1 text-xs text-content-dim">{t(notice)}</Text> : null}
      </View>
      {rows.length > MODEL_PROVIDER_MAX_MODELS ? (
        <Text className="text-xs text-danger">{t('providers.models_over_limit', { max: MODEL_PROVIDER_MAX_MODELS, count: rows.length })}</Text>
      ) : null}
      {rows.length > 0 ? (
        <View className="max-h-64 overflow-scroll rounded-lg border border-line">
          {rows.map((row, index) => {
            const meta = [
              row.contextWindow || t('providers.model_context_missing'),
              row.image ? t('providers.model_image_label') : '',
              row.reasoning ? `${t('providers.model_reasoning_label')} · ${thinkingLabel(t, row.thinkingCap)}` : '',
            ].filter(Boolean).join(' · ');
            return (
              <Pressable
                key={row.key}
                accessibilityRole="button"
                onPress={() => onEdit(row)}
                className={`flex flex-row items-center gap-2.5 px-3 py-2 hover:bg-surface-hover ${index < rows.length - 1 ? 'border-b border-line' : ''}`}
              >
                <View className="min-w-0 flex-1">
                  <Text className="text-sm text-content" numberOfLines={1}>{row.name || row.id}</Text>
                  <Text className="text-[10px] text-content-dim" numberOfLines={1}>{row.id}{meta ? ` · ${meta}` : ''}</Text>
                </View>
                <Pressable accessibilityRole="button" accessibilityLabel={t('common.remove')} onPress={() => onChange(rows.filter(item => item.key !== row.key))} className="rounded p-1 hover:bg-surface-hover">
                  <Icon name="x" size={13} />
                </Pressable>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      <View className="flex flex-row">
        <Button small onPress={() => onEdit(null)}>{t('providers.add_model_row')}</Button>
      </View>
    </View>
  );
}

// The model row editor (ModelRowModal): shown in place of the provider form, Back returns to it.
export function ModelRowForm({ row, onBack, onSave }: { row: ModelRow | null; onBack: () => void; onSave: (row: ModelRow) => void }) {
  const { t } = useT();
  const [draft, setDraft] = useState<ModelRow>(() => row ?? emptyModelRow());
  const patch = (next: Partial<ModelRow>) => setDraft(current => ({ ...current, ...next }));
  return (
    <View>
      <TextField label={t('providers.model_id_label')} value={draft.id} onChangeText={id => patch({ id })} mono placeholder={t('providers.model_id_placeholder')} />
      <TextField label={t('providers.label_label')} value={draft.name} onChangeText={name => patch({ name })} placeholder={t('providers.model_name_placeholder')} />
      <TextField
        label={t('providers.model_context_label')}
        value={draft.contextWindow}
        onChangeText={value => patch({ contextWindow: digitsOnly(value) })}
        placeholder={t('providers.model_context_placeholder')}
        hint={draft.contextWindow.trim() ? undefined : t('providers.model_context_hint')}
      />
      <TextField
        label={t('providers.model_max_tokens_label')}
        value={draft.maxTokens}
        onChangeText={value => patch({ maxTokens: digitsOnly(value) })}
        placeholder={String(defaultMaxTokens(draft.reasoning))}
      />
      <Checkbox checked={draft.image} onChange={image => patch({ image })} label={t('providers.model_image_label')} />
      <Text className="mb-2 pl-6 text-[11px] leading-4 text-content-dim">{t('providers.model_image_hint')}</Text>
      <Checkbox checked={draft.reasoning} onChange={reasoning => patch({ reasoning })} label={t('providers.model_reasoning_label')} />
      {draft.reasoning ? (
        <View className="mt-1 flex flex-row items-center gap-1.5">
          <Text className="text-[10px] text-content-dim">{t('providers.model_thinking_cap_label')}</Text>
          {THINKING_CAPS.map(cap => (
            <Pressable
              key={cap}
              accessibilityRole="button"
              onPress={() => patch({ thinkingCap: cap })}
              className={`rounded-full border px-2 py-0.5 ${draft.thinkingCap === cap ? 'border-accent bg-accent' : 'border-line-strong'}`}
            >
              <Text className={`text-[11px] ${draft.thinkingCap === cap ? 'text-white' : 'text-content-secondary'}`}>{thinkingLabel(t, cap)}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      <View className="mt-4 flex flex-row justify-end gap-2">
        <Button onPress={onBack}>{t('common.cancel')}</Button>
        <Button variant="primary" disabled={!draft.id.trim()} onPress={() => onSave({ ...draft, id: draft.id.trim() })}>{t('common.save')}</Button>
      </View>
    </View>
  );
}
