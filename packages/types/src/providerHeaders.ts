// OpenCode routes requests by conversation, including probes and auxiliary summaries.
export function openCodeHeaders(
  model: { provider?: string; baseUrl: string },
  sessionId: string,
): Record<string, string> | undefined {
  let isOpenCode = model.provider === 'opencode' || model.provider === 'opencode-go'
  try { isOpenCode ||= new URL(model.baseUrl).hostname === 'opencode.ai' } catch { /* custom URL */ }
  if (!isOpenCode) return undefined
  return { 'x-opencode-session': sessionId, 'user-agent': 'todos' }
}
