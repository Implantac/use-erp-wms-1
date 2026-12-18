import { useMemo, useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Clock3 } from 'lucide-react';

/**
 * QA-UX r18: the SDK can retry internally without incrementing React Query's
 * failure counter. Observed queries still fetching receive a neutral notice
 * after 1.5s. This only presents status; it never changes transport/retries.
 *
 * QueryCache is an external store. useSyncExternalStore prevents cache
 * notifications emitted during a sibling render from calling this component's
 * setState while that sibling is rendering.
 */
const SLOW_NOTICE_DELAY_MS = 1500;
const MESSAGES = {
  slow: 'Alguns dados estão demorando para carregar. A consulta continua em andamento.',
  retrying: 'Alguns dados estão demorando para carregar. Estamos tentando novamente…',
};
type NoticePhase = keyof typeof MESSAGES;
type CachedQuery = {
  getObserversCount: () => number;
  state: { fetchStatus: string; fetchFailureCount: number };
};
type QueryCacheLike = {
  getAll: () => CachedQuery[];
  subscribe: (callback: () => void) => () => void;
};

function createNoticeStore(cache: QueryCacheLike) {
  const listeners = new Set<() => void>();
  const pendingSince = new Map<CachedQuery, number>();
  let phase: NoticePhase | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let unsubscribeCache: (() => void) | undefined;

  const refresh = () => {
    clearTimeout(timer);
    timer = undefined;
    const now = Date.now();
    const fetching = new Set<CachedQuery>();
    let slow = false;
    let retrying = false;
    let nextDelay = Infinity;

    for (const query of cache.getAll()) {
      if (query.getObserversCount() === 0 || query.state.fetchStatus !== 'fetching') continue;
      fetching.add(query);
      const since = pendingSince.get(query) ?? now;
      pendingSince.set(query, since);
      const remaining = SLOW_NOTICE_DELAY_MS - (now - since);
      if (remaining <= 0) slow = true;
      else nextDelay = Math.min(nextDelay, remaining);
      if (query.state.fetchFailureCount > 0) retrying = true;
    }
    for (const query of pendingSince.keys()) {
      if (!fetching.has(query)) pendingSince.delete(query);
    }

    const nextPhase = retrying ? 'retrying' : slow ? 'slow' : null;
    if (nextPhase !== phase) {
      phase = nextPhase;
      listeners.forEach((listener) => listener());
    }
    if (!nextPhase && Number.isFinite(nextDelay)) {
      timer = setTimeout(refresh, Math.max(0, nextDelay));
    }
  };

  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    if (!unsubscribeCache) {
      unsubscribeCache = cache.subscribe(refresh);
      refresh();
    }
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) {
        unsubscribeCache?.();
        unsubscribeCache = undefined;
        clearTimeout(timer);
        timer = undefined;
        pendingSince.clear();
      }
    };
  };

  return {
    subscribe,
    getSnapshot: () => phase,
  };
}

export function BackendLoadingNotice() {
  const client = useQueryClient();
  const store = useMemo(() => createNoticeStore(client.getQueryCache()), [client]);
  const phase = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);

  if (!phase) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      data-ux-retry-notice="true"
      data-ux-loading-phase={phase}
      className="pointer-events-none fixed bottom-3 left-1/2 z-[99] flex w-[min(calc(100vw-2rem),560px)] -translate-x-1/2 items-center gap-2 rounded-lg border bg-background px-3 py-2 text-xs text-muted-foreground shadow-md"
    >
      <Clock3 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{MESSAGES[phase]}</span>
    </div>
  );
}
