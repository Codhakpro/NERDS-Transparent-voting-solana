/*
 * Building blocks for showing on-chain evidence. Everything rendered here comes
 * from the backend API; nothing is invented.
 */
import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, CircleDashed, ExternalLink as ExternalIcon, XCircle } from 'lucide-react';
import { formatDateTime, shorten, type AuditEntry, type ElectionResults } from '../lib/api';
import { cx } from './ui';

/** Small "address ↗" link to the devnet Explorer. */
export function ExplorerChip({ href, label }: { href: string; label: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 rounded-md bg-paper px-2 py-0.5 font-mono text-xs text-muted ring-1 ring-line transition hover:text-accent hover:ring-accent/40"
      title="Open on Solana Explorer (devnet)"
    >
      {label} <ExternalIcon className="size-3" aria-hidden />
    </a>
  );
}

/** Circular progress ring, used for turnout. `value` is 0–1. */
export function ProgressRing({ value, size = 168, label, sub }: { value: number; size?: number; label: string; sub: string }) {
  const stroke = 14;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const clamped = Math.max(0, Math.min(1, value));
  return (
    <div className="relative grid place-items-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} className="stroke-paper" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - clamped)}
          className="stroke-accent transition-[stroke-dashoffset] duration-1000 ease-out"
        />
      </svg>
      <div className="absolute text-center">
        <p className="font-display text-4xl font-bold">{label}</p>
        <p className="text-xs font-medium text-muted">{sub}</p>
      </div>
    </div>
  );
}

/**
 * A thin bar that fills up until the next automatic refresh, so visitors can
 * see the page is live. It restarts every time fresh data arrives.
 */
export function RefreshBar({ updatedAt, intervalMs }: { updatedAt: Date | null; intervalMs: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!intervalMs) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [intervalMs]);
  if (!updatedAt || !intervalMs) return null;
  const elapsed = now - updatedAt.getTime();
  const pct = Math.min(100, (elapsed / intervalMs) * 100);
  const seconds = Math.max(0, Math.ceil((intervalMs - elapsed) / 1000));
  const ago = Math.max(0, Math.floor(elapsed / 1000));
  return (
    <div className="w-full max-w-xs">
      <div className="flex justify-between text-xs text-muted">
        <span>Verified {ago === 0 ? 'just now' : `${ago}s ago`}</span>
        <span>{seconds > 0 ? `Next check in ${seconds}s` : 'Checking…'}</span>
      </div>
      <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-line" role="presentation">
        <div className="h-full rounded-full bg-accent transition-[width] duration-200 ease-linear" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export type Activity = { id: number; at: Date; candidate: string; delta: number };

/**
 * Compares each new verified tally with the previous one and records which
 * candidate balances went up. This is a log of what this page has observed
 * since it was opened, based on public balances only.
 */
export function useActivity(results: ElectionResults | null) {
  const previous = useRef<Map<string, number> | null>(null);
  const seq = useRef(0);
  const [events, setEvents] = useState<Activity[]>([]);
  const [history, setHistory] = useState<Array<{ at: Date; total: number }>>([]);

  useEffect(() => {
    if (!results) return;
    const current = new Map(results.results.map((r) => [r.candidate, Number(r.votes)]));
    const total = [...current.values()].reduce((a, b) => a + b, 0);
    setHistory((h) => (h.length && h[h.length - 1].total === total ? h : [...h, { at: new Date(), total }].slice(-40)));
    if (previous.current) {
      const fresh: Activity[] = [];
      for (const [candidate, votes] of current) {
        const delta = votes - (previous.current.get(candidate) ?? 0);
        if (delta > 0) fresh.push({ id: ++seq.current, at: new Date(), candidate, delta });
      }
      if (fresh.length) setEvents((e) => [...fresh, ...e].slice(0, 8));
    }
    previous.current = current;
  }, [results]);

  return { events, history };
}

/** Tiny line chart of total votes observed over time. */
export function Sparkline({ points }: { points: Array<{ total: number }> }) {
  if (points.length < 2) return null;
  const w = 240;
  const h = 48;
  const max = Math.max(...points.map((p) => p.total), 1);
  const min = Math.min(...points.map((p) => p.total));
  const span = Math.max(max - min, 1);
  const d = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${((i / (points.length - 1)) * w).toFixed(1)} ${(h - 4 - ((p.total - min) / span) * (h - 8)).toFixed(1)}`)
    .join(' ');
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-12 w-full" role="img" aria-label="Total votes over time while this page was open">
      <path d={d} fill="none" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="stroke-accent" />
    </svg>
  );
}

const eventLabels: Record<AuditEntry['event'], string> = {
  election_created: 'Election created',
  registration_closed: 'Voter list locked',
  voting_closed: 'Voting closed',
};

/** Timeline of the election's on-chain Memo records. */
export function AuditTimeline({ entries }: { entries: AuditEntry[] }) {
  if (!entries.length) {
    return <p className="text-sm text-muted">No on-chain records yet. One is written when the election is created, when the list is locked and when voting closes.</p>;
  }
  return (
    <ol className="space-y-4">
      {entries.map((entry, i) => {
        const Icon = entry.status === 'confirmed' ? CheckCircle2 : entry.status === 'failed' ? XCircle : CircleDashed;
        return (
          <li key={`${entry.event}-${i}`} className="flex gap-3">
            <Icon
              className={cx(
                'mt-0.5 size-5 shrink-0',
                entry.status === 'confirmed' ? 'text-mint' : entry.status === 'failed' ? 'text-danger' : 'animate-spin text-muted [animation-duration:2.5s]'
              )}
              aria-hidden
            />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <p className="font-semibold">{eventLabels[entry.event]}</p>
                {entry.explorerUrl && entry.signature && <ExplorerChip href={entry.explorerUrl} label={shorten(entry.signature)} />}
              </div>
              <p className="text-sm text-muted">
                {formatDateTime(entry.at)} ·{' '}
                {entry.status === 'confirmed' ? 'Memo confirmed on devnet' : entry.status === 'failed' ? 'Memo could not be written' : 'Writing to devnet…'}
              </p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
