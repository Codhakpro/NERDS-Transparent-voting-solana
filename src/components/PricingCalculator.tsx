/*
 * Pricing calculator (draft prices). The price updates instantly from the
 * number of voters. Nothing is charged on this page: the organiser requests
 * the plan and pays in SOL after we confirm the election details.
 *
 * Network costs are shown for transparency. Each voter and candidate needs a
 * token account on Solana, which locks up about 0.00204 SOL of "rent". The
 * mint account and transaction fees are tiny by comparison.
 */
import { useMemo, useState } from 'react';
import { Check, Copy, Mail } from 'lucide-react';
import { Button, Card, cx, inputClass } from './ui';

// ---- Draft pricing. Change these numbers to change the whole calculator. ----
export const PRICING = {
  freeVoters: 25, // pilot: elections up to this size are free
  setupFee: 0.05, // SOL, one-off per election
  perVoter: 0.003, // SOL per voter for the first `tierBreak` voters
  tierBreak: 1000,
  perVoterAfter: 0.0025, // SOL per voter above `tierBreak`
  maxVoters: 10000, // above this, contact us
};
// Solana devnet/mainnet costs (approximate).
const TOKEN_ACCOUNT_RENT = 0.00203928; // SOL, one SPL token account (165 bytes)
const MINT_RENT = 0.0014616; // SOL, one SPL mint account (82 bytes)
const TX_FEE = 0.000005; // SOL, one signature

const presets = [50, 300, 1000, 5000];
const sol = (n: number) => `${n.toLocaleString(undefined, { minimumFractionDigits: n < 1 ? 3 : 2, maximumFractionDigits: n < 1 ? 4 : 2 })} SOL`;

export function quote(voters: number, candidates: number) {
  const free = voters <= PRICING.freeVoters;
  const base = Math.min(voters, PRICING.tierBreak) * PRICING.perVoter;
  const extra = Math.max(0, voters - PRICING.tierBreak) * PRICING.perVoterAfter;
  const total = free ? 0 : PRICING.setupFee + base + extra;
  // Rent for every voter + candidate account, the mint, and roughly one fee per account setup and per vote.
  const network = (voters + candidates) * TOKEN_ACCOUNT_RENT + MINT_RENT + (voters * 2 + candidates + 4) * TX_FEE;
  return { free, base, extra, total, network, perVoterEffective: voters ? total / voters : 0 };
}

