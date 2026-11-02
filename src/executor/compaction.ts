// Model selection follows the original machine's compactionTrimExtension
// (todos/machine-beautified/machine-dist.js:5176–5237). Pi still owns preparation,
// summarization, checkpoints and retries; this adapter only selects request auth/model.
import type { ExtensionFactory, SettingsManager } from '@earendil-works/pi-coding-agent';
import type { ExecutorStep } from '../shared/executor';

type Sdk = typeof import('@earendil-works/pi-coding-agent');
type ModelRef = NonNullable<ExecutorStep['compactionModel']>;

export function compactionExtension(sdk: Sdk, ref: ModelRef, settings: SettingsManager, onUsed: (ref: ModelRef) => void): ExtensionFactory {
  return pi => {
    pi.on('session_before_compact', async (event, ctx) => {
      const model = ctx.modelRegistry.find(ref.provider, ref.modelId);
      if (!model) {
        console.warn('[compaction] Selected summary model is unavailable; using the conversation model.');
        return;
      }
      try {
        const auth = await ctx.modelRegistry.getApiKeyAndHeaders(model);
        if (!auth.ok) {
          console.warn('[compaction] Selected summary model has no usable credentials; using the conversation model.');
          return;
        }
        const headers = Object.fromEntries(Object.entries(auth.headers ?? {}).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
        const compaction = await sdk.compact(
          event.preparation, { ...model, ...(auth.baseUrl ? { baseUrl: auth.baseUrl } : {}) },
          auth.apiKey, headers, event.customInstructions, event.signal, undefined, undefined,
          auth.env, settings.getRetrySettings(), undefined, ctx.sessionManager.getSessionId(),
        );
        onUsed(ref);
        return { compaction };
      } catch (error) {
        if (event.signal.aborted) throw error;
        console.warn('[compaction] Selected summary model failed; using the conversation model.');
      }
    });
  };
}
