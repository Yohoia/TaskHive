// Extracted verbatim from recovered types/index.ts:2839–2845.
export const MODEL_PROVIDER_API_TYPES = [
  'openai-completions',
  'openai-responses',
  'anthropic-messages',
  'google-generative-ai',
] as const
export type ModelProviderApi = (typeof MODEL_PROVIDER_API_TYPES)[number]

// Extracted verbatim from recovered types/index.ts:2895–2924.
// pi ModelDefinition passthrough: only the fields the website edits are typed; server-derived
// builtin defs carry whatever pi ships (thinkingLevelMap, cost, …) untouched.
export interface ModelProviderModelDef {
  id: string
  name?: string
  reasoning?: boolean
  input?: ('text' | 'image')[]
  contextWindow?: number
  maxTokens?: number
  [k: string]: unknown
}

// Over openai-completions, reasoning and the answer share max_tokens, so pi's stock 16384 lets a
// deep thinking phase eat the whole response and end the turn on `length` with no tool call.
// Reasoning models default to the floor builtin catalogs use for such models instead.
export const defaultMaxTokens = (reasoning: boolean | undefined): number => (reasoning ? 64_000 : 16_384)

// pi's registerProvider requires the fields its models.json parser would default — mirror those
// defaults (model-registry.js parseModels) so server catalog and executor register identical defs.
export function fillModelDefDefaults(def: ModelProviderModelDef): ModelProviderModelDef {
  return {
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    ...def,
    name: def.name ?? def.id,
    reasoning: def.reasoning ?? false,
    input: def.input ?? ['text'],
    contextWindow: def.contextWindow ?? 128000,
    maxTokens: def.maxTokens ?? defaultMaxTokens(def.reasoning),
  }
}
