// Reconnecting EventSource with the original's behaviour (web-beautified entry modules 716/717 and
// 977): a stale timer (no frame for staleMs) or an error schedules a fresh connection — 300ms
// after a stale cut, otherwise a 2s backoff doubling to 30s plus up to 3s jitter; coming back to
// the foreground, regaining the network or a bfcache restore reconnects at once unless the
// stream is visibly alive; pagehide closes it. The team-stream reader on top tracks `seq` and
// synthesizes `reconnect` when a reopened stream or a gap means events were missed.

const STALE_RETRY_MS = 300;
const BACKOFF_START_MS = 2000;
const BACKOFF_MAX_MS = 30000;
const JITTER_MS = 3000;
export const TEAM_STREAM_STALE_MS = 10000;

export interface SourceHandlers {
  onOpen(): void;
  onError(): void;
  onMessage(data: string): void;
}

interface SourceOptions {
  staleMs?: number;
  onDisconnect?: () => void;
}

// `attach` is called for every connection; `reconnect` is true for every one after the first.
export function openReconnectingSource(url: string, attach: (reconnect: boolean) => SourceHandlers, { staleMs, onDisconnect }: SourceOptions = {}): () => void {
  let source: EventSource | null = null;
  let staleTimer: ReturnType<typeof setTimeout> | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let backoff = BACKOFF_START_MS;
  let disposed = false;
  let lastFrameAt = 0;

  const scheduleStaleCut = () => {
    onDisconnect?.();
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => connect(true), STALE_RETRY_MS);
  };
  const armStale = () => {
    clearTimeout(staleTimer);
    if (staleMs) staleTimer = setTimeout(scheduleStaleCut, staleMs);
  };
  const onFrame = () => {
    lastFrameAt = Date.now();
    armStale();
  };
  // Foreground / online / bfcache: keep a live stream, otherwise reconnect now.
  const revive = () => {
    if (source && staleMs && Date.now() - lastFrameAt < staleMs) return;
    scheduleStaleCut();
  };

  function connect(reconnect: boolean) {
    if (disposed) return;
    source?.close();
    clearTimeout(staleTimer);
    const es = new EventSource(url);
    source = es;
    const handlers = attach(reconnect);
    es.onopen = () => {
      backoff = BACKOFF_START_MS;
      onFrame();
      handlers.onOpen();
    };
    es.onmessage = event => {
      onFrame();
      handlers.onMessage(String(event.data));
    };
    es.onerror = () => {
      if (disposed || source !== es) return;
      es.close();
      handlers.onError();
      onDisconnect?.();
      clearTimeout(retryTimer);
      retryTimer = setTimeout(() => connect(true), backoff + Math.random() * JITTER_MS);
      backoff = Math.min(2 * backoff, BACKOFF_MAX_MS);
    };
    armStale();
  }

  connect(false);

  const onVisibility = () => {
    if (document.visibilityState === 'visible') revive();
  };
  const onPageHide = () => {
    clearTimeout(staleTimer);
    clearTimeout(retryTimer);
    source?.close();
    source = null;
  };
  const onPageShow = (event: PageTransitionEvent) => {
    if (event.persisted) revive();
  };
  const hasDom = typeof window !== 'undefined' && typeof document !== 'undefined';
  if (hasDom) {
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', revive);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);
  }

  return () => {
    disposed = true;
    if (hasDom) {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', revive);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
    }
    clearTimeout(staleTimer);
    clearTimeout(retryTimer);
    source?.close();
  };
}

// The team stream's sequence guard (module 716 applyPing/applyStamped + module 717
// createTeamStreamReader): drop frames at or below the last seq, resync on a gap, on a ping whose
// seq disagrees, and when a reconnected stream opens. Pings are never delivered.
export function createTeamStreamReader(dispatch: (event: { type: string; [key: string]: unknown }) => void) {
  let lastSeq: number | null = null;
  const resync = () => dispatch({ type: 'reconnect' });
  return (reconnect: boolean): SourceHandlers => {
    let pendingResync = reconnect;
    return {
      onOpen: () => {
        if (pendingResync) {
          pendingResync = false;
          resync();
        }
      },
      onError: () => {
        pendingResync = true;
      },
      onMessage: data => {
        if (!data) return;
        let event: { type: string; seq?: number; blip?: boolean; [key: string]: unknown };
        try {
          event = JSON.parse(data);
        } catch {
          return;
        }
        if (event.type === 'ping' && typeof event.seq === 'number') {
          const needsResync = !!event.blip || (lastSeq !== null && event.seq !== lastSeq);
          lastSeq = event.seq;
          if (needsResync) resync();
          return;
        }
        if (typeof event.seq === 'number') {
          if (lastSeq !== null && event.seq <= lastSeq) return;
          const gap = lastSeq !== null && event.seq > lastSeq + 1;
          lastSeq = event.seq;
          if (gap) resync();
        }
        dispatch(event);
      },
    };
  };
}
