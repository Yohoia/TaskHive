// The Chief's confirm and input cards, reconstructed from the original web ConfirmCard (module
// 1398) and InputCard (module 1401): title/status from the confirm.* / input_card.* tables, the
// card's items or form, Cancel and the action button. Deciding posts {decision} to
// /api/documents/:id/decision or /input, records it on the card, then posts the localized outcome
// as the next Chief step (module 1140 postChiefStep), which continues the conversation. A card is
// actionable only in its own Chief topic, while no turn runs and until the conversation moves past
// it ("Expired."). The secret value is sent once to /input and is never shown or kept afterwards.
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { api } from '../../lib/api';
import { loadThreads, selectThread, subscribeTeamEvents } from '../../lib/stores';
import { useT, type TKey } from '../../lib/i18n';
import { localizeApiError } from '../../lib/apiErrors';
import { toast } from '../../lib/toast';
import { Button, LoadingRow, TextField } from '../ui';
import { Icon } from '../icons';
import { cardDecisionOf, parseConfirmPayload, parseInputPayload, type ConfirmItem, type SetSecretInput, type UpdateTeamInput } from '../../../../packages/types/src/cards';

interface CardDoc { id: string; buildId: string; teamId: string; kind: string; content: string; answer?: { chosen: string[] }[]; answeredAt?: number }
type CardProps = { id: string; conversationId: string; turnBusy?: boolean; superseded?: boolean };

function useCardDoc(id: string) {
  const [doc, setDoc] = useState<CardDoc | null>(null); const [error, setError] = useState<unknown>(null);
  const load = useCallback(() => { api<CardDoc>(`/api/documents/${encodeURIComponent(id)}`).then(setDoc, setError); }, [id]);
  useEffect(() => {
    load();
    return subscribeTeamEvents(event => {
      if (event.type === 'reconnect') load();
      else if (event.type === 'document' && (event.doc as { id?: string } | undefined)?.id === id) setDoc(event.doc as unknown as CardDoc);
    });
  }, [id, load]);
  return { doc, error, record: (chosen: string) => setDoc(current => current && { ...current, answer: [{ chosen: [chosen] }], answeredAt: Date.now() }) };
}
const postChiefStep = (doc: CardDoc, content: string) => api(`/api/teams/${encodeURIComponent(doc.teamId)}/chief/threads/${encodeURIComponent(doc.buildId)}/steps`, {
  method: 'POST', body: { content, clientMessageId: `card-${doc.id}`, tz: Intl.DateTimeFormat().resolvedOptions().timeZone },
});

function Frame({ icon, title, danger, status, children }: { icon: 'alertTriangle' | 'key' | 'users'; title: string; danger?: boolean; status: string | null; children: ReactNode }) {
  return (
    <View className="my-2 gap-2 rounded-xl border border-line bg-surface-elevated p-3">
      <View className="flex-row items-center gap-1.5">
        <Icon name={icon} size={13} className={danger && !status ? 'text-red-600 dark:text-red-400' : 'text-content-secondary'} />
        <Text className={`flex-1 text-xs font-medium ${danger && !status ? 'text-red-600 dark:text-red-400' : 'text-content-secondary'}`} numberOfLines={1}>{title}</Text>
      </View>
      {children}
      {status ? <Text className="text-[11px] text-content-dim">{status}</Text> : null}
    </View>
  );
}

