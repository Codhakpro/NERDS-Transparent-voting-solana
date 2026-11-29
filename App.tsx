import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';

type Status =
  | 'scheduled'
  | 'registration'
  | 'registration_closed'
  | 'voting'
  | 'closed'
  | 'cancelled';
type TallyVisibility = 'live' | 'hidden_until_close';
type SetupState = 'pending' | 'running' | 'done' | 'failed';
type Deadline = 'registrationClosesAt' | 'votingClosesAt';
type Route = '/admin' | '/vote' | '/results';

type Schedule = {
  registrationOpensAt: string;
  registrationClosesAt: string;
  votingOpensAt: string;
  votingClosesAt: string;
};

type Extension = {
  which: Deadline;
  previousTime: string;
  newTime: string;
  reason: string;
  extendedAt: string;
};

type Election = {
  id: string;
  name: string;
  candidates: string[];
  status: Status;
  schedule: Schedule;
  tallyVisibility: TallyVisibility;
  extensions: Extension[];
  extensionsRemaining: number;
  extensionMsRemaining: number;
  onChainSetup: SetupState;
  cancelReason?: string;
  eligibleVoterCount: number;
  listLockedAt?: string;
  serverTime: string;
};

type ElectionResults = {
  eligibleVoterCount: number;
  totalSupply: string;
  mintExplorerUrl: string;
  results: Array<{ candidate: string; votes: string; explorerUrl: string }> | null;
  resultsHidden: boolean;
};

const API_URL = 'http://localhost:3001/api';

async function apiRequest<T>(
  route: string,
  init?: RequestInit
): Promise<{ response: Response; data: T }> {
  const response = await fetch(`${API_URL}${route}`, init);
  let data = {} as T;
  try {
    data = (await response.json()) as T;
  } catch {
    // A non-JSON reply is reported by the caller through response.ok.
  }
  return { response, data };
}

function messageFrom(data: unknown, fallback: string): string {
  if (typeof data === 'object' && data !== null && 'error' in data && typeof data.error === 'string') {
    return data.error;
  }
  return fallback;
}

// ---- Time helpers. Everything is shown in Nigerian time (WAT, UTC+1, no daylight saving). ----

const MINUTE_MS = 60_000;
const WAT_OFFSET_MS = 60 * MINUTE_MS;
const watFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Lagos',
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

function formatWat(value: string | number): string {
  return `${watFormatter.format(new Date(value))} WAT`;
}

function toWatInput(ms: number): string {
  return new Date(ms + WAT_OFFSET_MS).toISOString().slice(0, 16);
}

function fromWatInput(value: string): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return undefined;
  const ms = Date.parse(`${value}:00+01:00`);
  return Number.isNaN(ms) ? undefined : new Date(ms).toISOString();
}

