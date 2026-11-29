/*
 * Practice console for /admin. Visitors generate a test key and walk through the
 * whole organiser flow (create, upload voters, lock, vote, close) entirely in the
 * browser. Nothing is sent to the backend or to Solana, all addresses are fake,
 * and everything is kept in component state only (gone on reload).
 * The real ADMIN_API_TOKEN is never involved.
 */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { CheckCircle2, CircleDashed, FlaskConical, KeyRound, Lock, Plus, RotateCcw, Shuffle, StopCircle, Trash2, Trophy, X } from 'lucide-react';
import { Alert, Button, Card, Feedback, Field, inputClass, cx } from './ui';

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const randomB58 = (length: number) => {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => B58[b % B58.length]).join('');
};
const fakeAddress = () => randomB58(44);
const fakeSignature = () => randomB58(87);
const short = (id: string) => `${id.slice(0, 6)}…${id.slice(-6)}`;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const generateTestKey = () => `demo_${randomB58(24)}`;
const isTestKey = (key: string) => /^demo_[1-9A-HJ-NP-Za-km-z]{24}$/.test(key.trim());

const MAX_VOTERS = 50;
const sampleCsv = ['email', ...[1, 2, 3, 4, 5, 6].map((n) => `practice-voter${n}@example.test`)].join('\n');

type Stage = 'create' | 'draft' | 'locking' | 'open' | 'closed';
type Voter = { email: string; account: string; votedFor?: string };
type Candidate = { name: string; account: string; votes: number };
type Record_ = { label: string; at: Date; signature: string };
type LockStep = { label: string; done: boolean };

function parseEmails(csv: string) {
  const lines = csv.split(/\r?\n/).map((l) => l.trim().toLowerCase()).filter(Boolean);
  if (lines[0] !== 'email') return { emails: [] as string[], error: 'The first line must be: email' };
  const emails = [...new Set(lines.slice(1))];
  const bad = emails.find((e) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));
  if (bad) return { emails: [], error: `“${bad}” is not a valid email address.` };
  if (!emails.length) return { emails: [], error: 'Add at least one email under the header.' };
  if (emails.length > MAX_VOTERS) return { emails: [], error: `The practice console allows up to ${MAX_VOTERS} voters.` };
  return { emails, error: '' };
}

function Panel({ title, description, children }: { title: string; description?: ReactNode; children: ReactNode }) {
  return (
    <Card className="p-6 sm:p-8">
      <h2 className="text-xl font-bold">{title}</h2>
      {description && <p className="mt-1.5 leading-relaxed text-muted">{description}</p>}
      <div className="mt-6">{children}</div>
    </Card>
  );
}

function FakeChip({ value }: { value: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-lg bg-paper px-2 py-1 font-mono text-xs text-muted ring-1 ring-line" title="Fake address for practice. It does not exist on Solana.">
      {short(value)} <span className="font-sans text-[10px] font-semibold uppercase tracking-wide text-amber">fake</span>
    </span>
  );
}

const stageOrder: Stage[] = ['create', 'draft', 'locking', 'open', 'closed'];
const stageLabels = ['Create', 'Voter list', 'Lock on Solana', 'Voting', 'Closed'];

