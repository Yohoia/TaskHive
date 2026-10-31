import type { ModelProviderApi } from '../../types/src/modelProvider'
import { openCodeHeaders } from '../../types/src/providerHeaders'
import { probeFetch, probeHeaders } from './providerDiscovery'

// Client-side stand-in for the server's verifyProviderCandidate, for endpoints the server's egress
// can't reach (a local Ollama, a LAN gateway): one hand-rolled minimal completion per api type —
// never pi's runtime, which must stay out of the app bundle.

const VERIFY_TIMEOUT_MS = 15_000
const PROMPT = 'Reply with exactly: ok'

export interface ClientVerifyArgs {
  api: ModelProviderApi
  baseUrl: string
  modelId: string
  apiKey?: string
  authHeader?: boolean
  headers?: Record<string, string>
}

const REQUESTS: Record<ModelProviderApi, (base: string, model: string) => { url: string; payload: object }> = {
  'openai-completions': (base, model) => ({
    url: `${base}/chat/completions`,
    payload: { model, messages: [{ role: 'user', content: PROMPT }], max_tokens: 16 },
  }),
  'openai-responses': (base, model) => ({
    url: `${base}/responses`,
    payload: { model, input: PROMPT, max_output_tokens: 16 },
  }),
  // The Anthropic SDK gets a bare host and prefixes /v1 itself — same split as MODELS_PATH.
  'anthropic-messages': (base, model) => ({
    url: `${base}/v1/messages`,
    payload: { model, max_tokens: 16, messages: [{ role: 'user', content: PROMPT }] },
  }),
  'google-generative-ai': (base, model) => ({
    url: `${base}/models/${encodeURIComponent(model)}:generateContent`,
    payload: { contents: [{ role: 'user', parts: [{ text: PROMPT }] }], generationConfig: { maxOutputTokens: 16 } },
  }),
}

// Same spirit as the server verifier's PASSING_KINDS: a rate limit or an upstream failure still
// proves the endpoint is real and the caller authenticated, so 429 and 5xx pass.
export async function verifyProviderEndpoint(args: ClientVerifyArgs): Promise<{ ok: boolean; error?: string }> {
  const { url, payload } = REQUESTS[args.api](args.baseUrl.replace(/\/+$/, ''), args.modelId)
  const sessionId = `verify-${Date.now()}-${Math.random().toString(36).slice(2)}`
  try {
    const res = await probeFetch(url, {
      method: 'POST',
      headers: {
        ...probeHeaders(args.api, args.apiKey, !!args.authHeader),
        ...openCodeHeaders(args, sessionId),
        ...args.headers,
        'content-type': 'application/json',
        // Anthropic's API refuses browser-origin calls without this opt-in; harmless elsewhere.
        ...(args.api === 'anthropic-messages' ? { 'anthropic-dangerous-direct-browser-access': 'true' } : {}),
      },
      body: JSON.stringify(payload),
    }, VERIFY_TIMEOUT_MS)
    if (res.ok || res.status === 429 || res.status >= 500) return { ok: true }
    const text = await res.text().catch(() => '')
    return { ok: false, error: text.slice(0, 500) || `HTTP ${res.status}` }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

// Whether a failed server-side verify is worth retrying from this device: only reachability
// failures can come out differently here — an auth or not-found error won't change with the
// network path, so retrying would just make the user wait to see the same failure. null: not
// retried; a failed retry's error is the one to show — the server's says nothing about this device.
export async function clientVerifyFallback(
  kind: string,
  args: ClientVerifyArgs,
  verify: (args: ClientVerifyArgs) => Promise<{ ok: boolean; error?: string }> = verifyProviderEndpoint,
): Promise<{ ok: boolean; error?: string } | null> {
  if (kind !== 'provider_unreachable' && kind !== 'model_timeout') return null
  return verify(args)
}
