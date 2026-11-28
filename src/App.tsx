import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';

type Election = {
  id: string;
  name: string;
  candidates: string[];
  status: 'registration' | 'registration_closed' | 'voting' | 'closed' | 'cancelled';
  eligibleVoterCount: number;
  registrationOpensAt: string;
  registrationClosesAt: string;
  votingOpensAt: string;
  votingClosesAt: string;
  tallyVisibility: 'live' | 'after_close';
  setupStatus: 'pending' | 'running' | 'complete';
  extensionCount: number;
  extensions: Array<{ from: string; to: string; reason: string; extendedAt: string }>;
  cancellationReason?: string;
};

type ElectionResults = {
  eligibleVoterCount: number;
  totalSupply: string;
  mintExplorerUrl: string;
  results: Array<{ candidate: string; votes: string; explorerUrl: string }>;
};

type PublicLog = {
  events: Array<{
    eventId: string;
    type: string;
    queuedAt: string;
    signature: string;
    explorerUrl: string;
    memo: Record<string, unknown>;
  }>;
  pendingEventCount: number;
};

type VoterStep = 'email' | 'code' | 'candidate';
type AppRoute = '/admin' | '/vote' | '/results';

type SavedVoterProgress = {
  email: string;
  currentStep: VoterStep;
  selectedCandidate: string;
  savedAt: number;
};

const API_URL = 'http://localhost:3001/api';
const voterProgressKey = 'transparent-voting-voter-progress';
const voterProgressLifetimeMs = 15 * 60 * 1000;

function isVoterStep(value: unknown): value is VoterStep {
  return value === 'email' || value === 'code' || value === 'candidate';
}

function currentRoute(): AppRoute {
  const path = window.location.pathname;
  if (path === '/') {
    window.history.replaceState(null, '', '/vote');
    return '/vote';
  }
  if (path === '/admin' || path === '/vote' || path === '/results') return path;
  window.history.replaceState(null, '', '/vote');
  return '/vote';
}

async function apiRequest<T>(
  route: string,
  init?: RequestInit
): Promise<{ response: Response; data: T }> {
  const response = await fetch(`${API_URL}${route}`, init);
  const data = (await response.json()) as T;
  return { response, data };
}

function messageFrom(data: unknown, fallback: string): string {
  if (typeof data === 'object' && data !== null && 'error' in data && typeof data.error === 'string') {
    return data.error;
  }
  return fallback;
}