function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days}d`);
  if (days > 0 || hours > 0) parts.push(`${hours}h`);
  if (days > 0 || hours > 0 || minutes > 0) parts.push(`${minutes}m`);
  parts.push(`${seconds}s`);
  return parts.join(' ');
}

type Windows = { opens: string; closes: string; votingOpens: string; votingCloses: string };

function suggestedWindows(nowMs: number, kind: 'demo' | 'normal'): Windows {
  const opens = Math.floor(nowMs / MINUTE_MS) * MINUTE_MS;
  const offsets =
    kind === 'demo'
      ? [4, 6, 13] // minutes: close registration, open voting, close voting
      : [120, 130, 250];
  return {
    opens: toWatInput(opens),
    closes: toWatInput(opens + offsets[0] * MINUTE_MS),
    votingOpens: toWatInput(opens + offsets[1] * MINUTE_MS),
    votingCloses: toWatInput(opens + offsets[2] * MINUTE_MS),
  };
}

const STATUS_LABEL: Record<Status, string> = {
  scheduled: 'Not open yet',
  registration: 'Registration open',
  registration_closed: 'Registration closed',
  voting: 'Voting open',
  closed: 'Closed',
  cancelled: 'Cancelled',
};

const SETUP_LABEL: Record<SetupState, string> = {
  pending: 'waiting to start',
  running: 'running now',
  done: 'complete',
  failed: 'failed (the organiser must check the server log)',
};

function nextMilestone(election: Election): { label: string; at: string } | null {
  switch (election.status) {
    case 'scheduled':
      return { label: 'Registration opens in', at: election.schedule.registrationOpensAt };
    case 'registration':
      return { label: 'Registration closes in', at: election.schedule.registrationClosesAt };
    case 'registration_closed':
      return { label: 'Voting opens in', at: election.schedule.votingOpensAt };
    case 'voting':
      return { label: 'Voting closes in', at: election.schedule.votingClosesAt };
    default:
      return null;
  }
}

// ---- Hooks ----

function routeFromPath(pathname: string): Route {
  const clean = pathname.replace(/\/+$/, '');
  if (clean === '/admin') return '/admin';
  if (clean === '/results') return '/results';
  return '/vote';
}

function useRoute(): { route: Route; navigate: (to: Route) => void } {
  const [route, setRoute] = useState<Route>(() => routeFromPath(window.location.pathname));
  useEffect(() => {
    const clean = window.location.pathname.replace(/\/+$/, '');
    const expected = routeFromPath(window.location.pathname);
    if (clean !== expected) window.history.replaceState(null, '', expected);
    const onPopState = () => setRoute(routeFromPath(window.location.pathname));
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);
  const navigate = useCallback((to: Route) => {
    window.history.pushState(null, '', to);
    setRoute(to);
    window.scrollTo(0, 0);
  }, []);
  return { route, navigate };
}

function useNow(offsetMs: number): number {
  const [now, setNow] = useState(() => Date.now() + offsetMs);
  useEffect(() => {
    setNow(Date.now() + offsetMs);
    const timer = window.setInterval(() => setNow(Date.now() + offsetMs), 1_000);
    return () => window.clearInterval(timer);
  }, [offsetMs]);
  return now;
}

// ---- Saved voter progress (sessionStorage). Never stores the code, the vote token or the admin token. ----

const PROGRESS_KEY = 'voter-progress-v1';
const PROGRESS_TTL_MS = 15 * MINUTE_MS;

type SavedStep = 'email' | 'code' | 'choose';
type SavedProgress = {
  electionId: string;
  email: string;
  step: SavedStep;
  candidate: string;
  savedAt: number;
};

function loadProgress(electionId: string): SavedProgress | null {
  try {
    const raw = window.sessionStorage.getItem(PROGRESS_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw) as Partial<SavedProgress>;
    if (
      saved.electionId !== electionId ||
      typeof saved.email !== 'string' ||
      typeof saved.savedAt !== 'number' ||
      Date.now() - saved.savedAt > PROGRESS_TTL_MS ||
      (saved.step !== 'email' && saved.step !== 'code' && saved.step !== 'choose')
    ) {
      window.sessionStorage.removeItem(PROGRESS_KEY);
      return null;
    }
    return {
      electionId,
      email: saved.email,
      step: saved.step,
      candidate: typeof saved.candidate === 'string' ? saved.candidate : '',
      savedAt: saved.savedAt,
    };
  } catch {
    return null;
  }
}

function saveProgress(progress: Omit<SavedProgress, 'savedAt'>): void {
  try {
    window.sessionStorage.setItem(PROGRESS_KEY, JSON.stringify({ ...progress, savedAt: Date.now() }));
  } catch {
    // Storage can be blocked; the page then simply does not remember progress.
  }
}

function clearProgress(): void {
  try {
    window.sessionStorage.removeItem(PROGRESS_KEY);
  } catch {
    // Nothing to clear.
  }
}

// ---- Shared pieces ----

const inputClass = 'mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2';
const primaryButton =
  'rounded-lg bg-cyan-500 px-4 py-2 font-semibold text-slate-950 disabled:opacity-50';
const secondaryButton = 'rounded-lg border border-slate-600 px-4 py-2 font-semibold disabled:opacity-50';
const cardClass = 'rounded-2xl border border-slate-800 bg-slate-900 p-6';

function StatusBadge({ status }: { status: Status }) {
  const tone =
    status === 'voting'
      ? 'border-emerald-400/60 bg-emerald-400/10 text-emerald-300'
      : status === 'cancelled'
        ? 'border-rose-400/60 bg-rose-400/10 text-rose-300'
        : status === 'closed'
          ? 'border-slate-500 bg-slate-800 text-slate-300'
          : 'border-cyan-400/50 bg-cyan-400/10 text-cyan-300';
  return (
    <span className={`rounded-full border px-3 py-1 text-sm font-semibold ${tone}`}>
      {STATUS_LABEL[status]}
    </span>
  );
}

function SchedulePanel({ election, now }: { election: Election; now: number }) {
  const milestone = nextMilestone(election);
  const waitingForSetup =
    election.status === 'registration_closed' &&
    now >= Date.parse(election.schedule.votingOpensAt);
  const rows: Array<[string, string]> = [
    ['Registration opens', election.schedule.registrationOpensAt],
    ['Registration closes', election.schedule.registrationClosesAt],
    ['Voting opens', election.schedule.votingOpensAt],
    ['Voting closes', election.schedule.votingClosesAt],
  ];
  return (
    <section className={cardClass}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold">{election.name}</h2>
        <StatusBadge status={election.status} />
      </div>
      {milestone && !waitingForSetup && (
        <p className="mt-4 text-lg">
          {milestone.label}{' '}
          <span className="font-mono font-bold text-cyan-300">
            {formatDuration(Date.parse(milestone.at) - now)}
          </span>
        </p>
      )}
      {waitingForSetup && (
        <p className="mt-4 text-lg text-amber-200">
          Waiting for the on-chain setup to finish. Voting opens as soon as it is ready.
        </p>
      )}
      {election.status === 'cancelled' && (
        <p className="mt-4 text-rose-200">
          This election was cancelled{election.cancelReason ? `: ${election.cancelReason}` : ''}.
        </p>
      )}
      {election.status === 'closed' && <p className="mt-4 text-slate-300">Voting has closed. Results are final.</p>}
      <dl className="mt-4 grid gap-2 text-sm sm:grid-cols-2">
        {rows.map(([label, value]) => (
          <div key={label} className="rounded-lg border border-slate-800 bg-slate-950 px-3 py-2">
            <dt className="text-slate-400">{label}</dt>
            <dd className="font-medium text-slate-100">{formatWat(value)}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-sm text-slate-400">
        Times are in Nigerian time (WAT). The clock runs the election: nobody can end or shorten a window.
        On-chain setup: {SETUP_LABEL[election.onChainSetup]}.
        {election.tallyVisibility === 'hidden_until_close' &&
          ' Counts stay hidden in this app until voting closes.'}
      </p>
      {election.extensions.length > 0 && (
        <div className="mt-4 border-t border-slate-800 pt-4">
          <h3 className="text-sm font-semibold uppercase tracking-wider text-amber-300">
            Public extension log
          </h3>
          <ul className="mt-2 space-y-2 text-sm text-slate-300">
            {election.extensions.map((extension) => (
              <li key={`${extension.which}-${extension.extendedAt}`}>
                {extension.which === 'registrationClosesAt' ? 'Registration' : 'Voting'} deadline moved from{' '}
                {formatWat(extension.previousTime)} to {formatWat(extension.newTime)}. Reason:{' '}
                {extension.reason}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function Shell({
  route,
  navigate,
  demoMode,
  children,
}: {
  route: Route;
  navigate: (to: Route) => void;
  demoMode: boolean;
  children: ReactNode;
}) {
  // Voter pages never link to /admin. The admin page is reached by its address only.
  const links: Array<[Route, string]> =
    route === '/admin'
      ? [
          ['/admin', 'Admin'],
          ['/vote', 'Vote'],
          ['/results', 'Results'],
        ]
      : [
          ['/vote', 'Vote'],
          ['/results', 'Results'],
        ];
  return (
    <main className="min-h-screen bg-slate-950 px-4 py-8 text-slate-100 sm:px-8">
      <div className="mx-auto max-w-4xl">
        <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-sm font-semibold uppercase tracking-[0.2em] text-cyan-400">Solana devnet</p>
            <h1 className="mt-2 text-3xl font-bold sm:text-4xl">Transparent Voting</h1>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {demoMode && (
              <span className="rounded-full border border-amber-400/50 bg-amber-400/10 px-4 py-2 text-sm font-bold text-amber-300">
                DEMO MODE · TEST CODES VISIBLE
              </span>
            )}
            <nav className="flex gap-2" aria-label="Pages">
              {links.map(([to, label]) => (
                <a
                  key={to}
                  href={to}
                  onClick={(event: MouseEvent<HTMLAnchorElement>) => {
                    event.preventDefault();
                    navigate(to);
                  }}
                  aria-current={route === to ? 'page' : undefined}
                  className={`rounded-lg border px-3 py-2 text-sm font-semibold ${
                    route === to
                      ? 'border-cyan-400 bg-cyan-400/10 text-cyan-200'
                      : 'border-slate-700 text-slate-300 hover:border-cyan-400'
                  }`}
                >
                  {label}
                </a>
              ))}
            </nav>
          </div>
        </header>
        <p className="mb-6 text-sm text-slate-400">
          Hackathon prototype on Solana devnet. Use fake data only. Votes are pseudonymous, not anonymous.
        </p>
        {children}
      </div>
    </main>
  );
}

function Notices({ error, notice }: { error: string; notice: string }) {
  return (
    <>
      {error && (
        <div role="alert" className="mb-5 rounded-xl border border-rose-400/50 bg-rose-950/60 p-4 text-rose-200">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="mb-5 rounded-xl border border-cyan-400/40 bg-cyan-950/40 p-4 text-cyan-100">
          {notice}
        </div>
      )}
    </>
  );
}

// ---- Admin page ----

function AdminPage({
  election,
  demoMode,
  now,
  onElectionChange,
}: {
  election: Election | null;
  demoMode: boolean;
  now: number;
  onElectionChange: (next: Election) => void;
}) {
  const [adminToken, setAdminToken] = useState('');
  const [electionName, setElectionName] = useState('Demo Election');
  const [candidateNames, setCandidateNames] = useState('Candidate A, Candidate B');
  const [tallyVisibility, setTallyVisibility] = useState<TallyVisibility>('live');
  const [windows, setWindows] = useState<Windows>(() => suggestedWindows(Date.now(), 'normal'));
  const [voterCsv, setVoterCsv] = useState('email\nvoter1@example.test\nvoter2@example.test\nvoter3@example.test');
  const [extWhich, setExtWhich] = useState<Deadline>('votingClosesAt');
  const [extTime, setExtTime] = useState('');
  const [extReason, setExtReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const demoPresetApplied = useRef(false);

  useEffect(() => {
    if (demoMode && !demoPresetApplied.current) {
      demoPresetApplied.current = true;
      setWindows(suggestedWindows(Date.now(), 'demo'));
    }
  }, [demoMode]);

  async function runAction(action: () => Promise<void>): Promise<void> {
    setError('');
    setNotice('');
    setBusy(true);
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The request could not be completed.');
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>, action: () => Promise<void>): Promise<void> {
    event.preventDefault();
    await runAction(action);
  }

  function adminHeaders(json = true): HeadersInit {
    return {
      authorization: `Bearer ${adminToken}`,
      ...(json ? { 'content-type': 'application/json' } : {}),
    };
  }

  async function createElection(): Promise<void> {
    const names = candidateNames.split(',').map((name) => name.trim()).filter(Boolean);
    const schedule = {
      registrationOpensAt: fromWatInput(windows.opens),
      registrationClosesAt: fromWatInput(windows.closes),
      votingOpensAt: fromWatInput(windows.votingOpens),
      votingClosesAt: fromWatInput(windows.votingCloses),
    };
    if (Object.values(schedule).some((value) => value === undefined)) {
      throw new Error('Fill in all four dates and times.');
    }
    const { response, data } = await apiRequest<Election & { error?: string }>('/elections', {
      method: 'POST',
      headers: adminHeaders(),
      body: JSON.stringify({ name: electionName.trim(), candidates: names, tallyVisibility, schedule }),
    });
    if (!response.ok) throw new Error(messageFrom(data, 'Election creation failed.'));
    onElectionChange(data);
    setNotice('Election scheduled. Upload the voter list while registration is open.');
  }

  async function uploadVoters(): Promise<void> {
    if (!election) throw new Error('Create an election first.');
    const { response, data } = await apiRequest<{ uploaded?: number; error?: string }>(
      `/elections/${election.id}/voters`,
      {
        method: 'POST',
        headers: { ...adminHeaders(false), 'content-type': 'text/csv' },
        body: voterCsv,
      }
    );
    if (!response.ok) throw new Error(messageFrom(data, 'Voter CSV upload failed.'));
    setNotice(`Uploaded ${data.uploaded ?? 0} eligible voters. You can replace the list until registration closes.`);
  }

  async function extendDeadline(): Promise<void> {
    if (!election) throw new Error('Create an election first.');
    const newTime = fromWatInput(extTime);
    if (!newTime) throw new Error('Choose the new date and time.');
    const { response, data } = await apiRequest<Election & { error?: string }>(
      `/elections/${election.id}/extend`,
      {
        method: 'POST',
        headers: adminHeaders(),
        body: JSON.stringify({ which: extWhich, newTime, reason: extReason }),
      }
    );
    if (!response.ok) throw new Error(messageFrom(data, 'Could not extend the deadline.'));
    onElectionChange(data);
    setExtTime('');
    setExtReason('');
    setNotice('Deadline extended. The reason is now public.');
  }

  function updateWindow(key: keyof Windows, value: string): void {
    setWindows((current) => ({ ...current, [key]: value }));
  }

  const windowFields: Array<[keyof Windows, string]> = [
    ['opens', 'Registration opens'],
    ['closes', 'Registration closes'],
    ['votingOpens', 'Voting opens'],
    ['votingCloses', 'Voting closes'],
  ];
  const canExtend =
    election !== null &&
    election.status !== 'cancelled' &&
    election.status !== 'closed' &&
    election.extensionsRemaining > 0 &&
    now < Date.parse(election.schedule[extWhich]);

  return (
    <>
      <Notices error={error} notice={notice} />
      <div className="grid gap-6 lg:grid-cols-2">
        <section className={cardClass}>
          <h2 className="text-xl font-semibold">Admin</h2>
          <p className="mt-2 text-sm text-slate-400">
            The admin token stays in this page&apos;s memory and is never saved in the browser.
          </p>
          <label className="mt-4 block text-sm text-slate-300">
            Admin API token
            <input
              type="password"
              autoComplete="off"
              value={adminToken}
              onChange={(event) => setAdminToken(event.target.value)}
              className={inputClass}
            />
          </label>

          {!election && (
            <form className="mt-5 space-y-4 border-t border-slate-800 pt-5" onSubmit={(event) => submit(event, createElection)}>
              <label className="block text-sm text-slate-300">
                Election name
                <input value={electionName} onChange={(event) => setElectionName(event.target.value)} className={inputClass} />
              </label>
              <label className="block text-sm text-slate-300">
                Candidates (comma-separated)
                <input value={candidateNames} onChange={(event) => setCandidateNames(event.target.value)} className={inputClass} />
              </label>
              <label className="block text-sm text-slate-300">
                Results while voting is open
                <select
                  value={tallyVisibility}
                  onChange={(event) => setTallyVisibility(event.target.value as TallyVisibility)}
                  className={inputClass}
                >
                  <option value="live">Live: counts visible while voting</option>
                  <option value="hidden_until_close">Hidden in this app until voting closes</option>
                </select>
                <span className="mt-1 block text-xs text-slate-500">
                  Chosen now and cannot be changed later. The devnet accounts stay public either way.
                </span>
              </label>
              <fieldset className="space-y-3">
                <legend className="text-sm font-semibold text-slate-200">Schedule (Nigerian time, WAT)</legend>
                {windowFields.map(([key, label]) => (
                  <label key={key} className="block text-sm text-slate-300">
                    {label}
                    <input
                      type="datetime-local"
                      value={windows[key]}
                      onChange={(event) => updateWindow(key, event.target.value)}
                      className={inputClass}
                    />
                  </label>
                ))}
                <div className="flex flex-wrap gap-3">
                  {demoMode && (
                    <button type="button" onClick={() => setWindows(suggestedWindows(Date.now(), 'demo'))} className={secondaryButton}>
                      Use short demo windows
                    </button>
                  )}
                  <button type="button" onClick={() => setWindows(suggestedWindows(Date.now(), 'normal'))} className={secondaryButton}>
                    Use normal windows
                  </button>
                </div>
                <p className="text-xs text-slate-500">
                  Each window must last at least {demoMode ? '1 minute' : '1 hour'}. Once created, nobody can end or
                  shorten a window; deadlines can only be extended, with a public reason.
                </p>
              </fieldset>
              <button disabled={busy} className={primaryButton}>
                Create and schedule election
              </button>
            </form>
          )}

          {election && (
            <div className="mt-5 space-y-3 border-t border-slate-800 pt-5 text-sm">
              <p className="break-all text-slate-400">
                Election ID: <span className="font-mono text-slate-200">{election.id}</span>
              </p>
              <p className="text-slate-300">
                Candidates: {election.candidates.join(', ')}
              </p>
              <p className="text-slate-300">
                {election.status === 'registration_closed' || election.status === 'voting' || election.status === 'closed'
                  ? `${election.eligibleVoterCount} eligible voters (list frozen)`
                  : 'Voter list can be replaced until registration closes.'}
              </p>
            </div>
          )}
        </section>

        {election ? (
          <SchedulePanel election={election} now={now} />
        ) : (
          <section className={cardClass}>
            <h2 className="text-xl font-semibold">How it runs</h2>
            <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm text-slate-300">
              <li>Create the election and its four times.</li>
              <li>Upload the voter list while registration is open.</li>
              <li>When registration closes the lists freeze and the on-chain setup runs by itself.</li>
              <li>Voting opens on time and closes on time. Results are public.</li>
            </ol>
          </section>
        )}
      </div>

      {election && (
        <div className="mt-6 grid gap-6 lg:grid-cols-2">
          <section className={cardClass}>
            <h2 className="text-xl font-semibold">Voter list</h2>
            <label className="mt-3 block text-sm text-slate-300">
              Voter CSV (one email column; use fake emails)
              <textarea
                rows={6}
                value={voterCsv}
                onChange={(event) => setVoterCsv(event.target.value)}
                className={`${inputClass} font-mono text-sm`}
              />
            </label>
            <button
              type="button"
              disabled={busy || election.status !== 'registration'}
              onClick={() => runAction(uploadVoters)}
              className={`mt-4 ${primaryButton}`}
            >
              Upload voters
            </button>
            {election.status !== 'registration' && (
              <p className="mt-2 text-sm text-slate-400">
                {election.status === 'scheduled'
                  ? 'Registration has not opened yet.'
                  : 'Uploads are only possible while registration is open.'}
              </p>
            )}
          </section>

          <section className={cardClass}>
            <h2 className="text-xl font-semibold">Extend a deadline</h2>
            <p className="mt-2 text-sm text-slate-400">
              Deadlines can only move later, before they pass. Extensions left: {election.extensionsRemaining}. Extra
              time left: {Math.floor(election.extensionMsRemaining / 360_000) / 10} hours.
            </p>
            <form className="mt-4 space-y-4" onSubmit={(event) => submit(event, extendDeadline)}>
              <label className="block text-sm text-slate-300">
                Which deadline
                <select value={extWhich} onChange={(event) => setExtWhich(event.target.value as Deadline)} className={inputClass}>
                  <option value="registrationClosesAt">Registration closes</option>
                  <option value="votingClosesAt">Voting closes</option>
                </select>
              </label>
              <label className="block text-sm text-slate-300">
                New date and time (WAT)
                <input type="datetime-local" value={extTime} onChange={(event) => setExtTime(event.target.value)} className={inputClass} />
              </label>
              <label className="block text-sm text-slate-300">
                Public reason (at least 10 characters)
                <input value={extReason} onChange={(event) => setExtReason(event.target.value)} className={inputClass} />
              </label>
              <button disabled={busy || !canExtend || extReason.trim().length < 10 || !extTime} className={secondaryButton}>
                Extend deadline
              </button>
            </form>
          </section>
        </div>
      )}

      {busy && <p className="mt-4 text-center text-sm text-slate-400">Working…</p>}
    </>
  );
}

// ---- Voter page ----

type VoterStep = 'email' | 'code' | 'choose' | 'done';

function VotePage({
  election,
  loaded,
  demoMode,
  now,
  navigate,
}: {
  election: Election | null;
  loaded: boolean;
  demoMode: boolean;
  now: number;
  navigate: (to: Route) => void;
}) {
  const [step, setStep] = useState<VoterStep>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [demoCode, setDemoCode] = useState('');
  const [verificationToken, setVerificationToken] = useState('');
  const [candidate, setCandidate] = useState('');
  const [receipt, setReceipt] = useState<{ recordedAt: string; explorerUrl: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const restoredFor = useRef('');
  const electionId = election?.id;

  useEffect(() => {
    if (!electionId || restoredFor.current === electionId) return;
    restoredFor.current = electionId;
    const saved = loadProgress(electionId);
    if (!saved) return;
    setEmail(saved.email);
    setCandidate(saved.candidate);
    if (saved.step === 'code') {
      setStep('code');
      setNotice('Welcome back. Enter the code you were sent, or go back to request a new one.');
    } else {
      setStep('email');
      setNotice('Welcome back. For your security the verified session is not saved, so request a new code to continue.');
    }
  }, [electionId]);

  useEffect(() => {
    if (!electionId || step === 'done' || !email) return;
    saveProgress({ electionId, email, step: step === 'code' || step === 'choose' ? step : 'email', candidate });
  }, [electionId, step, email, candidate]);

  async function runAction(action: () => Promise<void>): Promise<void> {
    setError('');
    setNotice('');
    setBusy(true);
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The request could not be completed.');
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>, action: () => Promise<void>): Promise<void> {
    event.preventDefault();
    await runAction(action);
  }

  async function requestCode(): Promise<void> {
    if (!election) throw new Error('There is no election yet.');
    const { response, data } = await apiRequest<{
      message?: string;
      demoMode?: boolean;
      demoCode?: string;
      demoMessage?: string;
      error?: string;
    }>(`/elections/${election.id}/verification-codes`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: email.trim() }),
    });
    if (!response.ok) throw new Error(messageFrom(data, 'Could not request a voting code.'));
    if (data.demoMode === true) {
      if (data.demoCode) {
        setDemoCode(data.demoCode);
        setCode(data.demoCode);
        setStep('code');
        setNotice('DEMO MODE: the code is shown below instead of being emailed.');
      } else {
        setDemoCode('');
        setNotice(`DEMO MODE: ${data.demoMessage ?? 'No code was issued for this email.'}`);
      }
      return;
    }
    setStep('code');
    setNotice('If your email is on the voter list, a code is on its way. Check your inbox and your spam folder. It works for 5 minutes.');
  }

  async function verifyVoter(): Promise<void> {
    if (!election) throw new Error('There is no election yet.');
    const { response, data } = await apiRequest<{ verificationToken?: string; error?: string }>(
      `/elections/${election.id}/verify`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), code }),
      }
    );
    if (!response.ok || !data.verificationToken) {
      throw new Error(messageFrom(data, 'Verification failed.'));
    }
    setVerificationToken(data.verificationToken);
    setCode('');
    setDemoCode('');
    setStep('choose');
    setNotice('Verified. Choose a candidate and cast your vote. This cannot be undone.');
  }

  async function castVote(): Promise<void> {
    if (!election || !verificationToken) throw new Error('Verify your email first.');
    const { response, data } = await apiRequest<{ explorerUrl?: string; error?: string }>(
      `/elections/${election.id}/vote`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ verificationToken, candidate }),
      }
    );
    if (!response.ok || !data.explorerUrl) {
      throw new Error(messageFrom(data, 'Your vote was not confirmed.'));
    }
    clearProgress();
    setVerificationToken('');
    setCode('');
    setDemoCode('');
    setReceipt({ recordedAt: new Date().toISOString(), explorerUrl: data.explorerUrl });
    setStep('done');
  }

  function startOver(): void {
    setStep('email');
    setCode('');
    setDemoCode('');
    setVerificationToken('');
    setNotice('');
    setError('');
  }

  if (!loaded) {
    return <p className="text-slate-400">Loading…</p>;
  }
  if (!election) {
    return (
      <section className={cardClass}>
        <h2 className="text-xl font-semibold">No election yet</h2>
        <p className="mt-2 text-slate-300">There is nothing to vote on yet. Please check back later.</p>
      </section>
    );
  }

  const votingOpen = election.status === 'voting';
  const stepNumber = step === 'email' ? 1 : step === 'code' ? 2 : 3;

  return (
    <>
      <SchedulePanel election={election} now={now} />
      <div className="mt-6" />
      <Notices error={error} notice={notice} />

      {step === 'done' && receipt ? (
        <section className="rounded-2xl border-2 border-emerald-400/60 bg-emerald-950/30 p-6" aria-live="polite">
          <h2 className="text-2xl font-bold text-emerald-300">Your vote was recorded</h2>
          <p className="mt-3 text-slate-200">Recorded at {formatWat(receipt.recordedAt)}.</p>
          <p className="mt-3 text-sm text-slate-300">
            Anyone can check that a vote was recorded on Solana, but your name and email are not on the public
            record. The proof page below is technical; the results page explains how to read it.
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            <a className={primaryButton} href={receipt.explorerUrl} target="_blank" rel="noreferrer">
              View raw proof
            </a>
            <a
              href="/results"
              className={secondaryButton}
              onClick={(event: MouseEvent<HTMLAnchorElement>) => {
                event.preventDefault();
                navigate('/results');
              }}
            >
              See the results page
            </a>
          </div>
        </section>
      ) : (
        <section className={cardClass}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-xl font-semibold">Cast your vote</h2>
            <span className="text-sm text-slate-400">Step {stepNumber} of 3</span>
          </div>
          {!votingOpen && (
            <p className="mt-3 rounded-lg border border-slate-700 bg-slate-950 p-3 text-sm text-slate-300">
              Voting is not open right now. You can request a code once the status above says Voting open.
            </p>
          )}

          {step === 'email' && (
            <form className="mt-5 space-y-4" onSubmit={(event) => submit(event, requestCode)}>
              <label className="block text-sm text-slate-300">
                Your email address (the one on the voter list)
                <input
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="voter1@example.test"
                  className={inputClass}
                />
              </label>
              <button disabled={busy || !votingOpen || !email.trim()} className={primaryButton}>
                {demoMode ? 'Get a demo code' : 'Email me a code'}
              </button>
            </form>
          )}

          {step === 'code' && (
            <form className="mt-5 space-y-4" onSubmit={(event) => submit(event, verifyVoter)}>
              {demoMode && demoCode && (
                <div className="rounded-xl border-2 border-amber-400 bg-amber-400/10 p-4">
                  <p className="text-xs font-bold uppercase tracking-wider text-amber-300">
                    Demo-only code · not an email code
                  </p>
                  <p className="mt-2 font-mono text-3xl font-bold tracking-[0.3em] text-amber-100">{demoCode}</p>
                </div>
              )}
              <label className="block text-sm text-slate-300">
                Voting code (6 digits)
                <input
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={code}
                  onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))}
                  className={`${inputClass} font-mono`}
                />
              </label>
              <div className="flex flex-wrap gap-3">
                <button disabled={busy || code.length !== 6} className={primaryButton}>
                  Verify
                </button>
                <button type="button" disabled={busy} onClick={startOver} className={secondaryButton}>
                  Use a different email or get a new code
                </button>
              </div>
            </form>
          )}

          {step === 'choose' && (
            <form className="mt-5 space-y-4" onSubmit={(event) => submit(event, castVote)}>
              <fieldset className="space-y-2">
                <legend className="text-sm text-slate-300">Choose one candidate</legend>
                {election.candidates.map((name) => (
                  <label
                    key={name}
                    className={`flex cursor-pointer items-center gap-3 rounded-xl border p-4 ${
                      candidate === name ? 'border-cyan-400 bg-cyan-400/10' : 'border-slate-700'
                    }`}
                  >
                    <input type="radio" name="candidate" value={name} checked={candidate === name} onChange={() => setCandidate(name)} />
                    <span className="font-medium">{name}</span>
                  </label>
                ))}
              </fieldset>
              <button disabled={busy || !candidate || !votingOpen} className="rounded-lg bg-emerald-400 px-4 py-2 font-semibold text-slate-950 disabled:opacity-50">
                Cast vote
              </button>
            </form>
          )}
        </section>
      )}
      {busy && <p className="mt-4 text-center text-sm text-slate-400">Working… a vote can take a few seconds to confirm.</p>}
    </>
  );
}

// ---- Results page ----

function ProofGuide() {
  return (
    <details className="mt-5 rounded-xl border border-slate-700 bg-slate-950 p-4" open>
      <summary className="cursor-pointer font-semibold text-cyan-300">How to read the proof</summary>
      <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm text-slate-300">
        <li>
          <span className="font-semibold text-slate-100">Supply equals voters.</span> Each eligible voter gets exactly one
          voting token, so the token supply must equal the number of eligible voters. More votes than voters is
          impossible.
        </li>
        <li>
          <span className="font-semibold text-slate-100">Minting is locked.</span> Open the token page on the Explorer and
          look for the mint authority: it should be empty (none), which means nobody can create extra voting tokens.
        </li>
        <li>
          <span className="font-semibold text-slate-100">A vote is one moved token.</span> Open a candidate address and
          look at its token transfers: each vote moved one token from a voter account to that candidate. Voter accounts
          are pseudonymous: they do not show names or emails.
        </li>
      </ol>
    </details>
  );
}

function ResultsPage({
  election,
  loaded,
  now,
}: {
  election: Election | null;
  loaded: boolean;
  now: number;
}) {
  const [results, setResults] = useState<ElectionResults | null>(null);
  const [error, setError] = useState('');
  const electionId = election?.id;
  const status = election?.status;
  const setupDone = election?.onChainSetup === 'done';

  useEffect(() => {
    if (!electionId || !setupDone || (status !== 'registration_closed' && status !== 'voting' && status !== 'closed')) {
      setResults(null);
      return;
    }
    let active = true;
    const load = async () => {
      try {
        const { response, data } = await apiRequest<ElectionResults & { error?: string }>(
          `/elections/${electionId}/results`
        );
        if (!active) return;
        if (!response.ok) throw new Error(messageFrom(data, 'Could not load election results.'));
        setResults(data);
        setError('');
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Could not refresh results.');
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), status === 'closed' ? 30_000 : 5_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [electionId, status, setupDone]);

  if (!loaded) {
    return <p className="text-slate-400">Loading…</p>;
  }
  if (!election) {
    return (
      <section className={cardClass}>
        <h2 className="text-xl font-semibold">No election yet</h2>
        <p className="mt-2 text-slate-300">Results will appear here once an election has been set up.</p>
      </section>
    );
  }

  return (
    <>
      <SchedulePanel election={election} now={now} />
      <div className="mt-6" />
      <Notices error={error} notice="" />
      <section className={cardClass}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-semibold">Public results</h2>
          {results && <span className="text-sm text-slate-400">Refreshes automatically</span>}
        </div>
        {!results ? (
          <p className="mt-3 text-sm text-slate-400">
            {election.status === 'cancelled'
              ? 'This election was cancelled, so there are no results.'
              : 'Results appear after registration closes and the on-chain setup finishes.'}
          </p>
        ) : (
          <>
            <p className="mt-3 text-sm text-slate-300">
              Eligible voters: {results.eligibleVoterCount} · Token supply: {results.totalSupply} · Minting disabled
            </p>
            <a className="mt-2 inline-block text-sm text-cyan-300 underline" href={results.mintExplorerUrl} target="_blank" rel="noreferrer">
              Verify token supply on Solana Explorer
            </a>
            {results.resultsHidden || !results.results ? (
              <p className="mt-5 rounded-xl border border-amber-400/40 bg-amber-400/10 p-4 text-sm text-amber-100">
                The counts are hidden in this app until voting closes. The underlying devnet accounts are public, so
                this protects against casual influence, not against someone reading the blockchain.
              </p>
            ) : (
              <div className="mt-5 grid gap-3 sm:grid-cols-2">
                {results.results.map((result) => (
                  <a
                    key={result.candidate}
                    href={result.explorerUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center justify-between rounded-xl border border-slate-700 p-4 hover:border-cyan-400"
                  >
                    <span>{result.candidate}</span>
                    <span className="text-2xl font-bold text-cyan-300">{result.votes}</span>
                  </a>
                ))}
              </div>
            )}
            <ProofGuide />
          </>
        )}
      </section>
    </>
  );
}

// ---- App ----

function App() {
  const { route, navigate } = useRoute();
  const [demoMode, setDemoMode] = useState(false);
  const [election, setElection] = useState<Election | null>(null);
  const [offsetMs, setOffsetMs] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');
  const now = useNow(offsetMs);

  const applyElection = useCallback((next: Election) => {
    setElection(next);
    setOffsetMs(Date.parse(next.serverTime) - Date.now());
  }, []);

  const loadElection = useCallback(async () => {
    try {
      const current = await apiRequest<Election & { error?: string }>('/elections/current');
      if (current.response.status === 404) {
        setElection(null);
      } else if (current.response.ok && typeof current.data.id === 'string') {
        applyElection(current.data);
      } else {
        throw new Error(messageFrom(current.data, 'Could not load the current election.'));
      }
      setLoadError('');
    } catch {
      setLoadError('Cannot reach the voting API. Start it with npm run backend.');
    } finally {
      setLoaded(true);
    }
  }, [applyElection]);

  useEffect(() => {
    apiRequest<{ demoMode?: boolean }>('/health')
      .then(({ response, data }) => {
        if (response.ok) setDemoMode(data.demoMode === true);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    void loadElection();
    const timer = window.setInterval(() => void loadElection(), 10_000);
    return () => window.clearInterval(timer);
  }, [loadElection]);

  // Refresh right after the next milestone so the page follows the clock without waiting for the poll.
  useEffect(() => {
    if (!election) return;
    const milestone = nextMilestone(election);
    if (!milestone) return;
    const wait = Date.parse(milestone.at) - (Date.now() + offsetMs) + 1_000;
    if (wait <= 0) return;
    const timer = window.setTimeout(() => void loadElection(), Math.min(wait, 2_000_000_000));
    return () => window.clearTimeout(timer);
  }, [election, offsetMs, loadElection]);

  return (
    <Shell route={route} navigate={navigate} demoMode={demoMode}>
      <Notices error={loadError} notice="" />
      {route === '/admin' && (
        <AdminPage election={election} demoMode={demoMode} now={now} onElectionChange={applyElection} />
      )}
      {route === '/vote' && (
        <VotePage election={election} loaded={loaded} demoMode={demoMode} now={now} navigate={navigate} />
      )}
      {route === '/results' && <ResultsPage election={election} loaded={loaded} now={now} />}
    </Shell>
  );
}

export default App;