export function AdminSimulation({ initialKey, onExit }: { initialKey: string; onExit: () => void }) {
  const [key, setKey] = useState(initialKey);
  const [stage, setStage] = useState<Stage>('create');
  const [name, setName] = useState('Class Representative 2026');
  const [candidateInput, setCandidateInput] = useState(['Ada', 'Grace', 'Linus']);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [csv, setCsv] = useState(sampleCsv);
  const [voters, setVoters] = useState<Voter[]>([]);
  const [mint, setMint] = useState('');
  const [records, setRecords] = useState<Record_[]>([]);
  const [lockSteps, setLockSteps] = useState<LockStep[]>([]);
  const [confirm, setConfirm] = useState<'lock' | 'close' | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [ballot, setBallot] = useState<Record<string, string>>({});
  const alive = useRef(true);
  useEffect(() => () => void (alive.current = false), []);

  const say = (message: string, isError = false) => {
    setError(isError ? message : '');
    setNotice(isError ? '' : message);
  };
  // Mirrors the real API: every organiser action needs a valid key.
  const authorised = () => {
    if (isTestKey(key)) return true;
    say('Invalid authorization (simulated 401). The key must match exactly, so generate a new test key or paste the one shown above.', true);
    return false;
  };
  const addRecord = (label: string) => setRecords((r) => [...r, { label, at: new Date(), signature: fakeSignature() }]);

  const onCreate = (event: FormEvent) => {
    event.preventDefault();
    if (!authorised()) return;
    const names = [...new Set(candidateInput.map((c) => c.trim()).filter(Boolean))];
    if (!name.trim()) return say('Give the election a name.', true);
    if (names.length < 2) return say('Add at least two different candidates.', true);
    setCandidates(names.map((n) => ({ name: n, account: fakeAddress(), votes: 0 })));
    addRecord('Election created');
    setStage('draft');
    say('Election created. Next, upload the voter list. Sample fake voters are filled in for you.');
  };

  const onUpload = () => {
    if (!authorised()) return;
    const { emails, error: parseError } = parseEmails(csv);
    if (parseError) return say(parseError, true);
    setVoters(emails.map((email) => ({ email, account: fakeAddress() })));
    say(`${emails.length} eligible voters saved. You can replace the list until you lock it.`);
  };

  const onLock = async () => {
    setConfirm(null);
    if (!authorised()) return;
    if (!voters.length) return say('Save a voter list first.', true);
    const steps = [
      'Create a 0-decimal token mint',
      `Create ${candidates.length} candidate token accounts`,
      `Create ${voters.length} voter token accounts`,
      `Mint exactly ${voters.length} tokens, one per voter`,
      'Disable minting permanently',
      'Write the registration_closed record',
    ];
    setLockSteps(steps.map((label) => ({ label, done: false })));
    setStage('locking');
    say('');
    for (let i = 0; i < steps.length; i++) {
      await sleep(700 + Math.random() * 500);
      if (!alive.current) return;
      setLockSteps((s) => s.map((step, j) => (j === i ? { ...step, done: true } : step)));
    }
    setMint(fakeAddress());
    addRecord('Voter list locked');
    setStage('open');
    say(`Locked. Total supply is ${voters.length} and minting is disabled, so no extra votes can exist. Try casting some practice votes below.`);
  };

  const castVote = (email: string, choice: string) => {
    const voter = voters.find((v) => v.email === email);
    if (!voter || !choice) return;
    if (stage !== 'open') return say('Voting is closed. No more votes are accepted.', true);
    if (voter.votedFor) return say(`${email} has already voted. Each voter holds one token, so a second vote is impossible.`, true);
    setVoters((vs) => vs.map((v) => (v.email === email ? { ...v, votedFor: choice } : v)));
    setCandidates((cs) => cs.map((c) => (c.name === choice ? { ...c, votes: c.votes + 1 } : c)));
    say(`Vote recorded: 1 token moved from ${email}’s account to ${choice}. (Simulated transaction ${short(fakeSignature())}.)`);
  };

  const randomVote = () => {
    const waiting = voters.filter((v) => !v.votedFor);
    if (!waiting.length) return say('Everyone has voted. Close the election to finish.', true);
    const voter = waiting[Math.floor(Math.random() * waiting.length)];
    castVote(voter.email, candidates[Math.floor(Math.random() * candidates.length)].name);
  };

  const onClose = () => {
    setConfirm(null);
    if (!authorised()) return;
    addRecord('Voting closed');
    setStage('closed');
    say('Voting is closed. The final results stay public.');
  };

  const restart = () => {
    setStage('create');
    setCandidates([]);
    setVoters([]);
    setMint('');
    setRecords([]);
    setLockSteps([]);
    setBallot({});
    setCsv(sampleCsv);
    say('');
  };

  const cast = candidates.reduce((s, c) => s + c.votes, 0);
  const top = Math.max(0, ...candidates.map((c) => c.votes));
  const leaders = candidates.filter((c) => c.votes === top && top > 0);
  const current = stageOrder.indexOf(stage);
  const emailCount = parseEmails(csv).emails.length;

  return (
    <div className="space-y-6">
      <Alert tone="warning">
        <strong>Simulation: nothing is sent to Solana.</strong> This practice console runs only in your browser. Addresses are fake, your real election isn’t affected, and everything disappears when you reload.
      </Alert>

      <Card className="p-6 sm:p-8">
        <div className="flex items-start gap-4">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-amber-soft text-amber">
            <FlaskConical className="size-5" aria-hidden />
          </span>
          <div className="flex-1">
            <Field label="Test access key" hint="Generated for this practice session only. Change a character to see how a wrong key is rejected.">
              <input className={cx(inputClass, 'font-mono text-sm')} value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" spellCheck={false} />
            </Field>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="secondary" className="px-3 py-2 text-sm" onClick={() => { setKey(generateTestKey()); say('New test key generated.'); }}>
                <KeyRound className="size-4" aria-hidden /> New test key
              </Button>
              <Button variant="ghost" className="px-3 py-2 text-sm" onClick={restart}>
                <RotateCcw className="size-4" aria-hidden /> Start over
              </Button>
              <Button variant="ghost" className="px-3 py-2 text-sm" onClick={onExit}>
                <X className="size-4" aria-hidden /> Exit simulation
              </Button>
            </div>
          </div>
        </div>
      </Card>

      <ol className="grid grid-cols-5 gap-2" aria-label="Practice election stage">
        {stageLabels.map((label, i) => (
          <li key={label} className="min-w-0">
            <div className={cx('h-1.5 rounded-full', i < current || stage === 'closed' ? 'bg-mint' : i === current ? 'bg-accent' : 'bg-line')} />
            <p className={cx('mt-2 truncate text-xs font-medium', i === current ? 'text-ink' : 'text-muted')}>{label}</p>
          </li>
        ))}
      </ol>

      <Feedback error={error} notice={notice} />

      {stage === 'create' && (
        <Panel title="1. Create the election" description="Name the practice election and list the candidates. Sample values are filled in; change anything you like.">
          <form onSubmit={onCreate} className="space-y-5">
            <Field label="Election name">
              <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} maxLength={100} />
            </Field>
            <fieldset className="space-y-3">
              <legend className="text-sm font-semibold">Candidates (2–20)</legend>
              {candidateInput.map((c, i) => (
                <div key={i} className="flex gap-2">
                  <input
                    className={inputClass}
                    value={c}
                    maxLength={64}
                    onChange={(e) => setCandidateInput(candidateInput.map((v, j) => (j === i ? e.target.value : v)))}
                    placeholder={`Candidate ${i + 1}`}
                    aria-label={`Candidate ${i + 1}`}
                  />
                  {candidateInput.length > 2 && (
                    <button type="button" className="rounded-xl px-3 text-muted ring-1 ring-line hover:text-danger" onClick={() => setCandidateInput(candidateInput.filter((_, j) => j !== i))} aria-label={`Remove candidate ${i + 1}`}>
                      <Trash2 className="size-4" />
                    </button>
                  )}
                </div>
              ))}
              {candidateInput.length < 20 && (
                <Button type="button" variant="ghost" className="px-3 py-2 text-sm" onClick={() => setCandidateInput([...candidateInput, ''])}>
                  <Plus className="size-4" aria-hidden /> Add candidate
                </Button>
              )}
            </fieldset>
            <Button type="submit">Create practice election</Button>
          </form>
        </Panel>
      )}

      {stage === 'draft' && (
        <>
          <Panel title="2. Upload the voter list" description={<>A CSV with one <code className="font-mono text-ink">email</code> column, up to {MAX_VOTERS} voters here. Use made-up addresses only.</>}>
            <textarea className={cx(inputClass, 'h-44 font-mono text-sm')} value={csv} onChange={(e) => setCsv(e.target.value)} aria-label="Practice voter list CSV" spellCheck={false} />
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-muted">{emailCount ? `${emailCount} email${emailCount === 1 ? '' : 's'} detected` : 'First line must be: email'}{voters.length ? ` · ${voters.length} saved` : ''}</p>
              <Button onClick={onUpload}>Save voter list</Button>
            </div>
          </Panel>
          <Panel title="3. Lock the list on Solana" description="In the real console this mints exactly one token per voter and then permanently disables minting. Here the steps are simulated.">
            {confirm !== 'lock' ? (
              <Button onClick={() => setConfirm('lock')} disabled={!voters.length}>
                <Lock className="size-4" aria-hidden /> Lock voter list and open voting
              </Button>
            ) : (
              <div className="rounded-xl bg-amber-soft p-5">
                <p className="font-semibold">Lock {voters.length} voters and open voting?</p>
                <p className="mt-1 text-sm text-muted">In a real election this can’t be undone.</p>
                <div className="mt-4 flex flex-wrap gap-3">
                  <Button onClick={onLock}>Yes, lock it</Button>
                  <Button variant="secondary" onClick={() => setConfirm(null)}>Cancel</Button>
                </div>
              </div>
            )}
            {!voters.length && <p className="mt-3 text-sm text-muted">Save the voter list first.</p>}
          </Panel>
        </>
      )}

      {stage === 'locking' && (
        <Panel title="Locking the voter list…" description="Simulated steps. On devnet this takes about a minute.">
          <ol className="space-y-3">
            {lockSteps.map((step, i) => {
              const active = !step.done && (i === 0 || lockSteps[i - 1].done);
              return (
                <li key={step.label} className={cx('flex items-center gap-3', !step.done && !active && 'text-muted')}>
                  {step.done ? <CheckCircle2 className="size-5 text-mint" aria-hidden /> : <CircleDashed className={cx('size-5', active && 'animate-spin text-accent')} aria-hidden />}
                  {step.label}
                </li>
              );
            })}
          </ol>
        </Panel>
      )}

      {(stage === 'open' || stage === 'closed') && (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            {[
              ['Eligible voters', voters.length],
              ['Votes cast', cast],
              ['Turnout', `${voters.length ? Math.round((cast / voters.length) * 100) : 0}%`],
            ].map(([label, value]) => (
              <Card key={label} className="p-5">
                <p className="text-sm text-muted">{label}</p>
                <p className="mt-1 font-display text-3xl font-bold">{value}</p>
              </Card>
            ))}
          </div>

          <Panel
            title={stage === 'closed' ? 'Final results' : 'Live tally'}
            description={<>Each candidate’s count is its token balance. Supply: {voters.length} · Minting: disabled · Mint <FakeChip value={mint} /></>}
          >
            {stage === 'closed' && (
              <div className="mb-6 flex items-center gap-3 rounded-xl bg-mint-soft p-4">
                <Trophy className="size-5 text-mint" aria-hidden />
                <p className="font-semibold">{leaders.length === 1 ? `${leaders[0].name} wins with ${top} vote${top === 1 ? '' : 's'}` : leaders.length > 1 ? `Tie: ${leaders.map((l) => l.name).join(' and ')}` : 'No votes were cast'}</p>
              </div>
            )}
            <ul className="space-y-4">
              {candidates.map((c) => (
                <li key={c.name}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-semibold">{c.name}</p>
                    <p className="text-sm text-muted">{c.votes} vote{c.votes === 1 ? '' : 's'} · {cast ? Math.round((c.votes / cast) * 100) : 0}%</p>
                  </div>
                  <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-line">
                    <div className="h-full rounded-full bg-accent transition-all duration-500" style={{ width: `${cast ? (c.votes / cast) * 100 : 0}%` }} />
                  </div>
                  <div className="mt-1.5"><FakeChip value={c.account} /></div>
                </li>
              ))}
            </ul>
          </Panel>
        </>
      )}

      {stage === 'open' && (
        <>
          <Panel title="Practice voting" description="In the real flow each voter gets an emailed code. Here you can vote as any practice voter. Try voting twice with the same voter.">
            <div className="mb-4">
              <Button variant="secondary" className="px-3 py-2 text-sm" onClick={randomVote}>
                <Shuffle className="size-4" aria-hidden /> Cast a random vote
              </Button>
            </div>
            <ul className="divide-y divide-line">
              {voters.map((v) => (
                <li key={v.email} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <span className="min-w-0 truncate font-mono text-sm">{v.email}</span>
                  <div className="flex items-center gap-2">
                    <select
                      className={cx(inputClass, 'w-auto py-2 text-sm')}
                      value={ballot[v.email] ?? ''}
                      onChange={(e) => setBallot({ ...ballot, [v.email]: e.target.value })}
                      aria-label={`Choice for ${v.email}`}
                    >
                      <option value="">Choose…</option>
                      {candidates.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
                    </select>
                    <Button className="px-3 py-2 text-sm" variant={v.votedFor ? 'secondary' : 'primary'} disabled={!ballot[v.email]} onClick={() => castVote(v.email, ballot[v.email])}>
                      {v.votedFor ? 'Voted' : 'Vote'}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          </Panel>
          <Panel title="Close voting" description="Stops all voting. Results stay public.">
            {confirm !== 'close' ? (
              <Button variant="danger" onClick={() => setConfirm('close')}>
                <StopCircle className="size-4" aria-hidden /> Close the election
              </Button>
            ) : (
              <div className="rounded-xl bg-danger-soft p-5">
                <p className="font-semibold">Close voting now?</p>
                <p className="mt-1 text-sm text-muted">Voters who haven’t voted yet won’t be able to.</p>
                <div className="mt-4 flex flex-wrap gap-3">
                  <Button variant="danger" onClick={onClose}>Yes, close voting</Button>
                  <Button variant="secondary" onClick={() => setConfirm(null)}>Cancel</Button>
                </div>
              </div>
            )}
          </Panel>
        </>
      )}

      {records.length > 0 && (
        <Panel title="Audit log (simulated)" description="In a real election these are public Memo records on Solana devnet. These are practice records and don’t exist on-chain.">
          <ol className="space-y-4">
            {records.map((r) => (
              <li key={r.signature} className="flex gap-3">
                <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-mint" aria-hidden />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <p className="font-semibold">{r.label}</p>
                    <FakeChip value={r.signature} />
                  </div>
                  <p className="text-sm text-muted">{r.at.toLocaleTimeString()} · Simulated record</p>
                </div>
              </li>
            ))}
          </ol>
        </Panel>
      )}

      {stage === 'closed' && (
        <Panel title="Practice complete" description="That’s the full organiser flow. A real election works the same way, with real transactions you can check on the Solana Explorer.">
          <div className="flex flex-wrap gap-3">
            <Button onClick={restart}><RotateCcw className="size-4" aria-hidden /> Run another practice election</Button>
            <Button variant="secondary" onClick={onExit}>Back to the real console</Button>
          </div>
        </Panel>
      )}
    </div>
  );
}