export function ConfirmCard({ id, conversationId, turnBusy, superseded }: CardProps) {
  const { t } = useT(); const router = useRouter();
  const { doc, error, record } = useCardDoc(id);
  const [busy, setBusy] = useState<'confirm' | 'cancel' | null>(null);
  const payload = doc ? parseConfirmPayload(doc.content) : null;
  if (!doc) return error ? <Text className="text-xs text-danger">{localizeApiError(t, error)}</Text> : <LoadingRow label={t('loading')} />;
  if (!payload) return null;
  const k = (key: string) => `confirm.${payload.action}.${key}` as TKey;
  const chosen = cardDecisionOf(doc); const one = payload.items.length === 1; const first = payload.items[0];
  const own = doc.buildId === conversationId;
  const expired = !chosen && !!superseded;
  const enabled = !chosen && !expired && !turnBusy && own;
  const title = one ? t(k('title'), { name: first.label, detail: first.detail ?? '' }) : t(k('title_plural'), { count: payload.items.length });
  const status = chosen ? chosen === 'confirmed' ? t(one ? k('confirmed') : k('confirmed_plural'), { count: payload.items.length }) : t('confirm.cancelled') : expired ? t('confirm.expired') : null;
  const open = (item: ConfirmItem) => payload.action === 'delete_agents' ? () => router.push({ pathname: '/resources/agents/[id]', params: { id: item.id } })
    : payload.action === 'delete_todos' && chosen !== 'confirmed' ? () => router.push({ pathname: '/todo/[id]', params: { id: item.id } })
    : payload.action === 'delete_secrets' ? () => router.push('/resources/secrets')
    : payload.action === 'delete_skills' ? () => router.push({ pathname: '/resources/skills/[id]', params: { id: item.id } })
    : payload.action === 'delete_mcp_servers' ? () => router.push('/resources/connections')
    : payload.action === 'delete_providers' ? () => router.push('/resources/providers')
    : payload.action === 'delete_topics' && !chosen ? () => selectThread(item.id) : undefined;
  const decide = async (decision: 'confirm' | 'cancel') => {
    if (!enabled || busy) return;
    setBusy(decision);
    try {
      const result = await api<{ failed?: string[] }>(`/api/documents/${encodeURIComponent(doc.id)}/decision`, { method: 'POST', body: { decision } });
      record(decision === 'confirm' ? 'confirmed' : 'cancelled');
      const names = (items: ConfirmItem[]) => items.map(item => `"${item.label}"`).join(', ');
      let outcome: string;
      if (decision === 'cancel') outcome = t(k('cancel_result'), { names: names(payload.items) });
      else {
        const failed = new Set(result.failed ?? []);
        const done = payload.items.filter(item => !failed.has(item.id)); const missed = payload.items.filter(item => failed.has(item.id));
        const note = missed.length ? t('confirm.failed_note', { names: names(missed) }) : '';
        if (note) toast.error(note);
        outcome = [done.length ? t(done.length === 1 ? k('result') : k('result_plural'), { names: names(done), count: done.length }) : '', note].filter(Boolean).join(' ');
      }
      if (payload.action === 'delete_topics') await loadThreads(doc.teamId);
      await postChiefStep(doc, outcome);
    } catch (e) { toast.error(localizeApiError(t, e)); }
    finally { setBusy(null); }
  };
  return (
    <Frame icon="alertTriangle" danger title={title} status={status}>
      <View>
        {payload.items.map(item => {
          const onPress = open(item);
          const row = <>
            <View className="min-w-0 flex-1 gap-0.5">
              <Text className="text-xs font-medium text-content" numberOfLines={1}>{item.label}</Text>
              {item.subtitle ? <Text className="text-[11px] text-content-tertiary" numberOfLines={1}>{item.subtitle}</Text> : null}
            </View>
            {item.detail ? <Text className="text-[11px] text-content-dim">{item.detail}</Text> : null}
            {onPress ? <Icon name="chevronRight" size={11} className="text-content-dim" /> : null}
          </>;
          return onPress
            ? <Pressable key={item.id} accessibilityRole="link" onPress={onPress} className="-mx-1 flex-row items-center gap-1.5 rounded px-1 py-1 hover:bg-surface-hover">{row}</Pressable>
            : <View key={item.id} className="flex-row items-center gap-1.5 py-1">{row}</View>;
        })}
      </View>
      {payload.reason && !status ? <Text className="text-[11px] text-content-tertiary">{payload.reason}</Text> : null}
      {status ? null : own ? (
        <View className="flex-row justify-end gap-2">
          <Button small variant="ghost" disabled={!enabled || !!busy} onPress={() => void decide('cancel')}>{t('common.cancel')}</Button>
          <Button small variant="danger" disabled={!enabled || !!busy} onPress={() => void decide('confirm')}>{t(k('confirm_button'))}</Button>
        </View>
      ) : <Text className="text-[11px] text-content-dim">{t('question.other_team')}</Text>}
    </Frame>
  );
}