export function PricingCalculator({ contactEmail }: { contactEmail: string }) {
  const [voters, setVoters] = useState(300);
  const [candidates, setCandidates] = useState(3);
  const [copied, setCopied] = useState(false);
  const tooMany = voters > PRICING.maxVoters;
  const q = useMemo(() => quote(voters, candidates), [voters, candidates]);

  const summary = [
    'Verivote election quote (draft pricing)',
    `Voters: ${voters.toLocaleString()}`,
    `Candidates: ${candidates}`,
    q.free ? 'Price: Free (pilot)' : `Price: ${sol(q.total)}`,
    `Estimated Solana network cost covered by Verivote: ${sol(q.network)}`,
  ].join('\n');

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(summary);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard blocked */
    }
  };

  const setVoterCount = (value: number) => setVoters(Math.max(1, Math.min(50000, Math.round(value) || 1)));

  return (
    <Card className="overflow-hidden">
      <div className="grid lg:grid-cols-[1.25fr_1fr]">
        {/* Inputs */}
        <div className="p-6 sm:p-8">
          <div className="flex items-end justify-between gap-4">
            <label htmlFor="voters" className="text-sm font-semibold">Number of eligible voters</label>
            <input
              type="number"
              min={1}
              max={50000}
              value={voters}
              onChange={(e) => setVoterCount(Number(e.target.value))}
              className={cx(inputClass, 'w-32 py-2 text-right font-display text-lg font-bold')}
              aria-label="Number of eligible voters"
            />
          </div>
          <input
            id="voters"
            type="range"
            min={1}
            max={PRICING.maxVoters}
            step={1}
            value={Math.min(voters, PRICING.maxVoters)}
            onChange={(e) => setVoterCount(Number(e.target.value))}
            className="mt-5 w-full accent-[var(--color-accent)]"
          />
          <div className="mt-4 flex flex-wrap gap-2">
            {presets.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setVoters(p)}
                className={cx('rounded-full px-3.5 py-1.5 text-sm font-medium ring-1 transition', voters === p ? 'bg-ink text-on-ink ring-ink' : 'ring-line hover:ring-ink/30')}
              >
                {p.toLocaleString()} voters
              </button>
            ))}
          </div>

          <div className="mt-8 flex items-center justify-between gap-4">
            <label htmlFor="candidates" className="text-sm font-semibold">Candidates</label>
            <div className="flex items-center gap-2">
              <button type="button" className="grid size-9 place-items-center rounded-lg ring-1 ring-line hover:bg-ink/5" onClick={() => setCandidates((c) => Math.max(2, c - 1))} aria-label="Fewer candidates">−</button>
              <output id="candidates" className="w-8 text-center font-display text-lg font-bold">{candidates}</output>
              <button type="button" className="grid size-9 place-items-center rounded-lg ring-1 ring-line hover:bg-ink/5" onClick={() => setCandidates((c) => Math.min(20, c + 1))} aria-label="More candidates">+</button>
            </div>
          </div>

          <div className="mt-8 rounded-xl bg-paper p-4 text-sm leading-relaxed text-muted">
            <p className="font-semibold text-ink">How the price is set</p>
            <ul className="mt-2 space-y-1">
              <li>Up to {PRICING.freeVoters} voters: free during the pilot</li>
              <li>{sol(PRICING.setupFee)} setup + {sol(PRICING.perVoter)} per voter</li>
              <li>{sol(PRICING.perVoterAfter)} per voter beyond {PRICING.tierBreak.toLocaleString()}</li>
            </ul>
          </div>
        </div>

        {/* Quote */}
        <div className="flex flex-col bg-night p-6 text-white sm:p-8" aria-live="polite">
          <p className="text-sm font-medium text-white/60">Your estimated price</p>
          {tooMany ? (
            <>
              <p className="mt-2 font-display text-4xl font-bold">Custom</p>
              <p className="mt-2 text-white/70">Elections over {PRICING.maxVoters.toLocaleString()} voters need a custom setup. Get in touch.</p>
            </>
          ) : (
            <>
              <p className="mt-2 font-display text-5xl font-bold tracking-tight">{q.free ? 'Free' : sol(q.total)}</p>
              <p className="mt-2 text-white/60">{q.free ? 'Pilot plan' : `≈ ${sol(q.perVoterEffective)} per voter · paid in SOL`}</p>
              <dl className="mt-8 space-y-3 text-sm">
                {!q.free && (
                  <>
                    <div className="flex justify-between gap-4"><dt className="text-white/60">Setup fee</dt><dd>{sol(PRICING.setupFee)}</dd></div>
                    <div className="flex justify-between gap-4"><dt className="text-white/60">{Math.min(voters, PRICING.tierBreak).toLocaleString()} × {PRICING.perVoter} SOL</dt><dd>{sol(q.base)}</dd></div>
                    {q.extra > 0 && <div className="flex justify-between gap-4"><dt className="text-white/60">{(voters - PRICING.tierBreak).toLocaleString()} × {PRICING.perVoterAfter} SOL</dt><dd>{sol(q.extra)}</dd></div>}
                  </>
                )}
                <div className="flex justify-between gap-4 border-t border-white/10 pt-3">
                  <dt className="text-white/60">Solana network cost we cover (est.)</dt>
                  <dd>{sol(q.network)}</dd>
                </div>
              </dl>
            </>
          )}
          <ul className="mt-8 space-y-2 text-sm text-white/75">
            {['One token per voter, minting disabled', 'All voter network fees paid', 'Live results page + Memo audit log'].map((f) => (
              <li key={f} className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-[#3ddc97]" aria-hidden /> {f}</li>
            ))}
          </ul>
          <div className="mt-auto pt-8">
            <a
              href={`mailto:${contactEmail}?subject=${encodeURIComponent(`Verivote quote: ${voters} voters`)}&body=${encodeURIComponent(`${summary}\n\nOrganisation:\nPreferred election dates:\n`)}`}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-white px-5 py-3 font-semibold text-[#0b1626] hover:bg-white/90"
            >
              <Mail className="size-4" aria-hidden /> Request this plan
            </a>
            <Button variant="glass" onClick={copy} className="mt-3 w-full">
              {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />} {copied ? 'Quote copied' : 'Copy quote'}
            </Button>
            <p className="mt-3 text-center text-xs text-white/50">Draft pricing. Nothing is charged here; you pay in SOL after we confirm your election. Send requests to {contactEmail}.</p>
          </div>
        </div>
      </div>
    </Card>
  );
}
