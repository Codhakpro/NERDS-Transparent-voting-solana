/*
 * Practice vote for /vote. Lets anyone try the voter flow (email, one-time code,
 * choose, receipt) without being on a voter list. The code is random, made in the
 * browser, and shown in a preview of the real code email. Nothing is sent to the
 * backend, to an inbox or to Solana, and nothing is stored (gone on reload).
 */
import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, CheckCircle2, FlaskConical, Inbox, Lock, Mail, RotateCcw, X } from 'lucide-react';
import { Alert, Button, Field, inputClass, cx } from './ui';

const CODE_LIFETIME_S = 5 * 60;
const MAX_ATTEMPTS = 5;
const practiceCandidates = ['Ada', 'Grace', 'Linus'];
const practiceElection = 'Practice Election';

const randomCode = () => {
  const n = new Uint32Array(1);
  crypto.getRandomValues(n);
  return String(100_000 + (n[0] % 900_000));
};
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const fakeSignature = () => Array.from(crypto.getRandomValues(new Uint8Array(87)), (b) => B58[b % B58.length]).join('');

type Step = 'email' | 'code' | 'choose' | 'done';

/** A preview of the real code email, so testers see exactly what voters receive. */
function EmailPreview({ to, code, secondsLeft }: { to: string; code: string; secondsLeft: number }) {
  const mm = Math.floor(secondsLeft / 60);
  const ss = String(secondsLeft % 60).padStart(2, '0');
  return (
    <div className="overflow-hidden rounded-2xl ring-1 ring-line">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-paper px-4 py-2.5 text-xs text-muted">
        <Inbox className="size-4" aria-hidden />
        <span className="font-semibold text-ink">Practice inbox</span>
        <span className="min-w-0 truncate">To: {to}</span>
        <span className="ml-auto">{secondsLeft > 0 ? `Expires in ${mm}:${ss}` : 'Expired'}</span>
      </div>
      <div className="bg-[#eef1f7] p-3 sm:p-5">
        <div className="mx-auto max-w-md overflow-hidden rounded-xl bg-white text-[#0b1626] shadow-sm">
          <div className="bg-[#0b1626] px-5 py-4">
            <p className="font-display text-lg font-bold text-white">Veri<span className="text-[#7b96ff]">vote</span></p>
            <p className="text-[11px] text-[#97a3b6]">Transparent Voting on Solana</p>
          </div>
          <div className="px-5 py-5">
            <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#2f5bff]">Your voting code</p>
            <p className="mt-1 text-lg font-bold">{practiceElection}</p>
            <p className="mt-2 text-sm leading-relaxed text-[#4a5568]">You asked to vote in this election. Enter this code on the Verivote voting page to confirm it’s you.</p>
            <div className="mt-4 flex justify-center gap-1.5" aria-label={`Code ${code.split('').join(' ')}`}>
              {code.split('').map((d, i) => (
                <span key={i} className="grid h-12 w-10 place-items-center rounded-lg border border-[#dfe4f0] bg-[#f3f5fb] font-mono text-2xl font-bold">{d}</span>
              ))}
            </div>
            <p className="mt-3 text-center text-xs text-[#6b7686]">Expires in <strong className="text-[#0b1626]">5 minutes</strong> · works once</p>
            <p className="mt-4 text-xs leading-relaxed text-[#6b7686]">Never share this code. Verivote will never ask you for it by phone, chat or email.</p>
          </div>
        </div>
      </div>
    </div>
  );
}

