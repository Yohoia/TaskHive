// Narrow recovery of index.ts:2092–2100, 2490–2505, 3442, 3487–3495. Helpers reconstructed
// from original web module 729 (format/toggle/normalize), not recovered TSX.
export const OTHER_OPTION = '__other__';
export const MAX_ASK_USER_QUESTIONS = 3;
export const MAX_ASK_USER_OPTIONS = 4;
export interface AskUserOption { label: string; description?: string }
export interface AskUserQuestion { question: string; header?: string; multiSelect?: boolean; options: AskUserOption[] }
export interface QuestionPayload { questions: AskUserQuestion[]; todoId?: string }
export interface QuestionAnswer { chosen: string[]; other?: string }
export interface QuestionAnswerSubmission { docId: string; answer: QuestionAnswer[] }
export function parseQuestionPayload(content: string): QuestionPayload | null {
  try { const parsed = JSON.parse(content) as QuestionPayload; return Array.isArray(parsed?.questions) ? parsed : null; } catch { return null; }
}
export const questionRefMarker = (id: string) => `[Question](doc:${id})`;
export function withQuestionRefs(content: string, ids: string[]): string {
  const referenced = new Set([...content.matchAll(/\[([^\]]*)\]\(doc:([A-Za-z0-9_-]+)\)/g)].map(m => m[2]));
  const missing = ids.filter(id => !referenced.has(id));
  return missing.length ? [content.trim(), ...missing.map(questionRefMarker)].filter(Boolean).join('\n\n') : content;
}
export function formatQuestionAnswers(questions: AskUserQuestion[], answers: QuestionAnswer[]): string {
  return questions.map((q, i) => {
    const a = answers[i] ?? { chosen: [] }; const labels = a.chosen.filter(s => s !== OTHER_OPTION);
    if (a.chosen.includes(OTHER_OPTION) && a.other?.trim()) labels.push(a.other.trim());
    return `Q: ${q.question}\nA: ${labels.join('; ')}`;
  }).join('\n\n');
}
export const answersComplete = (answers: QuestionAnswer[]) => answers.every(a => a.chosen.some(s => s !== OTHER_OPTION) || (a.chosen.includes(OTHER_OPTION) && !!a.other?.trim()));
export const normalizeAnswers = (answers: QuestionAnswer[]) => answers.map(a => ({ chosen: a.chosen, ...(a.chosen.includes(OTHER_OPTION) && a.other?.trim() ? { other: a.other.trim() } : {}) }));
export const toggleAnswer = (answers: QuestionAnswer[], i: number, label: string, multi: boolean) => answers.map((a, n) => n !== i ? a : { ...a, chosen: multi ? a.chosen.includes(label) ? a.chosen.filter(s => s !== label) : [...a.chosen, label] : [label] });