export function InputCard({ id, conversationId, turnBusy, superseded }: CardProps) {
  const { t } = useT();
  const { doc, error, record } = useCardDoc(id);
  const payload = doc ? parseInputPayload(doc.content) : null;
  const secret = payload?.action === 'set_secret' ? payload as SetSecretInput : null;
  const team = payload?.action === 'update_team' ? payload as UpdateTeamInput : null;
  const [description, setDescription] = useState<string | null>(null);
  const [value, setValue] = useState('');
  const [name, setName] = useState<string | null>(null);
  const [charter, setCharter] = useState<string | null>(null);
  const [busy, setBusy] = useState<'submit' | 'cancel' | null>(null);
  if (!doc) return error ? <Text className="text-xs text-danger">{localizeApiError(t, error)}</Text> : <LoadingRow label={t('loading')} />;
  if (!secret && !team) return null;
  const chosen = cardDecisionOf(doc); const own = doc.buildId === conversationId;
  const expired = !chosen && !!superseded;
  const enabled = !chosen && !expired && !turnBusy && own;
  const create = secret?.mode === 'create';
  const fields = team ? ([['name', 'team.name_label'], ['charter', 'chief.charter']] as const).filter(([key]) => team[key] !== undefined).map(([, label]) => t(label)).join(t('input_card.update_team.separator')) : '';
  const teamName = name ?? team?.name ?? ''; const teamCharter = charter ?? team?.charter ?? '';
  const title = secret ? t(create ? 'input_card.set_secret.title_create' : 'input_card.set_secret.title_update', { name: secret.name }) : t('input_card.update_team.title');
  const saved = secret ? t(create ? 'input_card.set_secret.saved_create' : 'input_card.set_secret.saved_update') : t('input_card.update_team.saved');
  const status = chosen ? chosen === 'submitted' ? saved : t('input_card.cancelled') : expired ? t('input_card.expired') : null;
  const valid = secret ? !create || !!value : team?.name === undefined || !!teamName.trim();
  const submit = async (decision: 'submit' | 'cancel') => {
    if (!enabled || busy) return;
    setBusy(decision);
    try {
      const body = decision === 'cancel' ? {} : secret ? { value: value || undefined, description: description ?? secret.description }
        : { ...(team!.name !== undefined ? { name: teamName.trim() } : {}), ...(team!.charter !== undefined ? { charter: teamCharter } : {}) };
      await api(`/api/documents/${encodeURIComponent(doc.id)}/input`, { method: 'POST', body: { decision, ...body } });
      setValue('');
      record(decision === 'submit' ? 'submitted' : 'cancelled');
      const outcome = secret
        ? t(decision === 'submit' ? create ? 'input_card.set_secret.result_create' : 'input_card.set_secret.result_update' : 'input_card.set_secret.cancel_result', { name: secret.name })
        : t(decision === 'submit' ? 'input_card.update_team.result' : 'input_card.update_team.cancel_result', { fields });
      await postChiefStep(doc, outcome);
    } catch (e) { toast.error(localizeApiError(t, e)); }
    finally { setBusy(null); }
  };
  return (
    <Frame icon={secret ? 'key' : 'users'} title={title} status={status}>
      {enabled ? (
        <View>
          {secret ? <>
            <TextField label={t('secrets.name_label')} value={secret.name} onChangeText={() => {}} disabled />
            {secret.projectName ? <TextField label={t('secrets.scope_label')} value={secret.projectName} onChangeText={() => {}} disabled hint={t('secrets.scope_project_hint')} /> : null}
            <TextField label={t('secrets.description_label')} value={description ?? secret.description} onChangeText={setDescription} placeholder={t('secrets.description_placeholder')} disabled={!!busy} />
            <TextField label={t('secrets.value_label')} value={value} onChangeText={setValue} multiline mono placeholder={t(create ? 'secrets.value_placeholder' : 'secrets.value_placeholder_edit')} hint={t('secrets.value_write_only_hint')} disabled={!!busy} />
          </> : <>
            {team!.name !== undefined ? <TextField label={t('team.name_label')} value={teamName} onChangeText={setName} disabled={!!busy} /> : null}
            {team!.charter !== undefined ? <TextField label={t('chief.charter')} value={teamCharter} onChangeText={setCharter} multiline disabled={!!busy} /> : null}
          </>}
        </View>
      ) : null}
      {status ? null : !own ? <Text className="text-[11px] text-content-dim">{t('question.other_team')}</Text> : (
        <View className="flex-row justify-end gap-2">
          <Button small variant="ghost" disabled={!enabled || !!busy} onPress={() => void submit('cancel')}>{t('common.cancel')}</Button>
          <Button small variant="primary" disabled={!enabled || !valid || !!busy} onPress={() => void submit('submit')}>{t(secret ? 'input_card.set_secret.save' : 'input_card.update_team.save')}</Button>
        </View>
      )}
    </Frame>
  );
}
