import React from 'react';

const RELOAD_GUARD_KEY = 'nepal_legal_chunk_reload_ts_v1';
const RELOAD_COOLDOWN_MS = 15_000;

export function isStaleChunkError(error: unknown): boolean {
  const name = String((error as { name?: string })?.name || '');
  const message = String((error as { message?: string })?.message || error || '');
  const combined = `${name} ${message}`;
  return (
    name === 'ChunkLoadError' ||
    /Failed to fetch dynamically imported module/i.test(combined) ||
    /error loading dynamically imported module/i.test(combined) ||
    /Importing a module script failed/i.test(combined) ||
    /Loading chunk [^\s]+ failed/i.test(combined) ||
    /Unable to preload CSS/i.test(combined)
  );
}

export function tryReloadOnceForStaleChunk(force = false): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (!force) {
      const lastRaw = window.sessionStorage.getItem(RELOAD_GUARD_KEY);
      const lastTs = lastRaw ? Number(lastRaw) : 0;
      if (Number.isFinite(lastTs) && Date.now() - lastTs < RELOAD_COOLDOWN_MS) {
        return false;
      }
    }
    window.sessionStorage.setItem(RELOAD_GUARD_KEY, String(Date.now()));
    const url = new URL(window.location.href);
    url.searchParams.set('_v', String(Date.now()));
    window.location.replace(url.toString());
    return true;
  } catch {
    try {
      window.location.reload();
      return true;
    } catch {
      return false;
    }
  }
}

export function lazyWithRetry<T extends React.ComponentType<any>>(
  factory: () => Promise<{ default: T }>
): React.LazyExoticComponent<T> {
  return React.lazy(async () => {
    try {
      return await factory();
    } catch (firstErr) {
      if (!isStaleChunkError(firstErr)) {
        throw firstErr;
      }
      // Retry once after a brief delay for transient network blips on mobile
      await new Promise(resolve => window.setTimeout(resolve, 350));
      try {
        return await factory();
      } catch (secondErr) {
        // Stale HTML referencing deleted hashed chunk after a new deploy -> reload cleanly once
        if (isStaleChunkError(secondErr) && tryReloadOnceForStaleChunk(false)) {
          return await new Promise<{ default: T }>(() => {});
        }
        throw secondErr;
      }
    }
  });
}

export function installVitePreloadErrorHandler(): void {
  if (typeof window === 'undefined') return;
  window.addEventListener('vite:preloadError', event => {
    const payload = (event as { payload?: unknown })?.payload;
    if (isStaleChunkError(payload) || !payload) {
      event.preventDefault();
      tryReloadOnceForStaleChunk(false);
    }
  });
}
