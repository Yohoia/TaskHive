// Same-origin fetch wrapper with the original client's semantics (createApi, web-beautified
// entry module 687/914): JSON bodies, a 15s default timeout, errors carrying the server's `error`
// code, 204 → undefined. No auth headers — the local server runs a fixed local session.

export class ApiError extends Error {
  readonly status: number;
  readonly code: string | undefined;
  readonly body: unknown;
  constructor(status: number, code: string | undefined, body: unknown) {
    super(code ?? `request_failed_${status}`);
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

export interface ApiOptions {
  method?: string;
  body?: unknown;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export async function api<T = unknown>(path: string, options: ApiOptions = {}): Promise<T> {
  const { method = 'GET', body, timeoutMs = 15000, signal } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const forwardAbort = () => controller.abort();
  signal?.addEventListener('abort', forwardAbort);
  try {
    const res = await fetch(path, {
      method,
      signal: signal ?? controller.signal,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) {
      const payload = (await res.json().catch(() => null)) as { error?: string } | null;
      throw new ApiError(res.status, payload?.error, payload);
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', forwardAbort);
  }
}

export async function apiText(path: string): Promise<string> {
  const res = await fetch(path);
  if (!res.ok) throw new ApiError(res.status, undefined, null);
  return res.text();
}
