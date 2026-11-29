import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowLeft, Check, CheckCircle2, ExternalLink as ExternalIcon, Lock, Mail, ShieldCheck } from 'lucide-react';
import { Alert, Button, ButtonLink, Card, Container, Feedback, Field, inputClass, Spinner, StatusPill, cx } from '../components/ui';
import { api, formatDateTime, postJson, shortAddress } from '../lib/api';
import { useAction, useCurrentElection, useDocumentTitle } from '../lib/hooks';
import { VoteSimulation } from '../components/VoteSimulation';

type Step = 'email' | 'code' | 'choose' | 'done';
const stepLabels: Array<[Step, string]> = [
  ['email', 'Your email'],
  ['code', 'Verify'],
  ['choose', 'Choose'],
];

function Stepper({ step }: { step: Step }) {
  const index = step === 'done' ? 3 : stepLabels.findIndex(([key]) => key === step);
  return (
    <ol className="flex items-center gap-2" aria-label="Progress">
      {stepLabels.map(([key, label], i) => (
        <li key={key} className="flex flex-1 items-center gap-2">
          <span
            className={cx(
              'grid size-7 shrink-0 place-items-center rounded-full text-xs font-bold transition',
              i < index ? 'bg-mint text-on-ink' : i === index ? 'bg-ink text-on-ink' : 'bg-paper text-muted ring-1 ring-line'
            )}
            aria-current={i === index ? 'step' : undefined}
          >
            {i < index ? <Check className="size-3.5" aria-hidden /> : i + 1}
          </span>
          <span className={cx('hidden text-sm font-medium sm:inline', i === index ? 'text-ink' : 'text-muted')}>{label}</span>
          {i < stepLabels.length - 1 && <span className={cx('h-px flex-1', i < index ? 'bg-mint' : 'bg-line')} aria-hidden />}
        </li>
      ))}
    </ol>
  );
}