function lagosDateInput(timestamp: number): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Lagos',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(timestamp);
  const part = (type: string) => parts.find((value) => value.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}T${part('hour')}:${part('minute')}`;
}

function lagosInputToUtc(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) {
    throw new Error('Enter all schedule times in Africa/Lagos local time.');
  }
  const date = new Date(`${value}:00+01:00`);
  if (!Number.isFinite(date.getTime())) throw new Error('Schedule time is invalid.');
  return date.toISOString();
}

function formatLagosTime(value: string): string {
  return new Intl.DateTimeFormat('en-NG', {
    timeZone: 'Africa/Lagos',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value));
}

function formatCountdown(milliseconds: number): string {
  const totalSeconds = Math.max(0, Math.ceil(milliseconds / 1_000));
  const hours = Math.floor(totalSeconds / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  return hours > 0
    ? `${hours}h ${minutes}m ${seconds}s`
    : minutes > 0
      ? `${minutes}m ${seconds}s`
      : `${seconds}s`;
}

function defaultScheduleInputs(): {
  registrationOpensAt: string;
  registrationClosesAt: string;
  votingOpensAt: string;
  votingClosesAt: string;
} {
  const registrationOpen = Date.now() + 5 * 60_000;
  const registrationClose = registrationOpen + 60 * 60_000;
  const votingOpen = registrationClose + 5 * 60_000;
  return {
    registrationOpensAt: lagosDateInput(registrationOpen),
    registrationClosesAt: lagosDateInput(registrationClose),
    votingOpensAt: lagosDateInput(votingOpen),
    votingClosesAt: lagosDateInput(votingOpen + 60 * 60_000),
  };
}

function App() {
  const [route, setRoute] = useState<AppRoute>(currentRoute);
  const [demoMode, setDemoMode] = useState(false);
  const [election, setElection] = useState<Election | null>(null);
  const [electionName, setElectionName] = useState('Demo Election');
  const [candidateNames, setCandidateNames] = useState('Candidate A, Candidate B');
  const [scheduleInputs, setScheduleInputs] = useState(defaultScheduleInputs);
  const [tallyVisibility, setTallyVisibility] = useState<'live' | 'after_close'>('live');
  const [extensionCloseInput, setExtensionCloseInput] = useState('');
  const [extensionReason, setExtensionReason] = useState('');
  const [clockNow, setClockNow] = useState(Date.now());
  const [voterCsv, setVoterCsv] = useState('email\nvoter1@example.test\nvoter2@example.test\nvoter3@example.test');
  const [adminToken, setAdminToken] = useState('');
  const [voterEmail, setVoterEmail] = useState('');
  const [oneTimeCode, setOneTimeCode] = useState('');
  const [verificationToken, setVerificationToken] = useState('');
  const [selectedCandidate, setSelectedCandidate] = useState('');
  const [voterStep, setVoterStep] = useState<VoterStep>('email');
  const [progressRestored, setProgressRestored] = useState(false);
  const skipNextProgressWrite = useRef(false);
  const hasSavedVoterProgress = useRef(false);
  const savedProgressAt = useRef<number | null>(null);
  const [results, setResults] = useState<ElectionResults | null>(null);
  const [publicLog, setPublicLog] = useState<PublicLog | null>(null);
  const [voteReceipt, setVoteReceipt] = useState<{ confirmedAt: string; explorerUrl: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const handlePopState = () => setRoute(currentRoute());
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setClockNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  function navigate(nextRoute: AppRoute): void {
    window.history.pushState(null, '', nextRoute);
    setRoute(nextRoute);
    setError('');
    setNotice('');
  }

  useEffect(() => {
    try {
      const saved = window.sessionStorage.getItem(voterProgressKey);
      if (saved) {
        const progress = JSON.parse(saved) as Partial<SavedVoterProgress>;
        const savedAt = progress.savedAt;
        const age = typeof savedAt === 'number' ? Date.now() - savedAt : -1;
        if (
          typeof savedAt === 'number' &&
          typeof progress.email === 'string' &&
          isVoterStep(progress.currentStep) &&
          typeof progress.selectedCandidate === 'string' &&
          age >= 0 &&
          age < voterProgressLifetimeMs
        ) {
          hasSavedVoterProgress.current = true;
          savedProgressAt.current = savedAt;
          setVoterEmail(progress.email);
          setVoterStep(progress.currentStep);
          setSelectedCandidate(progress.selectedCandidate);
          skipNextProgressWrite.current = true;
          setNotice(
            progress.currentStep === 'candidate'
              ? 'Saved voter progress restored. Request and verify a new code to continue.'
              : 'Saved voter progress restored. Request a new code if needed.'
          );
        } else {
          window.sessionStorage.removeItem(voterProgressKey);
        }
      }
    } catch (cause) {
      setError(
        cause instanceof Error
          ? `Could not restore saved voter progress: ${cause.message}`
          : 'Could not restore saved voter progress.'
      );
    } finally {
      setProgressRestored(true);
    }
  }, []);

  useEffect(() => {
    if (!progressRestored) return;
    if (skipNextProgressWrite.current) {
      skipNextProgressWrite.current = false;
      return;
    }
    if (!voterEmail && voterStep === 'email') {
      try {
        window.sessionStorage.removeItem(voterProgressKey);
        savedProgressAt.current = null;
      } catch (cause) {
        setError(
          cause instanceof Error
            ? `Could not clear saved voter progress: ${cause.message}`
            : 'Could not clear saved voter progress.'
        );
      }
      return;
    }

    const savedAt = Date.now();
    const progress: SavedVoterProgress = {
      email: voterEmail,
      currentStep: voterStep,
      selectedCandidate,
      savedAt,
    };
    try {
      window.sessionStorage.setItem(voterProgressKey, JSON.stringify(progress));
      savedProgressAt.current = savedAt;
    } catch (cause) {
      setError(
        cause instanceof Error
          ? `Could not save voter progress: ${cause.message}`
          : 'Could not save voter progress.'
      );
    }
  }, [progressRestored, selectedCandidate, voterEmail, voterStep]);

  useEffect(() => {
    if (!progressRestored || (!voterEmail && voterStep === 'email')) return;
    const expiresAt = (savedProgressAt.current ?? Date.now()) + voterProgressLifetimeMs;
    const timer = window.setTimeout(() => {
      try {
        window.sessionStorage.removeItem(voterProgressKey);
        savedProgressAt.current = null;
      } catch (cause) {
        setError(
          cause instanceof Error
            ? `Could not clear expired voter progress: ${cause.message}`
            : 'Could not clear expired voter progress.'
        );
      }
      setVoterEmail('');
      setOneTimeCode('');
      setVerificationToken('');
      setSelectedCandidate('');
      setVoterStep('email');
      setNotice('Saved voter progress expired. Enter your email to start again.');
    }, Math.max(0, expiresAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [progressRestored, selectedCandidate, voterEmail, voterStep]);

  const refreshResults = useCallback(async (id: string) => {
    const { response, data } = await apiRequest<ElectionResults & { error?: string }>(
      `/elections/${id}/results`
    );
    if (!response.ok) {
      throw new Error(messageFrom(data, 'Could not load election results.'));
    }
    setResults(data);
  }, []);

  const refreshElection = useCallback(async (id: string) => {
    const { response, data } = await apiRequest<Election & { error?: string }>(`/elections/${id}`);
    if (!response.ok) throw new Error(messageFrom(data, 'Could not refresh the election schedule.'));
    setElection(data);
  }, []);

  const refreshPublicLog = useCallback(async (id: string) => {
    const { response, data } = await apiRequest<PublicLog & { error?: string }>(`/elections/${id}/log`);
    if (!response.ok) throw new Error(messageFrom(data, 'Could not load the public log.'));
    setPublicLog(data);
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([
      apiRequest<{ demoMode?: boolean }>('/health'),
      apiRequest<Election & { error?: string }>('/elections/current'),
    ])
      .then(([health, current]) => {
        if (!health.response.ok) throw new Error('Backend health check failed.');
        if (active) setDemoMode(health.data.demoMode === true);
        if (current.response.status === 404) return;
        if (!current.response.ok || typeof current.data.id !== 'string') {
          throw new Error(messageFrom(current.data, 'Could not restore the current election.'));
        }
        if (active) {
          setElection(current.data);
          setElectionName(current.data.name);
          setCandidateNames(current.data.candidates.join(', '));
          if (!hasSavedVoterProgress.current) {
            setSelectedCandidate(current.data.candidates[0] || '');
            setNotice('Restored the current election. Re-enter the admin token to perform admin actions.');
          }
        }
      })
      .catch(() => {
        if (active) setError('Cannot reach the local voting API. Start it with npm run backend.');
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!election) return;
    let active = true;
    const update = () => {
      refreshElection(election.id).catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : 'Could not refresh the election.');
      });
    };
    const timer = window.setInterval(update, 15_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [election?.id, refreshElection]);

  useEffect(() => {
    if (
      !election ||
      (election.status !== 'voting' && election.status !== 'closed') ||
      election.setupStatus !== 'complete' ||
      (election.tallyVisibility === 'after_close' && election.status !== 'closed')
    ) return;
    let active = true;
    const update = () => {
      refreshResults(election.id).catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : 'Could not refresh results.');
      });
    };
    update();
    const timer = window.setInterval(update, 5_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [election, refreshResults]);

  useEffect(() => {
    if (route !== '/results' || !election) return;
    let active = true;
    const update = () => {
      refreshPublicLog(election.id).catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : 'Could not refresh the public log.');
      });
    };
    update();
    const timer = window.setInterval(update, 10_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [election?.id, refreshPublicLog, route]);

  async function submit(
    event: FormEvent<HTMLFormElement>,
    action: () => Promise<void>
  ): Promise<void> {
    event.preventDefault();
    await runAction(action);
  }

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

  function getAdminHeaders(json = true): HeadersInit {
    return {
      authorization: `Bearer ${adminToken}`,
      ...(json ? { 'content-type': 'application/json' } : {}),
    };
  }

  async function createElection(): Promise<void> {
    const names = candidateNames.split(',').map((name) => name.trim()).filter(Boolean);
    const { response, data } = await apiRequest<Election & { error?: string }>('/elections', {
      method: 'POST',
      headers: getAdminHeaders(),
      body: JSON.stringify({
        name: electionName.trim(),
        candidates: names,
        registrationOpensAt: lagosInputToUtc(scheduleInputs.registrationOpensAt),
        registrationClosesAt: lagosInputToUtc(scheduleInputs.registrationClosesAt),
        votingOpensAt: lagosInputToUtc(scheduleInputs.votingOpensAt),
        votingClosesAt: lagosInputToUtc(scheduleInputs.votingClosesAt),
        tallyVisibility,
      }),
    });
    if (!response.ok) throw new Error(messageFrom(data, 'Election creation failed.'));
    setElection(data);
    setNotice('Election created. Upload the voter CSV during registration; the voter list will freeze automatically at the scheduled close.');
  }

  async function uploadVoters(): Promise<void> {
    if (!election) throw new Error('Create an election first.');
    const { response, data } = await apiRequest<{ uploaded?: number; error?: string }>(
      `/elections/${election.id}/voters`,
      {
        method: 'POST',
        headers: getAdminHeaders(false),
        body: voterCsv,
      }
    );
    if (!response.ok) throw new Error(messageFrom(data, 'Voter CSV upload failed.'));
    await refreshElection(election.id);
    setNotice(`Uploaded ${data.uploaded ?? 0} eligible voters.`);
  }

  async function extendVoting(): Promise<void> {
    if (!election) throw new Error('Create an election first.');
    const { response, data } = await apiRequest<Election & { error?: string }>(
      `/elections/${election.id}/extensions`,
      {
        method: 'POST',
        headers: getAdminHeaders(),
        body: JSON.stringify({
          votingClosesAt: lagosInputToUtc(extensionCloseInput),
          reason: extensionReason,
        }),
      }
    );
    if (!response.ok) throw new Error(messageFrom(data, 'Could not extend voting.'));
    setElection(data);
    setExtensionReason('');
    setExtensionCloseInput('');
    setNotice('Voting deadline extended and the reason recorded.');
  }

  async function requestCode(): Promise<void> {
    if (!election) throw new Error('Wait for a scheduled election to open.');
    setOneTimeCode('');
    setVerificationToken('');
    setVoterStep('email');
    const { response, data } = await apiRequest<{
      message?: string;
      demoMode?: boolean;
      demoCode?: string;
      error?: string;
    }>(`/elections/${election.id}/verification-codes`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: voterEmail }),
    });
    if (!response.ok) throw new Error(messageFrom(data, 'Could not request a verification code.'));
    setOneTimeCode(data.demoMode === true ? data.demoCode || '' : '');
    setVoterStep('code');
    setNotice(
      data.demoMode === true
        ? 'DEMO MODE: enter the displayed code to continue. This is not real email verification.'
        : 'If eligible, a code was issued. Check the backend console in non-demo mode.'
    );
  }

  async function verifyVoter(): Promise<void> {
    if (!election) throw new Error('Wait for a scheduled election to open.');
    const { response, data } = await apiRequest<{
      verificationToken?: string;
      error?: string;
    }>(`/elections/${election.id}/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: voterEmail, code: oneTimeCode }),
    });
    if (!response.ok || !data.verificationToken) {
      throw new Error(messageFrom(data, 'Verification failed.'));
    }
    setVerificationToken(data.verificationToken);
    setOneTimeCode('');
    setVoterStep('candidate');
    setNotice('Verified. Choose a candidate and cast your vote.');
  }

  async function castVote(): Promise<void> {
    if (!election || !verificationToken) throw new Error('Verify your voter email first.');
    const { response, data } = await apiRequest<{
      explorerUrl?: string;
      error?: string;
    }>(`/elections/${election.id}/vote`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ verificationToken, candidate: selectedCandidate }),
    });
    if (!response.ok || !data.explorerUrl) {
      throw new Error(messageFrom(data, 'Vote was not confirmed.'));
    }
    setVerificationToken('');
    setVoterEmail('');
    setOneTimeCode('');
    setSelectedCandidate('');
    setVoterStep('email');
    setVoteReceipt({ confirmedAt: new Date().toISOString(), explorerUrl: data.explorerUrl });
    setNotice('Vote confirmed on devnet.');
    if (election.tallyVisibility === 'live') await refreshResults(election.id);
  }

  const nextMilestone = election
    ? [
        { label: 'Registration opens', time: election.registrationOpensAt },
        { label: 'Registration closes', time: election.registrationClosesAt },
        { label: 'Voting opens', time: election.votingOpensAt },
        { label: 'Voting closes', time: election.votingClosesAt },
      ].find(({ time }) => Date.parse(time) > clockNow)
    : undefined;
  const canRequestCode =
    election?.status === 'voting' &&
    election.setupStatus === 'complete' &&
    clockNow >= Date.parse(election.votingOpensAt) &&
    clockNow < Date.parse(election.votingClosesAt);

  return (
    <main className="min-h-screen bg-slate-950 px-4 py-8 text-slate-100 sm:px-8">
      <div className="mx-auto max-w-5xl">
        <header className="mb-8 flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-sm font-semibold uppercase tracking-[0.2em] text-cyan-400">
              Solana devnet
            </p>
            <h1 className="mt-2 text-3xl font-bold sm:text-4xl">Transparent Voting</h1>
          </div>
          {demoMode && (
            <span className="rounded-full border border-amber-400/50 bg-amber-400/10 px-4 py-2 text-sm font-bold text-amber-300">
              DEMO MODE · TEST CODES VISIBLE
            </span>
          )}
        </header>

        <nav aria-label="Main navigation" className="mb-6 flex gap-4 border-b border-slate-800 pb-4">
          <a
            href="/vote"
            onClick={(event) => {
              event.preventDefault();
              navigate('/vote');
            }}
            className={route === '/vote' ? 'font-semibold text-cyan-300' : 'text-slate-300 hover:text-cyan-300'}
          >
            Vote
          </a>
          <a
            href="/results"
            onClick={(event) => {
              event.preventDefault();
              navigate('/results');
            }}
            className={route === '/results' ? 'font-semibold text-cyan-300' : 'text-slate-300 hover:text-cyan-300'}
          >
            Public results
          </a>
        </nav>

        <p className="mb-6 max-w-3xl text-slate-300">
          Hackathon prototype only. Use fake voter data. Votes are pseudonymous, not anonymous.
          Demo codes bypass email delivery and are shown only to help test this local demo.
        </p>

        {election && (
          <section aria-label="Election schedule" className="mb-6 rounded-2xl border border-slate-800 bg-slate-900 p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold">{election.name} schedule</h2>
                <p className="mt-1 text-sm text-slate-400">
                  Status: <span className="capitalize text-cyan-300">{election.status.replace('_', ' ')}</span>
                  {election.setupStatus !== 'complete' && election.status !== 'cancelled' &&
                    ` · On-chain setup ${election.setupStatus}`}
                </p>
                {nextMilestone && (
                  <p className="mt-1 text-sm text-slate-300">
                    {nextMilestone.label} in {formatCountdown(Date.parse(nextMilestone.time) - clockNow)}
                  </p>
                )}
              </div>
              <p className="text-xs text-slate-500">All times Africa/Lagos (WAT)</p>
            </div>
            <ol className="mt-4 grid gap-2 sm:grid-cols-2">
              {[
                ['Registration opens', election.registrationOpensAt],
                ['Registration closes · voter list freezes', election.registrationClosesAt],
                ['Voting opens', election.votingOpensAt],
                ['Voting closes', election.votingClosesAt],
              ].map(([label, time]) => (
                <li key={label} className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-sm">
                  <span className="block text-slate-400">{label}</span>
                  <time className="mt-1 block font-medium text-slate-100">{formatLagosTime(time)}</time>
                </li>
              ))}
            </ol>
            <p className="mt-3 text-sm text-slate-400">
              Results: {election.tallyVisibility === 'live' ? 'live during voting' : 'hidden until voting closes'}.
              {election.status === 'cancelled' && ` Cancelled: ${election.cancellationReason}.`}
            </p>
          </section>
        )}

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

        {voteReceipt && (
          <section role="status" className="mb-6 rounded-xl border border-emerald-400/50 bg-emerald-950/40 p-5 text-emerald-100">
            <h2 className="text-lg font-semibold">Your vote was recorded on Solana devnet.</h2>
            <p className="mt-2 text-sm">
              Confirmation time: {new Date(voteReceipt.confirmedAt).toLocaleString()}
            </p>
            <a className="mt-2 inline-block text-sm font-semibold text-cyan-300 underline" href={voteReceipt.explorerUrl} target="_blank" rel="noreferrer">
              View raw proof
            </a>
          </section>
        )}

        <div className="grid gap-6 lg:grid-cols-2">
          {route === '/admin' && (
          <section className="rounded-2xl border border-slate-800 bg-slate-900 p-6">
            <h2 className="text-xl font-semibold">Admin setup</h2>
            <p className="mt-2 text-sm text-slate-400">
              The admin token stays in this page&apos;s memory and is never saved in the browser.
            </p>
            <form className="mt-5 space-y-4" onSubmit={(event) => submit(event, createElection)}>
              <label className="block text-sm text-slate-300">
                Admin API token
                <input
                  type="password"
                  autoComplete="off"
                  value={adminToken}
                  onChange={(event) => setAdminToken(event.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"
                />
              </label>
              <label className="block text-sm text-slate-300">
                Election name
                <input
                  value={electionName}
                  onChange={(event) => setElectionName(event.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"
                />
              </label>
              <label className="block text-sm text-slate-300">
                Candidates (comma-separated)
                <input
                  value={candidateNames}
                  onChange={(event) => setCandidateNames(event.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"
                />
              </label>
              <fieldset className="space-y-3">
                <legend className="text-sm font-semibold text-slate-200">Schedule · Africa/Lagos (WAT)</legend>
                <div className="grid gap-3 sm:grid-cols-2">
                  {([
                    ['registrationOpensAt', 'Registration opens'],
                    ['registrationClosesAt', 'Registration closes'],
                    ['votingOpensAt', 'Voting opens'],
                    ['votingClosesAt', 'Voting closes'],
                  ] as const).map(([field, label]) => (
                    <label key={field} className="block text-sm text-slate-300">
                      {label}
                      <input
                        type="datetime-local"
                        value={scheduleInputs[field]}
                        onChange={(event) => setScheduleInputs((current) => ({
                          ...current,
                          [field]: event.target.value,
                        }))}
                        className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"
                      />
                    </label>
                  ))}
                </div>
                <p className="text-xs text-slate-500">
                  Windows must be strictly ordered and at least {demoMode ? '1 minute' : '1 hour'} long in this mode.
                </p>
              </fieldset>
              <label className="block text-sm text-slate-300">
                Results visibility
                <select
                  value={tallyVisibility}
                  onChange={(event) => setTallyVisibility(event.target.value as 'live' | 'after_close')}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"
                >
                  <option value="live">Live during voting</option>
                  <option value="after_close">Hidden until voting closes</option>
                </select>
              </label>
              <button disabled={busy || Boolean(election)} className="rounded-lg bg-cyan-500 px-4 py-2 font-semibold text-slate-950 disabled:opacity-50">
                Create election
              </button>
            </form>

            {election && (
              <div className="mt-6 space-y-4 border-t border-slate-800 pt-5">
                <p className="break-all text-sm text-slate-400">
                  Election ID: <span className="font-mono text-slate-200">{election.id}</span>
                </p>
                <p className="text-sm">
                  Status: <span className="font-semibold capitalize text-cyan-300">{election.status}</span>
                  {election.setupStatus === 'complete' && ` · ${election.eligibleVoterCount} eligible voters`}
                </p>
                {election.status === 'registration' && clockNow >= Date.parse(election.registrationOpensAt) &&
                  clockNow < Date.parse(election.registrationClosesAt) && (
                  <>
                    <label className="block text-sm text-slate-300">
                      Voter CSV (one email column; use fake emails)
                      <textarea
                        rows={5}
                        value={voterCsv}
                        onChange={(event) => setVoterCsv(event.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm"
                      />
                    </label>
                    <div className="flex flex-wrap gap-3">
                      <button type="button" disabled={busy} onClick={() => runAction(uploadVoters)} className="rounded-lg border border-slate-600 px-4 py-2 font-semibold disabled:opacity-50">
                        Upload voters
                      </button>
                    </div>
                  </>
                )}
                {election.status === 'registration' && clockNow < Date.parse(election.registrationOpensAt) && (
                  <p className="text-sm text-slate-400">Registration opens at {formatLagosTime(election.registrationOpensAt)}.</p>
                )}
                {election.status === 'voting' && election.extensionCount < 3 &&
                  clockNow < Date.parse(election.votingClosesAt) && (
                    <form className="space-y-3 border-t border-slate-800 pt-4" onSubmit={(event) => submit(event, extendVoting)}>
                      <h3 className="font-semibold">Extend voting deadline ({election.extensionCount}/3 used)</h3>
                      <label className="block text-sm text-slate-300">
                        New deadline · Africa/Lagos
                        <input
                          type="datetime-local"
                          value={extensionCloseInput || lagosDateInput(Date.parse(election.votingClosesAt) + 60 * 60_000)}
                          onChange={(event) => setExtensionCloseInput(event.target.value)}
                          className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"
                        />
                      </label>
                      <label className="block text-sm text-slate-300">
                        Reason
                        <textarea
                          rows={2}
                          maxLength={160}
                          value={extensionReason}
                          onChange={(event) => setExtensionReason(event.target.value)}
                          className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"
                        />
                      </label>
                      <button disabled={busy || !extensionReason.trim()} className="rounded-lg border border-cyan-400/60 px-4 py-2 font-semibold text-cyan-200 disabled:opacity-50">
                        Save extension
                      </button>
                      <p className="text-xs text-slate-500">Submit before the current deadline. Maximum three extensions and 72 added hours total; keep the reason short and do not include email addresses.</p>
                    </form>
                )}
                {election.extensions.map((extension, index) => (
                  <p key={`${extension.extendedAt}-${index}`} className="rounded-lg border border-slate-800 p-3 text-sm text-slate-300">
                    Extension {index + 1}: {formatLagosTime(extension.from)} → {formatLagosTime(extension.to)} — {extension.reason}
                  </p>
                ))}
              </div>
            )}
          </section>
          )}

          {route === '/vote' && (
          <section className="rounded-2xl border border-slate-800 bg-slate-900 p-6">
            <h2 className="text-xl font-semibold">Voter</h2>
            <p className="mt-2 text-sm text-slate-400">
              Demo voter identities only. Voting is available only during the scheduled voting window after on-chain setup.
            </p>
            <form className="mt-5 space-y-4" onSubmit={(event) => submit(event, requestCode)}>
              <label className="block text-sm text-slate-300">
                Eligible voter email
                <input
                  type="email"
                  value={voterEmail}
                  onChange={(event) => {
                    setVoterEmail(event.target.value);
                    setOneTimeCode('');
                    setVerificationToken('');
                    setVoterStep('email');
                  }}
                  placeholder="voter1@example.test"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"
                />
              </label>
              <button disabled={busy || !canRequestCode} className="rounded-lg bg-cyan-500 px-4 py-2 font-semibold text-slate-950 disabled:opacity-50">
                Request one-time code
              </button>
            </form>

            {demoMode && oneTimeCode && (
              <div className="my-5 rounded-xl border-2 border-amber-400 bg-amber-400/10 p-4">
                <p className="text-xs font-bold uppercase tracking-wider text-amber-300">
                  Demo-only code · not an email OTP
                </p>
                <p className="mt-2 font-mono text-3xl font-bold tracking-[0.3em] text-amber-100">
                  {oneTimeCode}
                </p>
              </div>
            )}

            <form className="mt-5 space-y-4" onSubmit={(event) => submit(event, verifyVoter)}>
              <label className="block text-sm text-slate-300">
                One-time code
                <input
                  inputMode="numeric"
                  maxLength={6}
                  value={oneTimeCode}
                  onChange={(event) => setOneTimeCode(event.target.value.replace(/\D/g, ''))}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono"
                />
              </label>
              <button disabled={busy || !oneTimeCode} className="rounded-lg border border-slate-600 px-4 py-2 font-semibold disabled:opacity-50">
                Verify voter
              </button>
            </form>

            {voterStep === 'candidate' && (
              <form className="mt-5 space-y-4 border-t border-slate-800 pt-5" onSubmit={(event) => submit(event, castVote)}>
                <label className="block text-sm text-slate-300">
                  Choose candidate
                  <select
                    value={selectedCandidate}
                    onChange={(event) => setSelectedCandidate(event.target.value)}
                    required
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"
                  >
                    <option value="">Select a candidate</option>
                    {election?.candidates.map((candidate) => (
                      <option key={candidate} value={candidate}>{candidate}</option>
                    ))}
                  </select>
                </label>
                <button disabled={busy || !verificationToken || !selectedCandidate} className="rounded-lg bg-emerald-400 px-4 py-2 font-semibold text-slate-950 disabled:opacity-50">
                  Cast vote
                </button>
              </form>
            )}

          </section>
          )}
        </div>

        {route === '/results' && (
        <section className="mt-6 rounded-2xl border border-slate-800 bg-slate-900 p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-xl font-semibold">Public results</h2>
            {results && <span className="text-sm text-slate-400">Refreshes every 5 seconds</span>}
          </div>
          <aside className="mt-4 rounded-lg border border-slate-700 bg-slate-950/70 p-4 text-sm text-slate-300">
            <h3 className="font-semibold text-slate-100">How to read the proof</h3>
            <p className="mt-2">The token supply should equal the published eligible voter count.</p>
            <p className="mt-1">Minting is locked, so no additional voting tokens can be created.</p>
            <p className="mt-1">On-chain transfers to candidate accounts show votes being recorded.</p>
          </aside>
          {!results ? (
            <p className="mt-3 text-sm text-slate-400">
              {!election
                ? 'No election is available yet.'
                : election.tallyVisibility === 'after_close' && election.status !== 'closed'
                  ? 'Results are hidden until voting closes.'
                  : election.status === 'cancelled'
                    ? `This election was cancelled: ${election.cancellationReason}.`
                    : election.status !== 'voting' && election.status !== 'closed'
                      ? 'Results appear when the scheduled voting period opens.'
                      : 'Election setup is being completed; results will appear when ready.'}
            </p>
          ) : (
            <>
              <p className="mt-3 text-sm text-slate-300">
                Eligible: {results.eligibleVoterCount} · Token supply: {results.totalSupply} · Minting disabled
              </p>
              <a className="mt-2 inline-block text-sm text-cyan-300 underline" href={results.mintExplorerUrl} target="_blank" rel="noreferrer">
                Verify token supply on Solana Explorer
              </a>
              <div className="mt-5 grid gap-3 sm:grid-cols-2">
                {results.results.map((result) => (
                  <a key={result.candidate} href={result.explorerUrl} target="_blank" rel="noreferrer" className="flex items-center justify-between rounded-xl border border-slate-700 p-4 hover:border-cyan-400">
                    <span>{result.candidate}</span>
                    <span className="text-2xl font-bold text-cyan-300">{result.votes}</span>
                  </a>
                ))}
              </div>
            </>
          )}
          <div className="mt-6 border-t border-slate-800 pt-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-lg font-semibold">Public log</h3>
              {election && (
                <a
                  className="text-sm text-cyan-300 underline"
                  href={`${API_URL}/elections/${election.id}/log`}
                  target="_blank"
                  rel="noreferrer"
                >
                  View raw event log
                </a>
              )}
            </div>
            {!publicLog ? (
              <p className="mt-2 text-sm text-slate-400">Loading public event log…</p>
            ) : publicLog.events.length === 0 ? (
              <p className="mt-2 text-sm text-slate-400">
                No confirmed memo events yet.
                {publicLog.pendingEventCount > 0 && ` ${publicLog.pendingEventCount} event(s) will be retried automatically.`}
              </p>
            ) : (
              <ol className="mt-3 space-y-3">
                {publicLog.events.map((event) => (
                  <li key={event.eventId} className="rounded-xl border border-slate-800 bg-slate-950/60 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold capitalize text-slate-100">{event.type.replaceAll('_', ' ')}</span>
                      <time className="text-xs text-slate-400">Queued {formatLagosTime(event.queuedAt)} WAT</time>
                    </div>
                    {typeof event.memo.reason === 'string' && (
                      <p className="mt-2 text-sm text-slate-300">Reason: {event.memo.reason}</p>
                    )}
                    {typeof event.memo.scheduleHash === 'string' && (
                      <p className="mt-2 break-all font-mono text-xs text-slate-400">Schedule hash: {event.memo.scheduleHash}</p>
                    )}
                    {typeof event.memo.voterFingerprint === 'string' && (
                      <p className="mt-2 break-all font-mono text-xs text-slate-400">Frozen voter fingerprint: {event.memo.voterFingerprint}</p>
                    )}
                    {typeof event.memo.tallyHash === 'string' && (
                      <p className="mt-2 break-all font-mono text-xs text-slate-400">Final tally hash: {event.memo.tallyHash}</p>
                    )}
                    <a className="mt-2 inline-block text-sm text-cyan-300 underline" href={event.explorerUrl} target="_blank" rel="noreferrer">
                      View memo transaction on Solana Explorer
                    </a>
                  </li>
                ))}
              </ol>
            )}
            {publicLog && publicLog.pendingEventCount > 0 && publicLog.events.length > 0 && (
              <p className="mt-3 text-xs text-slate-400">
                {publicLog.pendingEventCount} additional event(s) are pending and will be retried automatically.
              </p>
            )}
          </div>
        </section>
        )}

        {busy && <p className="mt-4 text-center text-sm text-slate-400">Working… on-chain setup can take a while.</p>}
      </div>
    </main>
  );
}

export default App;
