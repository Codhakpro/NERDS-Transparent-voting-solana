import { useCallback, useEffect, useState, type FormEvent } from 'react';

type Election = {
  id: string;
  name: string;
  candidates: string[];
  status: 'draft' | 'locking' | 'open' | 'closed';
  eligibleVoterCount: number;
};

type ElectionResults = {
  eligibleVoterCount: number;
  totalSupply: string;
  mintExplorerUrl: string;
  results: Array<{ candidate: string; votes: string; explorerUrl: string }>;
};

const API_URL = 'http://localhost:3001/api';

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

function App() {
  const [demoMode, setDemoMode] = useState(false);
  const [election, setElection] = useState<Election | null>(null);
  const [electionName, setElectionName] = useState('Demo Election');
  const [candidateNames, setCandidateNames] = useState('Candidate A, Candidate B');
  const [voterCsv, setVoterCsv] = useState('email\nvoter1@example.test\nvoter2@example.test\nvoter3@example.test');
  const [adminToken, setAdminToken] = useState('');
  const [voterEmail, setVoterEmail] = useState('');
  const [oneTimeCode, setOneTimeCode] = useState('');
  const [verificationToken, setVerificationToken] = useState('');
  const [selectedCandidate, setSelectedCandidate] = useState('');
  const [results, setResults] = useState<ElectionResults | null>(null);
  const [explorerUrl, setExplorerUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const refreshResults = useCallback(async (id: string) => {
    const { response, data } = await apiRequest<ElectionResults & { error?: string }>(
      `/elections/${id}/results`
    );
    if (!response.ok) {
      throw new Error(messageFrom(data, 'Could not load election results.'));
    }
    setResults(data);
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
          setSelectedCandidate(current.data.candidates[0] || '');
          setNotice('Restored the current election. Re-enter the admin token to perform admin actions.');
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
    if (!election || (election.status !== 'open' && election.status !== 'closed')) return;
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
      body: JSON.stringify({ name: electionName.trim(), candidates: names }),
    });
    if (!response.ok) throw new Error(messageFrom(data, 'Election creation failed.'));
    setElection(data);
    setNotice('Election created. Upload the voter CSV, then lock the list on devnet.');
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
    setNotice(`Uploaded ${data.uploaded ?? 0} eligible voters.`);
  }

  async function lockElection(): Promise<void> {
    if (!election) throw new Error('Create an election first.');
    const { response, data } = await apiRequest<Election & { error?: string }>(
      `/elections/${election.id}/lock`,
      { method: 'POST', headers: getAdminHeaders() }
    );
    if (!response.ok) throw new Error(messageFrom(data, 'Could not lock the voter list.'));
    setElection(data);
    setNotice('Voter list locked. Voting is open on devnet.');
  }

  async function requestCode(): Promise<void> {
    if (!election) throw new Error('Create and lock an election first.');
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
    setNotice(
      data.demoMode === true
        ? 'DEMO MODE: enter the displayed code to continue. This is not real email verification.'
        : 'If eligible, a code was issued. Check the backend console in non-demo mode.'
    );
  }

  async function verifyVoter(): Promise<void> {
    if (!election) throw new Error('Create and lock an election first.');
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
    setExplorerUrl(data.explorerUrl);
    setNotice('Vote confirmed on devnet.');
    await refreshResults(election.id);
  }

  async function closeElection(): Promise<void> {
    if (!election) throw new Error('Create an election first.');
    if (!window.confirm('Close this election? Voting will stop; this cannot be undone.')) return;
    const { response, data } = await apiRequest<Election & { error?: string }>(
      `/elections/${election.id}/close`,
      { method: 'POST', headers: getAdminHeaders() }
    );
    if (!response.ok) throw new Error(messageFrom(data, 'Could not close the election.'));
    setElection(data);
    setNotice('Election closed. Voting is stopped; results remain visible.');
    await refreshResults(election.id);
  }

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

        <p className="mb-6 max-w-3xl text-slate-300">
          Hackathon prototype only. Use fake voter data. Votes are pseudonymous, not anonymous.
          Demo codes bypass email delivery and are shown only to help test this local demo.
        </p>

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

        <div className="grid gap-6 lg:grid-cols-2">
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
                  {election.status !== 'draft' && ` · ${election.eligibleVoterCount} eligible voters`}
                </p>
                {election.status === 'draft' && (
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
                      <button type="button" disabled={busy} onClick={() => runAction(lockElection)} className="rounded-lg bg-cyan-500 px-4 py-2 font-semibold text-slate-950 disabled:opacity-50">
                        Lock list on devnet
                      </button>
                    </div>
                  </>
                )}
                {election.status === 'open' && (
                  <button type="button" disabled={busy} onClick={() => runAction(closeElection)} className="rounded-lg border border-rose-400/60 px-4 py-2 font-semibold text-rose-200 disabled:opacity-50">
                    Close election
                  </button>
                )}
              </div>
            )}
          </section>

          <section className="rounded-2xl border border-slate-800 bg-slate-900 p-6">
            <h2 className="text-xl font-semibold">Voter</h2>
            <p className="mt-2 text-sm text-slate-400">
              Demo voter identities only. The API accepts no new votes after the election is closed.
            </p>
            <form className="mt-5 space-y-4" onSubmit={(event) => submit(event, requestCode)}>
              <label className="block text-sm text-slate-300">
                Eligible voter email
                <input
                  type="email"
                  value={voterEmail}
                  onChange={(event) => setVoterEmail(event.target.value)}
                  placeholder="voter1@example.test"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"
                />
              </label>
              <button disabled={busy || !election || election.status !== 'open'} className="rounded-lg bg-cyan-500 px-4 py-2 font-semibold text-slate-950 disabled:opacity-50">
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

            {verificationToken && (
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
                <button disabled={busy || !selectedCandidate} className="rounded-lg bg-emerald-400 px-4 py-2 font-semibold text-slate-950 disabled:opacity-50">
                  Cast vote
                </button>
              </form>
            )}

            {explorerUrl && (
              <a className="mt-5 inline-block text-sm font-semibold text-cyan-300 underline" href={explorerUrl} target="_blank" rel="noreferrer">
                Verify your transaction on Solana Explorer
              </a>
            )}
          </section>
        </div>

        <section className="mt-6 rounded-2xl border border-slate-800 bg-slate-900 p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-xl font-semibold">Public results</h2>
            {results && <span className="text-sm text-slate-400">Refreshes every 5 seconds</span>}
          </div>
          {!results ? (
            <p className="mt-3 text-sm text-slate-400">Results appear after the voter list is locked.</p>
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
        </section>

        {busy && <p className="mt-4 text-center text-sm text-slate-400">Working… on-chain setup can take a while.</p>}
      </div>
    </main>
  );
}

export default App;
