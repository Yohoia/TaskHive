// Local question-card service. Reference: original ask_user/close_question and web module 1616's
// questionAnswer submission. Remote tool transport and pi's termination are reused, not replaced.
import { getStore } from './store';
import { activeRunOf, RunError, type ToolHandler } from './runs';
import type { RemoteToolDef } from '../shared/executor';
import { OTHER_OPTION, MAX_ASK_USER_QUESTIONS, MAX_ASK_USER_OPTIONS, formatQuestionAnswers, parseQuestionPayload, questionRefMarker, withQuestionRefs, type QuestionPayload, type QuestionAnswer } from '../../packages/types/src/question';
type Row = { id: string; [key: string]: any };
type Publish = (teamId: string, type: string, row: Row) => void;
const store = () => getStore();
const obj = (value: unknown): value is Record<string, any> => !!value && typeof value === 'object' && !Array.isArray(value);
function bounded(value: unknown, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new RunError(400, 'invalid_question');
  return value.replace(/\r/g, '').trim();
}
export function validateQuestions(value: unknown): QuestionPayload {
  if (!obj(value) || !Array.isArray(value.questions) || !value.questions.length || value.questions.length > MAX_ASK_USER_QUESTIONS) throw new RunError(400, 'invalid_question');
  return { questions: value.questions.map((q: unknown) => {
    if (!obj(q) || !Array.isArray(q.options) || q.options.length < 2 || q.options.length > MAX_ASK_USER_OPTIONS || (q.multiSelect !== undefined && typeof q.multiSelect !== 'boolean')) throw new RunError(400, 'invalid_question');
    const options = q.options.map((o: unknown) => { if (!obj(o)) throw new RunError(400, 'invalid_question'); return { label: bounded(o.label, 200), ...(o.description !== undefined ? { description: bounded(o.description, 1000) } : {}) }; });
    if (new Set(options.map(o => o.label)).size !== options.length || options.some(o => o.label === OTHER_OPTION)) throw new RunError(400, 'invalid_question');
    return { question: bounded(q.question, 2000), ...(q.header !== undefined ? { header: bounded(q.header, 80) } : {}), ...(q.multiSelect !== undefined ? { multiSelect: q.multiSelect } : {}), options };
  }) };
}
export const QUESTION_PROMPT = 'Use ask_user when a consequential requirement remains unresolved after inspecting the task and repository. Ask 1–3 focused questions with 2–4 concrete options, recommended choice first; the card adds free text automatically. Explain unfamiliar terms. Calling ask_user ends this turn and parks at the human gate. Do not invent an answer or a plan that assumes it. The user answers in the next turn.';
const askDef: RemoteToolDef = { name: 'ask_user', label: 'Ask user', description: QUESTION_PROMPT, endsTurn: true,
  parameters: { type: 'object', required: ['questions'], properties: { questions: { type: 'array', minItems: 1, maxItems: MAX_ASK_USER_QUESTIONS, items: { type: 'object', required: ['question', 'options'], properties: {
    question: { type: 'string', maxLength: 2000 }, header: { type: 'string', maxLength: 80 }, multiSelect: { type: 'boolean' }, options: { type: 'array', minItems: 2, maxItems: MAX_ASK_USER_OPTIONS, items: { type: 'object', required: ['label'], properties: { label: { type: 'string', maxLength: 200 }, description: { type: 'string', maxLength: 1000 } } } },
  } } } } } };
