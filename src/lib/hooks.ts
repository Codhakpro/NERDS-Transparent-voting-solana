import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, type Election, type ElectionResults } from './api';

export type ServiceState = 'loading' | 'ready' | 'none' | 'down';

/**
 * Runs `task` now and then every `intervalMs`, but only while the browser tab is
 * visible. When the tab is hidden the timer stops (saving devnet RPC calls), and
 * it runs once immediately when the visitor comes back. Pass `intervalMs = 0` to
 * switch polling off.
 */
export function usePolling(task: () => void, intervalMs: number, deps: unknown[]) {
  const latest = useRef(task);
  latest.current = task;

  useEffect(() => {
    if (!intervalMs) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const start = () => {
      stop();
      latest.current();
      timer = setInterval(() => latest.current(), intervalMs);
    };
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = undefined;
    };
    const onVisibility = () => (document.hidden ? stop() : start());
    if (!document.hidden) start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intervalMs, ...deps]);
}

/** Polls the backend for health and the current election. */
export function useCurrentElection(intervalMs = 8000) {
  const [election, setElection] = useState<Election | null>(null);
  const [demoMode, setDemoMode] = useState(false);
  const [state, setState] = useState<ServiceState>('loading');
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    try {
      const health = await api<{ demoMode?: boolean }>('/health');
      if (!active.current) return;
      setDemoMode(health.demoMode === true);
      try {
        const current = await api<Election>('/elections/current');
        if (!active.current) return;
        setElection(current);
        setState('ready');
      } catch (error) {
        if (!active.current) return;
        if (error instanceof ApiError && error.status === 404) {
          setElection(null);
          setState('none');
        } else {
          setState('down');
        }
      }
    } catch {
      if (active.current) setState('down');
    }
  }, []);

  usePolling(refresh, intervalMs, []);
  return { election, demoMode, state, refresh, setElection };
}

/** Polls verified on-chain results once the voter list is locked. */
export function useResults(election: Election | null, intervalMs = 6000) {
  const [results, setResults] = useState<ElectionResults | null>(null);
  const [error, setError] = useState('');
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const ready = !!election && (election.status === 'open' || election.status === 'closed');
  const id = election?.id;
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    if (!ready) setResults(null);
    return () => {
      active.current = false;
    };
  }, [id, ready]);

  const load = useCallback(() => {
    if (!id || !ready) return;
    api<ElectionResults>(`/elections/${id}/results`)
      .then((data) => {
        if (!active.current) return;
        setResults(data);
        setError('');
        setUpdatedAt(new Date());
      })
      .catch((cause: Error) => active.current && setError(cause.message));
  }, [id, ready]);

  // A closed election can't change, so it refreshes far less often.
  const every = !ready ? 0 : election?.status === 'closed' ? intervalMs * 5 : intervalMs;
  usePolling(load, every, [load]);
  return { results, error, updatedAt, intervalMs: every };
}

export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const run = useCallback(async (fn: () => Promise<string | void>) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const message = await fn();
      if (message) setNotice(message);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  }, []);
  const reset = useCallback(() => {
    setError('');
    setNotice('');
  }, []);
  return { busy, error, notice, run, reset };
}

export function useDocumentTitle(title: string) {
  useEffect(() => {
    document.title = title ? `${title} · Verivote` : 'Verivote · Transparent Voting on Solana';
  }, [title]);
}

/** Light/dark theme. Saved in this browser only, as a convenience. */
export function useTheme() {
  const read = (): 'light' | 'dark' => {
    const set = document.documentElement.dataset.theme;
    if (set === 'dark' || set === 'light') return set;
    return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  };
  const [theme, setTheme] = useState<'light' | 'dark'>(read);
  const toggle = useCallback(() => {
    const next = read() === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem('verivote-theme', next);
    } catch {
      /* storage unavailable: the choice lasts for this visit only */
    }
    setTheme(next);
  }, []);
  return { theme, toggle };
}