export function VoteSimulation({ onExit }: { onExit: () => void }) {
  const [step, setStep] = useState<Step>('email');
  const [email, setEmail] = useState('');
  const [sentCode, setSentCode] = useState('');
  const [code, setCode] = useState('');
  const [expiresAt, setExpiresAt] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [attempts, setAttempts] = useState(0);
  const [choice, setChoice] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<{ at: Date; signature: string } | null>(null);

  useEffect(() => {
    if (step !== 'code') return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [step]);
  const secondsLeft = Math.max(0, Math.round((expiresAt - now) / 1000));

  const sendCode = (event?: FormEvent) => {
    event?.preventDefault();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setError('Enter a valid email address. Any made-up address works here.');
    setSentCode(randomCode());
    setExpiresAt(Date.now() + CODE_LIFETIME_S * 1000);
    setNow(Date.now());
    setAttempts(0);
    setCode('');
    setError('');
    setStep('code');
  };

  const verify = (event: FormEvent) => {
    event.preventDefault();
    if (secondsLeft <= 0) return setError('This code has expired. Request a new one.');
    if (attempts >= MAX_ATTEMPTS) return setError('Too many wrong attempts. Request a new code.');
    if (code !== sentCode) {
      setAttempts((a) => a + 1);
      return setError(`That code isn’t right. ${MAX_ATTEMPTS - attempts - 1} attempt${MAX_ATTEMPTS - attempts - 1 === 1 ? '' : 's'} left.`);
    }
    setSentCode(''); // single use
    setCode('');
    setError('');
    setStep('choose');
  };

  const cast = async () => {
    setBusy(true);
    await new Promise((r) => setTimeout(r, 1200));
    setBusy(false);
    setReceipt({ at: new Date(), signature: fakeSignature() });
    setStep('done');
  };

  const restart = () => {
    setStep('email');
    setSentCode('');
    setCode('');
    setChoice('');
    setConfirming(false);
    setError('');
    setReceipt(null);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start gap-3">
        <Alert tone="warning" className="flex-1">
          <strong>Practice vote: nothing is sent.</strong> No email goes out and nothing reaches Solana. The code below is random and only exists in this page.
        </Alert>
        <Button variant="ghost" className="px-3 py-2 text-sm" onClick={onExit}>
          <X className="size-4" aria-hidden /> Exit practice
        </Button>
      </div>

      {step === 'email' && (
        <form onSubmit={sendCode} className="space-y-5">
          <div className="flex items-center gap-3">
            <span className="grid size-10 place-items-center rounded-xl bg-amber-soft text-amber"><FlaskConical className="size-5" aria-hidden /></span>
            <div>
              <h2 className="text-2xl font-bold">Try the voter flow</h2>
              <p className="text-sm text-muted">Use any email, real or made up.</p>
            </div>
          </div>
          <Field label="Email address">
            <input className={inputClass} type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="practice@example.test" />
          </Field>
          <Button type="submit" className="w-full"><Mail className="size-4" aria-hidden /> Send me a practice code</Button>
        </form>
      )}

      {step === 'code' && (
        <form onSubmit={verify} className="space-y-5">
          <div>
            <h2 className="text-2xl font-bold">Enter your 6-digit code</h2>
            <p className="mt-2 text-muted">A real voter receives this email. Here it appears below; type the code in to continue.</p>
          </div>
          {sentCode ? <EmailPreview to={email} code={sentCode} secondsLeft={secondsLeft} /> : null}
          <Field label="Verification code">
            <input
              className={cx(inputClass, 'text-center font-mono text-2xl tracking-[0.5em]')}
              inputMode="numeric"
              maxLength={6}
              required
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              placeholder="••••••"
              aria-label="Practice verification code"
            />
          </Field>
          <div className="flex flex-col gap-3 sm:flex-row">
            <Button type="submit" className="flex-1">Verify</Button>
            <Button type="button" variant="secondary" onClick={() => sendCode()}><RotateCcw className="size-4" aria-hidden /> New code</Button>
            <Button type="button" variant="ghost" onClick={restart}><ArrowLeft className="size-4" aria-hidden /> Change email</Button>
          </div>
        </form>
      )}

      {step === 'choose' && (
        <div className="space-y-5">
          <div>
            <h2 className="text-2xl font-bold">Choose your candidate</h2>
            <p className="mt-2 text-muted">{practiceElection}. In a real election you can’t change your vote after you cast it.</p>
          </div>
          <fieldset className="space-y-3">
            <legend className="sr-only">Practice candidates</legend>
            {practiceCandidates.map((candidate) => (
              <label key={candidate} className={cx('flex cursor-pointer items-center gap-4 rounded-xl px-5 py-4 font-semibold ring-1 transition', choice === candidate ? 'bg-accent-soft ring-2 ring-accent' : 'bg-card ring-line hover:ring-ink/30')}>
                <input type="radio" name="practice-candidate" className="size-5 accent-[#2f5bff]" checked={choice === candidate} onChange={() => { setChoice(candidate); setConfirming(false); }} />
                {candidate}
              </label>
            ))}
          </fieldset>
          {!confirming ? (
            <Button className="w-full" disabled={!choice} onClick={() => setConfirming(true)}>Review my vote</Button>
          ) : (
            <div className="rounded-2xl bg-paper p-5 ring-1 ring-line">
              <p className="text-sm text-muted">You’re voting for</p>
              <p className="mt-1 font-display text-xl font-bold">{choice}</p>
              <div className="mt-4 flex flex-col gap-3 sm:flex-row">
                <Button loading={busy} onClick={cast} className="flex-1"><Lock className="size-4" aria-hidden /> Confirm and cast practice vote</Button>
                <Button variant="secondary" disabled={busy} onClick={() => setConfirming(false)}>Go back</Button>
              </div>
            </div>
          )}
        </div>
      )}

      {step === 'done' && receipt && (
        <div className="text-center">
          <span className="mx-auto grid size-16 place-items-center rounded-full bg-mint-soft text-mint"><CheckCircle2 className="size-8" aria-hidden /></span>
          <h2 className="mt-5 text-3xl font-bold">Practice vote complete</h2>
          <p className="mx-auto mt-3 max-w-md leading-relaxed text-muted">In a real election your single token would now move to your candidate on Solana, and you’d get a link to the transaction on the Solana Explorer.</p>
          <dl className="mx-auto mt-8 max-w-sm divide-y divide-line rounded-2xl bg-paper text-left text-sm ring-1 ring-line">
            <div className="flex justify-between gap-4 px-5 py-3"><dt className="text-muted">Recorded</dt><dd className="font-medium">{receipt.at.toLocaleTimeString()}</dd></div>
            <div className="flex justify-between gap-4 px-5 py-3"><dt className="text-muted">Transaction</dt><dd className="font-mono">{receipt.signature.slice(0, 6)}…{receipt.signature.slice(-6)} <span className="font-sans text-[10px] font-semibold uppercase text-amber">fake</span></dd></div>
          </dl>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <Button onClick={restart}><RotateCcw className="size-4" aria-hidden /> Practice again</Button>
            <Button variant="secondary" onClick={onExit}>Back to the real vote</Button>
          </div>
        </div>
      )}

      {error && <Alert tone="error">{error}</Alert>}
    </div>
  );
}
