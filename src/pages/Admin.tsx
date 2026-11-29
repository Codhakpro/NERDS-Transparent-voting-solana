import { useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import { Check, Copy, ExternalLink as ExternalIcon, KeyRound, Lock, Plus, StopCircle, Trash2, Upload } from 'lucide-react';
import { Alert, Button, ButtonLink, Card, Container, Feedback, Field, inputClass, Spinner, StatusPill, cx } from '../components/ui';
import { AuditTimeline } from '../components/Verification';
import { AdminSimulation, generateTestKey } from '../components/AdminSimulation';
import { adminPost, api, formatDateTime, postJson, type Election } from '../lib/api';
import { useAction, useCurrentElection, useDocumentTitle, useResults } from '../lib/hooks';

const stages = ['Create', 'Voter list', 'Lock on Solana', 'Voting', 'Closed'];

function stageIndex(election: Election | null) {
  if (!election) return 0;
  if (election.status === 'draft') return 1;
  if (election.status === 'locking') return 2;
  if (election.status === 'open') return 3;
  return 4;
}

function Stages({ current }: { current: number }) {
  return (
    <ol className="grid grid-cols-5 gap-2" aria-label="Election stage">
      {stages.map((label, i) => (
        <li key={label} className="min-w-0">
          <div className={cx('h-1.5 rounded-full', i < current ? 'bg-mint' : i === current ? 'bg-accent' : 'bg-line')} />
          <p className={cx('mt-2 truncate text-xs font-medium', i === current ? 'text-ink' : 'text-muted')} aria-current={i === current ? 'step' : undefined}>
            {label}
          </p>
        </li>
      ))}
    </ol>
  );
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

const countEmails = (csv: string) => {
  const lines = csv.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return lines[0]?.toLowerCase() === 'email' ? lines.length - 1 : 0;
};

const authHint = (message: string) =>
  /authorization/i.test(message) ? `${message} Check the access token: it must match ADMIN_API_TOKEN on the server exactly, without quotes.` : message;

export default function Admin() {
  useDocumentTitle('Organiser console');
  const { election, demoMode, state, refresh, setElection } = useCurrentElection(5000);
  const { results } = useResults(election);
  const [token, setToken] = useState('');
  const [name, setName] = useState('');
  const [candidates, setCandidates] = useState<string[]>(['', '']);
  const [csv, setCsv] = useState('email\n');
  const [uploaded, setUploaded] = useState<number | null>(null);
  const [confirmLock, setConfirmLock] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [copied, setCopied] = useState(false);
  const [testKey, setTestKey] = useState('');
  const create = useAction();
  const upload = useAction();
  const lock = useAction();
  const close = useAction();
  const hasToken = token.trim().length > 0;
  const votingUrl = `${location.origin}/vote`;

  const onCreate = (event: FormEvent) => {
    event.preventDefault();
    create.run(async () => {
      const names = candidates.map((c) => c.trim()).filter(Boolean);
      if (names.length < 2) throw new Error('Add at least two candidates.');
      try {
        const created = await api<Election>('/elections', postJson({ name: name.trim(), candidates: names }, token));
        setElection(created);
        return 'Election created. Next, upload your voter list.';
      } catch (error) {
        throw new Error(authHint((error as Error).message));
      }
    });
  };

  const onFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) setCsv(await file.text());
    event.target.value = '';
  };

  const onUpload = () =>
    upload.run(async () => {
      try {
        const data = await api<{ uploaded: number }>(`/elections/${election!.id}/voters`, adminPost(token, csv, 'text/csv'));
        setUploaded(data.uploaded);
        return `${data.uploaded} eligible voters saved. You can replace the list until you lock it.`;
      } catch (error) {
        throw new Error(authHint((error as Error).message));
      }
    });

  const onLock = () =>
    lock.run(async () => {
      setConfirmLock(false);
      try {
        const locked = await api<Election>(`/elections/${election!.id}/lock`, adminPost(token));
        setElection(locked);
        return 'The voter list is locked on Solana. Voting is now open.';
      } catch (error) {
        refresh();
        throw new Error(authHint((error as Error).message));
      }
    });

  const onClose = () =>
    close.run(async () => {
      setConfirmClose(false);
      try {
        const closed = await api<Election>(`/elections/${election!.id}/close`, adminPost(token));
        setElection(closed);
        return 'Voting is closed. The final results remain public.';
      } catch (error) {
        throw new Error(authHint((error as Error).message));
      }
    });

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(votingUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard unavailable */
    }
  };

  const cast = results?.results.reduce((s, r) => s + Number(r.votes), 0) ?? 0;
  const emailCount = countEmails(csv);

  if (testKey) {
    return (
      <Container className="max-w-4xl py-12 sm:py-16">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-amber">Practice console</p>
        <h1 className="mt-2 text-4xl font-bold">Try the organiser flow</h1>
        <div className="mt-8">
          <AdminSimulation initialKey={testKey} onExit={() => setTestKey('')} />
        </div>
      </Container>
    );
  }

  return (
    <Container className="max-w-4xl py-12 sm:py-16">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Organiser console</p>
          <h1 className="mt-2 text-4xl font-bold">{election ? election.name : 'Set up your election'}</h1>
        </div>
        {election && <StatusPill status={election.status} />}
      </div>

      <div className="mt-8">
        <Stages current={stageIndex(election)} />
      </div>

      <div className="mt-10 space-y-6">
        <Card className="p-6 sm:p-8">
          <div className="flex items-start gap-4">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent">
              <KeyRound className="size-5" aria-hidden />
            </span>
            <div className="flex-1">
              <Field label="Admin access token" hint="Kept in this page’s memory only. It is never saved, and you’ll need to enter it again after a reload.">
                <input className={inputClass} type="password" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" spellCheck={false} placeholder="Paste your access token" />
              </Field>
              <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl bg-paper p-4">
                <p className="flex-1 text-sm text-muted">No access token? Generate a test key and try the whole flow in a practice console. Nothing is sent to Solana.</p>
                <Button variant="secondary" className="px-3 py-2 text-sm" onClick={() => setTestKey(generateTestKey())}>
                  <KeyRound className="size-4" aria-hidden /> Generate test key
                </Button>
              </div>
            </div>
          </div>
        </Card>

        {demoMode && <Alert tone="warning">Demo mode is on. Voter codes are shown on screen, and the API only listens on this computer.</Alert>}
        {state === 'loading' && <Spinner label="Connecting to the voting service" />}
        {state === 'down' && <Alert tone="error">Can’t reach the voting API. Start it with <code className="font-mono">npm run backend</code>.</Alert>}

        {state === 'none' && (
          <Panel title="1. Create the election" description="Name the election and list the candidates exactly as voters should see them.">
            <form onSubmit={onCreate} className="space-y-5">
              <Field label="Election name">
                <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required placeholder="e.g. Student Union Executive 2026" />
              </Field>
              <fieldset className="space-y-3">
                <legend className="text-sm font-semibold">Candidates (2–20)</legend>
                {candidates.map((c, i) => (
                  <div key={i} className="flex gap-2">
                    <input
                      className={inputClass}
                      value={c}
                      maxLength={64}
                      onChange={(e) => setCandidates(candidates.map((v, j) => (j === i ? e.target.value.replace(/,/g, '') : v)))}
                      placeholder={`Candidate ${i + 1}`}
                      aria-label={`Candidate ${i + 1}`}
                    />
                    {candidates.length > 2 && (
                      <button type="button" className="rounded-xl px-3 text-muted ring-1 ring-line hover:text-danger" onClick={() => setCandidates(candidates.filter((_, j) => j !== i))} aria-label={`Remove candidate ${i + 1}`}>
                        <Trash2 className="size-4" />
                      </button>
                    )}
                  </div>
                ))}
                {candidates.length < 20 && (
                  <Button type="button" variant="ghost" className="px-3 py-2 text-sm" onClick={() => setCandidates([...candidates, ''])}>
                    <Plus className="size-4" aria-hidden /> Add candidate
                  </Button>
                )}
              </fieldset>
              <Button type="submit" loading={create.busy} disabled={!hasToken}>Create election</Button>
              {!hasToken && <p className="text-sm text-muted">Enter your access token above to continue.</p>}
              <Feedback error={create.error} notice={create.notice} />
            </form>
          </Panel>
        )}

        {election?.status === 'draft' && (
          <>
            <Panel title="2. Upload the voter list" description={<>A CSV with a single <code className="font-mono text-ink">email</code> column. Each upload replaces the previous list. Emails are stored only as keyed hashes.</>}>
              <div className="space-y-4">
                <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-line bg-paper px-6 py-8 text-center transition hover:border-accent">
                  <Upload className="size-6 text-accent" aria-hidden />
                  <span className="font-semibold">Choose a CSV file</span>
                  <span className="text-sm text-muted">or paste the list below</span>
                  <input type="file" accept=".csv,text/csv" className="sr-only" onChange={onFile} />
                </label>
                <textarea className={cx(inputClass, 'h-44 font-mono text-sm')} value={csv} onChange={(e) => setCsv(e.target.value)} aria-label="Voter list CSV" spellCheck={false} />
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-sm text-muted">{emailCount > 0 ? `${emailCount} email${emailCount === 1 ? '' : 's'} detected` : 'First line must be: email'}</p>
                  <Button onClick={onUpload} loading={upload.busy} disabled={!hasToken || emailCount === 0}>Save voter list</Button>
                </div>
                <Feedback error={upload.error} notice={upload.notice} />
              </div>
            </Panel>

            <Panel
              title="3. Lock the list on Solana"
              description="This mints exactly one token per eligible voter, then permanently disables minting. After this, nobody can add or remove voters. Voting opens immediately."
            >
              {!confirmLock ? (
                <Button onClick={() => setConfirmLock(true)} loading={lock.busy} disabled={!hasToken || lock.busy}>
                  <Lock className="size-4" aria-hidden /> Lock voter list and open voting
                </Button>
              ) : (
                <div className="rounded-xl bg-amber-soft p-5">
                  <p className="font-semibold">Lock {uploaded ?? 'the saved'} voters and open voting?</p>
                  <p className="mt-1 text-sm text-muted">This can’t be undone. Make sure the voter list is complete.</p>
                  <div className="mt-4 flex flex-wrap gap-3">
                    <Button onClick={onLock}>Yes, lock it</Button>
                    <Button variant="secondary" onClick={() => setConfirmLock(false)}>Cancel</Button>
                  </div>
                </div>
              )}
              {lock.busy && <p className="mt-4 text-sm text-muted">Creating token accounts and minting on Solana. This can take a few minutes; keep this page open.</p>}
              <div className="mt-4"><Feedback error={lock.error} notice={lock.notice} /></div>
            </Panel>
          </>
        )}

        {election?.status === 'locking' && (
          <Panel title="Locking the voter list on Solana…" description="Token accounts are being created and one token minted per voter. Voting opens automatically when this finishes.">
            <Spinner label="Working on devnet" />
          </Panel>
        )}

        {(election?.status === 'open' || election?.status === 'closed') && (
          <div className="grid gap-4 sm:grid-cols-3">
            {[
              ['Eligible voters', election.eligibleVoterCount.toLocaleString()],
              ['Votes cast', results ? cast.toLocaleString() : '…'],
              ['Turnout', results && election.eligibleVoterCount ? `${Math.round((cast / election.eligibleVoterCount) * 100)}%` : '…'],
            ].map(([label, value]) => (
              <Card key={label} className="p-5">
                <p className="text-sm text-muted">{label}</p>
                <p className="mt-1 font-display text-3xl font-bold">{value}</p>
              </Card>
            ))}
          </div>
        )}

        {election?.status === 'open' && (
          <>
            <Panel title="Voting is open" description={election.listLockedAt ? `Voter list locked ${formatDateTime(election.listLockedAt)}. Share the voting link with your members.` : 'Share the voting link with your members.'}>
              <div className="flex flex-col gap-3 sm:flex-row">
                <input className={cx(inputClass, 'font-mono text-sm')} value={votingUrl} readOnly aria-label="Voting link" />
                <Button variant="secondary" onClick={copyLink}>
                  {copied ? <Check className="size-4 text-mint" aria-hidden /> : <Copy className="size-4" aria-hidden />} {copied ? 'Copied' : 'Copy link'}
                </Button>
              </div>
              <ButtonLink to="/results" variant="ghost" className="mt-3 px-0">
                View public results <ExternalIcon className="size-4" aria-hidden />
              </ButtonLink>
            </Panel>
            <Panel title="Close voting" description="Stops all voting immediately. Results stay public and verifiable.">
              {!confirmClose ? (
                <Button variant="danger" onClick={() => setConfirmClose(true)} loading={close.busy} disabled={!hasToken}>
                  <StopCircle className="size-4" aria-hidden /> Close the election
                </Button>
              ) : (
                <div className="rounded-xl bg-danger-soft p-5">
                  <p className="font-semibold">Close voting now?</p>
                  <p className="mt-1 text-sm text-muted">Voters who haven’t voted yet won’t be able to. This can’t be undone.</p>
                  <div className="mt-4 flex flex-wrap gap-3">
                    <Button variant="danger" onClick={onClose}>Yes, close voting</Button>
                    <Button variant="secondary" onClick={() => setConfirmClose(false)}>Cancel</Button>
                  </div>
                </div>
              )}
              <div className="mt-4"><Feedback error={close.error} notice={close.notice} /></div>
            </Panel>
          </>
        )}

        {election && (
          <Panel title="On-chain audit log" description="Public Memo records the backend writes to Solana devnet at each milestone.">
            <AuditTimeline entries={election.auditLog ?? []} />
          </Panel>
        )}

        {election?.status === 'closed' && (
          <Panel title="This election is closed" description="The final tally is public. This prototype runs one election at a time; to start a new one, stop the backend and run npm run reset:demo.">
            <Feedback notice={close.notice} />
            <ButtonLink to="/results" className="mt-2">See final results</ButtonLink>
          </Panel>
        )}
      </div>
    </Container>
  );
}