export function questionToolset(ctx: { teamId: string; conversationId: string; runId: string; agentId: string; scope: 'build' | 'chief'; phase: string; todoId?: string; publish: Publish }) {
  const defs = [askDef];
  if (ctx.scope === 'chief') defs.push({ name: 'close_question', label: 'Withdraw question', description: 'Withdraw an unanswered question in this Chief topic only, with a short reason; never invent an answer.', parameters: { type: 'object', required: ['docId', 'note'], properties: { docId: { type: 'string' }, note: { type: 'string', maxLength: 1000 } } } });
  const onTool: ToolHandler = async (name, params) => {
    if (name === 'close_question') {
      if (ctx.scope !== 'chief' || !obj(params)) throw new RunError(400, 'invalid_question');
      const doc = store().get<Row>('documents', params.docId);
      if (!doc || doc.kind !== 'question' || doc.buildId !== ctx.conversationId || doc.teamId !== ctx.teamId || doc.questionScope !== 'chief') throw new RunError(404, 'question_not_found');
      if (doc.answeredAt != null || doc.closedAt != null) throw new RunError(409, 'question_closed');
      const note = bounded(params.note, 1000);
      const updated = store().transaction(() => store().put('documents', { ...doc, closedAt: Date.now(), closedNote: note }));
      ctx.publish(ctx.teamId, 'document', updated); return `${questionRefMarker(doc.id)} withdrawn: ${note}`;
    }
    if (name !== 'ask_user') throw new RunError(400, 'unknown_tool');
    const payload = validateQuestions(params); const id = `question-${ctx.runId}`;
    const existing = store().get<Row>('documents', id); let changedBuild: Row | undefined;
    const doc = existing ?? store().transaction(() => {
      const parent = store().get<Row>(ctx.scope === 'build' ? 'builds' : 'threads', ctx.conversationId);
      if (!parent || parent.teamId !== ctx.teamId) throw new RunError(404, 'question_not_found');
      if (ctx.scope === 'build') {
        const todo = store().get<Row>('todos', ctx.todoId!); if (todo?.latestBuildId !== parent.id) throw new RunError(409, 'run_view_outdated');
        changedBuild = store().put('builds', { ...parent, v: parent.v + 1, updatedAt: Date.now(), runs: parent.runs.map((r: Row) => r.id === ctx.runId ? { ...r, questionDocIds: [id] } : r) });
      }
      return store().put('documents', { id, kind: 'question', buildId: ctx.conversationId, teamId: ctx.teamId, ...(ctx.todoId ? { todoId: ctx.todoId } : {}),
        content: JSON.stringify({ ...payload, ...(ctx.todoId ? { todoId: ctx.todoId } : {}) }), version: 1, createdAt: Date.now(), agentId: ctx.agentId, runId: ctx.runId,
        questionScope: ctx.scope, questionPhase: ctx.phase, answerSide: ctx.phase.startsWith('plan') ? 'plan' : 'implement' });
    });
    if (changedBuild) ctx.publish(ctx.teamId, 'build', changedBuild);
    ctx.publish(ctx.teamId, 'document', doc);
    return { text: `${questionRefMarker(doc.id)}\nQuestion recorded. End this turn and wait for the user's next turn.`, endTurn: true };
  };
  return { defs, onTool };
}
// Turn cards a reply must reference: questions and the Chief's confirm/input cards (cards.ts).
const TURN_CARDS = ['question', 'confirm', 'input'];
export function questionIds(runId: string): string[] { return store().list<Row>('documents').filter(d => TURN_CARDS.includes(d.kind) && d.runId === runId).map(d => d.id); }
export interface PreparedAnswer { doc: Row; answer: QuestionAnswer[]; content: string }
export function prepareQuestionAnswer(teamId: string, conversationId: string, value: unknown): PreparedAnswer {
  if (!obj(value) || typeof value.docId !== 'string') throw new RunError(400, 'invalid_question_answer');
  const doc = store().get<Row>('documents', value.docId);
  if (!doc || doc.kind !== 'question' || doc.buildId !== conversationId || doc.teamId !== teamId) throw new RunError(404, 'question_not_found');
  if (doc.answeredAt != null || doc.closedAt != null) throw new RunError(409, 'question_closed');
  const payload = parseQuestionPayload(doc.content);
  if (!payload || !Array.isArray(value.answer) || value.answer.length !== payload.questions.length) throw new RunError(400, 'invalid_question_answer');
  const answer = value.answer.map((a: unknown, i: number) => {
    const q = payload.questions[i];
    if (!obj(a) || !Array.isArray(a.chosen) || !a.chosen.length || (!q.multiSelect && a.chosen.length !== 1) || new Set(a.chosen).size !== a.chosen.length || a.chosen.some(s => typeof s !== 'string' || (s !== OTHER_OPTION && !q.options.some(o => o.label === s)))) throw new RunError(400, 'invalid_question_answer');
    if (a.chosen.includes(OTHER_OPTION) && (typeof a.other !== 'string' || !a.other.trim() || a.other.length > 8000)) throw new RunError(400, 'invalid_question_answer');
    return { chosen: [...a.chosen] as string[], ...(a.chosen.includes(OTHER_OPTION) ? { other: a.other.trim() } : {}) };
  });
  return { doc, answer, content: formatQuestionAnswers(payload.questions, answer) };
}
// Called inside the transaction accepting the next turn, after model/machine/state validation.
export function commitQuestionAnswer(prepared: PreparedAnswer, runId: string): Row {
  const current = store().get<Row>('documents', prepared.doc.id);
  if (!current || current.answeredAt != null || current.closedAt != null) throw new RunError(409, 'question_closed');
  return store().put('documents', { ...current, answer: prepared.answer, answeredAt: Date.now(), answerRunId: runId });
}
export function recoverQuestionRefs(): void {
  for (const doc of store().list<Row>('documents').filter(d => TURN_CARDS.includes(d.kind) && d.questionScope)) {
    if (activeRunOf(doc.buildId)) continue;
    const parent = store().get<Row>(doc.questionScope === 'chief' ? 'threads' : 'builds', doc.buildId);
    if (!parent) continue;
    const message = store().get<Row>('messages', doc.runId);
    const content = withQuestionRefs(message?.content ?? 'executor_interrupted', [doc.id]);
    if (!message || message.content !== content) store().put('messages', { ...(message ?? { id: doc.runId, conversationId: doc.buildId, buildId: doc.buildId, role: 'assistant', phase: doc.questionPhase, createdAt: doc.createdAt, isError: true, agent: { agentId: doc.agentId } }), content });
  }
}
