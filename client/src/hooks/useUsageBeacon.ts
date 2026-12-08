import { useEffect, useRef } from 'react';
import api from '@/lib/api';
import { toCanonicalSlug } from '@/lib/routes';

const SESSION_KEY_STORAGE = 'erp_usage_session_key';
const TICK_INTERVAL_MS = 5_000;
const FLUSH_INTERVAL_MS = 60_000;
const RECENT_ACTIVITY_WINDOW_MS = 120_000;
const MAX_SECONDS_PER_PING = 120;

export function normalizeBeaconPageSlug(rawLocation: string): string {
  const withoutQuery = (rawLocation || '').split('?')[0].split('#')[0];
  const firstSegment = withoutQuery.replace(/^\/+/, '').split('/')[0] || 'dashboard';
  const canonical = toCanonicalSlug(firstSegment).toLowerCase();
  const sanitized = canonical.replace(/[^a-z0-9_-]/g, '').slice(0, 60);
  return sanitized || 'dashboard';
}

export function shouldTickBeacon(
  visibilityState: string,
  lastInteractionMs: number,
  nowMs: number
): boolean {
  return visibilityState === 'visible' && nowMs - lastInteractionMs <= RECENT_ACTIVITY_WINDOW_MS;
}

function getOrCreateSessionKey(): string {
  try {
    const existing = sessionStorage.getItem(SESSION_KEY_STORAGE);
    if (existing && /^[A-Za-z0-9_-]{8,64}$/.test(existing)) {
      return existing;
    }
    const randomPart =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().replace(/-/g, '')
        : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 14)}`;
    const key = randomPart.slice(0, 48);
    sessionStorage.setItem(SESSION_KEY_STORAGE, key);
    return key;
  } catch {
    return `sess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  }
}

export function useUsageBeacon(enabled: boolean, location: string): void {
  const accumulatedRef = useRef<number>(0);
  const lastActivityRef = useRef<number>(Date.now());
  const currentPageRef = useRef<string>(normalizeBeaconPageSlug(location));
  const sessionKeyRef = useRef<string>('');

  const sendPing = (pageToSend: string) => {
    if (!enabled) return;
    const seconds = Math.min(MAX_SECONDS_PER_PING, Math.floor(accumulatedRef.current));
    if (seconds <= 0) return;
    accumulatedRef.current = 0;

    if (!sessionKeyRef.current) {
      sessionKeyRef.current = getOrCreateSessionKey();
    }

    try {
      void api
        .post('/usage/ping', {
          sessionKey: sessionKeyRef.current,
          page: pageToSend,
          activeSeconds: seconds,
        })
        .catch(() => {
          // Swallow all errors silently: no toasts, no retries, no console noise
        });
    } catch {
      // Swallow silently
    }
  };

  // Flush on route change
  useEffect(() => {
    const nextPage = normalizeBeaconPageSlug(location);
    if (enabled && currentPageRef.current && currentPageRef.current !== nextPage) {
      sendPing(currentPageRef.current);
    }
    currentPageRef.current = nextPage;
  }, [enabled, location]);

  // Activity listeners, 5s ticker, 60s flusher, visibility hidden flush
  useEffect(() => {
    if (!enabled) {
      accumulatedRef.current = 0;
      return;
    }

    sessionKeyRef.current = getOrCreateSessionKey();
    lastActivityRef.current = Date.now();

    const markActivity = () => {
      lastActivityRef.current = Date.now();
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        sendPing(currentPageRef.current);
      } else {
        lastActivityRef.current = Date.now();
      }
    };

    const events: Array<keyof WindowEventMap> = [
      'mousemove',
      'keydown',
      'scroll',
      'touchstart',
      'click',
    ];
    events.forEach((evt) => window.addEventListener(evt, markActivity, { passive: true }));
    document.addEventListener('visibilitychange', handleVisibilityChange);

    const tickTimer = window.setInterval(() => {
      if (shouldTickBeacon(document.visibilityState, lastActivityRef.current, Date.now())) {
        accumulatedRef.current = Math.min(MAX_SECONDS_PER_PING, accumulatedRef.current + 5);
      }
    }, TICK_INTERVAL_MS);

    const flushTimer = window.setInterval(() => {
      sendPing(currentPageRef.current);
    }, FLUSH_INTERVAL_MS);

    return () => {
      events.forEach((evt) => window.removeEventListener(evt, markActivity));
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.clearInterval(tickTimer);
      window.clearInterval(flushTimer);
    };
  }, [enabled]);
}