function StateMessage({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="py-4 text-center">
      <h2 className="text-2xl font-bold">{title}</h2>
      {children && <p className="mx-auto mt-3 max-w-md leading-relaxed text-muted">{children}</p>}
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}

export default function Vote() {
  useDocumentTitle('Cast your vote');
  const { election, demoMode, state } = useCurrentElection();
  // Everything here lives in memory only: nothing about the voter (email,
  // code or vote token) is written to browser storage.
  const [email, setEmail] = useState('');
  const [step, setStep] = useState<Step>('email');
  const [code, setCode] = useState('');
  const [token, setToken] = useState('');
  const [choice, setChoice] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [demoCodeShown, setDemoCodeShown] = useState(false);
  const [receipt, setReceipt] = useState<{ at: string; url: string; candidate: string } | null>(null);
  const [practice, setPractice] = useState(false);
  const action = useAction();

  // If the election changes underneath the voter (e.g. it was reset), start over.
  useEffect(() => {
    setStep((s) => (s === 'done' ? s : 'email'));
    setToken('');
  }, [election?.id]);

  const requestCode = (event: FormEvent) => {
    event.preventDefault();
    action.run(async () => {
      const data = await api<{ demoMode?: boolean; demoCode?: string }>(
        `/elections/${election!.id}/verification-codes`,
        postJson({ email: email.trim() })
      );
      const demo = Boolean(data.demoMode && data.demoCode);
      setCode(demo ? data.demoCode! : '');
      setDemoCodeShown(demo);
      setStep('code');
      return demo
        ? undefined
        : 'If this email is on the voter list, we’ve emailed you a 6-digit code. Check your inbox and spam folder. It expires in 5 minutes.';
    });
  };

  const verify = (event: FormEvent) => {
    event.preventDefault();
    action.run(async () => {
      const data = await api<{ verificationToken: string }>(
        `/elections/${election!.id}/verify`,
        postJson({ email: email.trim(), code: code.trim() })
      );
      setToken(data.verificationToken);
      setCode('');
      setStep('choose');
    });
  };

  const cast = () =>
    action.run(async () => {
      const data = await api<{ explorerUrl: string }>(
        `/elections/${election!.id}/vote`,
        postJson({ verificationToken: token, candidate: choice })
      );
      setReceipt({ at: new Date().toISOString(), url: data.explorerUrl, candidate: choice });
      setToken('');
      setEmail('');
      setConfirming(false);
      setStep('done');
    });

  const restart = () => {
    action.reset();
    setStep('email');
    setCode('');
    setToken('');
    setChoice('');
    setConfirming(false);
  };

  let body: ReactNode;
  if (practice) {
    body = <VoteSimulation onExit={() => setPractice(false)} />;
  } else if (step === 'done' && receipt) {
    body = (
      <div className="text-center">
        <span className="mx-auto grid size-16 place-items-center rounded-full bg-mint-soft text-mint">
          <CheckCircle2 className="size-8" aria-hidden />
        </span>
        <h2 className="mt-5 text-3xl font-bold">Your vote is on the ledger.</h2>
        <p className="mx-auto mt-3 max-w-md leading-relaxed text-muted">
          Your single token moved to your chosen candidate on Solana. It can’t be spent again, and the count is public.
        </p>
        <dl className="mx-auto mt-8 max-w-sm divide-y divide-line rounded-2xl bg-paper text-left text-sm ring-1 ring-line">
          <div className="flex justify-between gap-4 px-5 py-3">
            <dt className="text-muted">Recorded</dt>
            <dd className="font-medium">{formatDateTime(receipt.at)}</dd>
          </div>
          <div className="flex justify-between gap-4 px-5 py-3">
            <dt className="text-muted">Transaction</dt>
            <dd className="font-mono">{shortAddress(receipt.url)}</dd>
          </div>
        </dl>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <a href={receipt.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-xl bg-card px-5 py-3 font-semibold ring-1 ring-line hover:ring-ink/30">
            View on Solana Explorer <ExternalIcon className="size-4" aria-hidden />
          </a>
          <ButtonLink to="/results">See live results</ButtonLink>
        </div>
        <p className="mt-6 text-xs text-muted">For your privacy, the receipt does not show your choice. Save the transaction link if you want proof your vote was counted.</p>
      </div>
    );
  } else if (state === 'loading') {
    body = <Spinner label="Checking the election" />;
  } else if (state === 'down') {
    body = <StateMessage title="We can’t reach the voting service">Please try again in a minute. If the problem continues, contact your election organiser.</StateMessage>;
  } else if (!election) {
    body = <StateMessage title="No election is running yet">Check back when your organisation announces its election.</StateMessage>;
  } else if (election.status === 'closed') {
    body = (
      <StateMessage title="Voting has closed" action={<ButtonLink to="/results">See the final results</ButtonLink>}>
        This election is no longer accepting votes. The final tally is public and verifiable.
      </StateMessage>
    );
  } else if (election.status !== 'open') {
    body = (
      <StateMessage title="Voting hasn’t opened yet">
        {election.status === 'locking'
          ? 'The voter list is being locked on Solana right now. Voting opens as soon as that finishes, usually within a couple of minutes.'
          : 'The organiser is still preparing the voter list. Voting opens once the list is locked on Solana.'}
      </StateMessage>
    );
  } else {
    body = (
      <div className="space-y-7">
        <Stepper step={step} />

        {step === 'email' && (
          <form onSubmit={requestCode} className="space-y-5">
            <div>
              <h2 className="text-2xl font-bold">Confirm you’re on the voter list</h2>
              <p className="mt-2 text-muted">Enter the email your organisation registered. We’ll email you a one-time code.</p>
            </div>
            <Field label="Email address">
              <input className={inputClass} type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" placeholder="you@school.edu" />
            </Field>
            <Button type="submit" loading={action.busy} className="w-full">
              <Mail className="size-4" aria-hidden /> Send me a code
            </Button>
          </form>
        )}

        {step === 'code' && (
          <form onSubmit={verify} className="space-y-5">
            <div>
              <h2 className="text-2xl font-bold">Enter your 6-digit code</h2>
              <p className="mt-2 text-muted">
                Sent to <span className="font-semibold text-ink">{email}</span>.
              </p>
            </div>
            {demoCodeShown && code && (
              <Alert tone="warning">
                <span className="font-semibold">Demo mode: not real email delivery.</span> Your code <span className="font-mono font-semibold">{code}</span> has been filled in below.
              </Alert>
            )}
            <Field label="Verification code">
              <input
                className={cx(inputClass, 'text-center font-mono text-2xl tracking-[0.5em]')}
                inputMode="numeric"
                pattern="\d{6}"
                maxLength={6}
                required
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                autoComplete="one-time-code"
                placeholder="••••••"
              />
            </Field>
            <div className="flex flex-col gap-3 sm:flex-row">
              <Button type="submit" loading={action.busy} className="flex-1">
                Verify
              </Button>
              <Button type="button" variant="secondary" onClick={restart}>
                <ArrowLeft className="size-4" aria-hidden /> Change email
              </Button>
            </div>
          </form>
        )}

        {step === 'choose' && (
          <div className="space-y-5">
            <div>
              <h2 className="text-2xl font-bold">Choose your candidate</h2>
              <p className="mt-2 text-muted">You can’t change your vote after you cast it.</p>
            </div>
            <fieldset className="space-y-3">
              <legend className="sr-only">Candidates</legend>
              {election.candidates.map((candidate) => (
                <label
                  key={candidate}
                  className={cx(
                    'flex cursor-pointer items-center gap-4 rounded-xl px-5 py-4 font-semibold ring-1 transition',
                    choice === candidate ? 'bg-accent-soft ring-2 ring-accent' : 'bg-card ring-line hover:ring-ink/30'
                  )}
                >
                  <input type="radio" name="candidate" className="size-5 accent-[#2f5bff]" checked={choice === candidate} onChange={() => { setChoice(candidate); setConfirming(false); }} />
                  {candidate}
                </label>
              ))}
            </fieldset>
            {!confirming ? (
              <Button className="w-full" disabled={!choice} onClick={() => setConfirming(true)}>
                Review my vote
              </Button>
            ) : (
              <div className="rounded-2xl bg-paper p-5 ring-1 ring-line">
                <p className="text-sm text-muted">You’re voting for</p>
                <p className="mt-1 font-display text-xl font-bold">{choice}</p>
                <div className="mt-4 flex flex-col gap-3 sm:flex-row">
                  <Button loading={action.busy} onClick={cast} className="flex-1">
                    <Lock className="size-4" aria-hidden /> Confirm and cast vote
                  </Button>
                  <Button variant="secondary" disabled={action.busy} onClick={() => setConfirming(false)}>
                    Go back
                  </Button>
                </div>
                {action.busy && <p className="mt-3 text-sm text-muted">Recording your vote on Solana. This can take a few seconds…</p>}
              </div>
            )}
          </div>
        )}

        <Feedback error={action.error} notice={action.notice} />
        {action.error && step === 'choose' && (
          <Button variant="ghost" onClick={restart} className="w-full">
            Start again with a new code
          </Button>
        )}
        {demoMode && step === 'email' && <Alert tone="warning">Demo mode: not real email delivery. Your code will be shown on screen.</Alert>}
      </div>
    );
  }

  return (
    <Container className="max-w-2xl py-12 sm:py-16">
      <div className="text-center">
        {election && state === 'ready' && <StatusPill status={election.status} />}
        <h1 className="mt-4 text-4xl font-bold sm:text-5xl">{election && state === 'ready' ? election.name : 'Cast your vote'}</h1>
        {election && state === 'ready' && election.status === 'open' && (
          <p className="mt-3 text-muted">{election.eligibleVoterCount} eligible voters · {election.candidates.length} candidates</p>
        )}
      </div>
      <Card className="mt-10 p-6 sm:p-10">{body}</Card>
      {!practice && (
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3 rounded-2xl bg-card/60 px-5 py-4 text-center text-sm ring-1 ring-line">
          <span className="text-muted">Not on a voter list? See exactly how it works with a practice code.</span>
          <Button variant="secondary" className="px-3 py-2 text-sm" onClick={() => setPractice(true)}>Try a practice vote</Button>
        </div>
      )}
      <p className="mt-6 flex items-center justify-center gap-2 text-center text-sm text-muted">
        <ShieldCheck className="size-4 text-mint" aria-hidden /> Your email is never published. The ledger only shows token accounts.
      </p>
    </Container>
  );
}
