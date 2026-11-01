// Question card reconstructed from original web modules 729/QuestionCard. Uses the original
// question payload/answer wire format; the server decides whether the next turn is accepted.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { api } from '../../lib/api';
import { subscribeTeamEvents } from '../../lib/stores';
import { postBuildStep } from '../../lib/builds';
import { useT } from '../../lib/i18n';
import { localizeApiError } from '../../lib/apiErrors';
import { Button, LoadingRow } from '../ui';
import { OTHER_OPTION, answersComplete, normalizeAnswers, parseQuestionPayload, toggleAnswer, type QuestionAnswer } from '../../../../packages/types/src/question';
const drafts = new Map<string, QuestionAnswer[]>();
interface QuestionDoc { id: string; buildId: string; teamId: string; todoId?: string; kind: string; content: string; questionScope: 'build' | 'chief'; answerSide: 'plan' | 'implement'; answer?: QuestionAnswer[]; answeredAt?: number; closedAt?: number; closedNote?: string }
export function QuestionCard({ id, conversationId, turnBusy }: { id: string; conversationId: string; turnBusy?: boolean }) {
  const { t } = useT(); const [doc, setDoc] = useState<QuestionDoc | null>(null); const [available, setAvailable] = useState(false);
  const [answers, setAnswers] = useState<QuestionAnswer[]>(() => drafts.get(id) ?? []); const [submitting, setSubmitting] = useState(false); const [expanded, setExpanded] = useState(false); const [error, setError] = useState<unknown>(null);
  const alive = useRef(true); const terminal = useRef(false);
  const updateAnswers = (fn: (current: QuestionAnswer[]) => QuestionAnswer[]) => setAnswers(current => { const next = fn(current); drafts.set(id, next); return next; });
  const load = useCallback(async () => {
    try {
      const next = await api<QuestionDoc>(`/api/documents/${encodeURIComponent(id)}`);
      let allowed = next.buildId === conversationId;
      if (next.questionScope === 'build') {
        const todo = await api<{ latestBuildId?: string; phase: string }>(`/api/todos/${encodeURIComponent(next.todoId!)}`);
        allowed = allowed && todo.latestBuildId === next.buildId && [next.answerSide === 'plan' ? 'confirm' : 'review', 'failed'].includes(todo.phase);
      }
      if (!alive.current || terminal.current) return;
      if (next.answeredAt != null || next.closedAt != null) { terminal.current = true; drafts.delete(id); }
      setDoc(next); setAvailable(allowed); setError(null);
      setAnswers(current => current.length ? current : parseQuestionPayload(next.content)?.questions.map(() => ({ chosen: [] })) ?? []);
    } catch (e) { if (alive.current) { setAvailable(false); setError(e); } }
  }, [id, conversationId]);
  useEffect(() => {
    alive.current = true; void load();
    const timer = setInterval(() => { if (!terminal.current) void load(); }, 2500);
    const unsubscribe = subscribeTeamEvents(event => {
      // A rewind past the answering turn clears the answer (restore.ts): the card reopens.
      const doc = event.type === 'document' ? event.doc as { id?: string; answeredAt?: number; closedAt?: number } | undefined : undefined;
      if (terminal.current && doc?.id === id && doc.answeredAt == null && doc.closedAt == null) { terminal.current = false; setAnswers([]); setDoc(null); }
      if (!terminal.current && ['document', 'todo', 'build', 'reconnect'].includes(event.type)) void load();
    });
    return () => { alive.current = false; clearInterval(timer); unsubscribe(); };
  }, [load]);
  const payload = doc && parseQuestionPayload(doc.content);
  if (!doc && !error) return <LoadingRow label={t('loading')} />;
  if (!payload || !doc) return <Text className="text-xs text-danger">{localizeApiError(t, error, t('question_unavailable'))}</Text>;
  const recorded = doc.answer; const closed = !!recorded || doc.closedAt != null || !available;
  const disabled = closed || !!turnBusy || submitting;
  const shown = recorded ?? answers;
  const summary = shown.map(a => [...a.chosen.filter(s => s !== OTHER_OPTION), ...(a.chosen.includes(OTHER_OPTION) && a.other ? [a.other] : [])].join('; ')).filter(Boolean).join(' · ');
  const submit = async () => {
    if (disabled || !answersComplete(answers)) return;
    setSubmitting(true); setError(null); const answer = normalizeAnswers(answers); const questionAnswer = { docId: doc.id, answer };
    try {
      if (doc.questionScope === 'build') await postBuildStep(doc.buildId, { action: 'revision', side: doc.answerSide, feedback: '', questionAnswer });
      else await api(`/api/teams/${encodeURIComponent(doc.teamId)}/chief/threads/${encodeURIComponent(doc.buildId)}/steps`, { method: 'POST', body: { questionAnswer } });
      if (alive.current) { terminal.current = true; drafts.delete(id); setDoc({ ...doc, answer, answeredAt: Date.now() }); setExpanded(false); }
    } catch (e) { if (alive.current) setError(e); void load(); }
    finally { if (alive.current) setSubmitting(false); }
  };
  return <View className="my-2 gap-3 rounded-xl border border-line bg-surface-elevated p-3">
    <Pressable accessibilityRole="button" accessibilityLabel={recorded ? t('question.answered') : doc.closedAt ? t('question.withdrawn') : t('question.title')} onPress={() => setExpanded(v => !v)}>
      <Text className="text-sm font-semibold text-content">{recorded ? t('question.answered') : doc.closedAt ? t('question.withdrawn') : closed ? t('question.closed') : t('question.title')}</Text>
      {closed && !expanded && summary ? <Text className="mt-1 text-xs text-content-secondary">{summary}</Text> : null}
      {doc.closedNote ? <Text className="mt-1 text-xs text-content-tertiary">{doc.closedNote}</Text> : null}
    </Pressable>
    {!closed || expanded ? payload.questions.map((q, i) => <View key={i} className="gap-2">
      {q.header ? <Text className="text-[11px] font-medium text-content-tertiary">{q.header}</Text> : null}
      <Text className="text-sm leading-6 text-content">{q.question}</Text>
      {q.multiSelect ? <Text className="text-xs text-content-tertiary">{t('question_multiple')}</Text> : null}
      {[...q.options, { label: OTHER_OPTION }].map(option => {
        const selected = shown[i]?.chosen.includes(option.label) ?? false; const other = option.label === OTHER_OPTION;
        return <View key={option.label}>
          <Pressable accessibilityRole={q.multiSelect ? 'checkbox' : 'radio'} accessibilityLabel={other ? t('question.other') : option.label} accessibilityState={{ checked: selected, disabled }} disabled={disabled} onPress={() => updateAnswers(v => toggleAnswer(v, i, option.label, !!q.multiSelect))} className={`rounded-lg border px-3 py-2 ${selected ? 'border-accent bg-accent/10' : 'border-line hover:bg-surface-hover'}`}>
            <Text className="text-sm text-content">{`${q.multiSelect ? selected ? '✓ ' : '□ ' : selected ? '● ' : '○ '}${other ? t('question.other') : option.label}`}</Text>
            {option.description ? <Text className="mt-1 text-xs leading-5 text-content-tertiary">{option.description}</Text> : null}
          </Pressable>
          {other && selected ? <TextInput multiline accessibilityLabel={`${q.question} · ${t('question.other')}`} editable={!disabled} value={shown[i]?.other ?? ''} maxLength={8000} placeholder={t('question.other_placeholder')} onChangeText={text => updateAnswers(v => v.map((a, n) => n === i ? { ...a, other: text } : a))} className="mt-2 min-h-12 rounded-lg border border-line bg-surface-inset p-2 text-sm text-content" /> : null}
        </View>;
      })}
    </View>) : null}
    {error ? <Text className="text-xs text-danger">{localizeApiError(t, error)}</Text> : null}
    {!closed ? <Button disabled={disabled || !answers.length || !answersComplete(answers)} variant="primary" onPress={() => void submit()}>{t('question.submit')}</Button> : null}
  </View>;
}
