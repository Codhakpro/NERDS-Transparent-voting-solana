import { AlertTriangle, ArrowRight, BadgeCheck, Coins, Eye, FileSpreadsheet, Gauge, KeyRound, Lock, Mail, ScrollText, Vote as VoteIcon, Wallet } from 'lucide-react';
import { LedgerVisual } from '../components/LedgerVisual';
import { LiveSnapshot } from '../components/LiveSnapshot';
import { ButtonLink, Card, Container, Eyebrow, SectionHeading, StatusPill } from '../components/ui';
import { useCurrentElection, useDocumentTitle } from '../lib/hooks';
import { Link } from '../lib/router';

/** Small pill above the headline that links to the real current election, if any. */
function CurrentElectionBanner() {
  const { election, state } = useCurrentElection(15000);
  if (state !== 'ready' || !election) return null;
  const cta =
    election.status === 'open'
      ? { to: '/vote', label: 'Vote now' }
      : { to: '/results', label: election.status === 'closed' ? 'See final results' : 'Follow the election' };
  return (
    <Link
      to={cta.to}
      className="rise group inline-flex max-w-full items-center gap-3 rounded-full bg-card py-1.5 pl-1.5 pr-4 text-sm ring-1 ring-line transition hover:ring-ink/25"
    >
      <StatusPill status={election.status} />
      <span className="truncate font-medium">{election.name}</span>
      <span className="flex shrink-0 items-center gap-1 font-semibold text-accent">
        {cta.label} <ArrowRight className="size-4 transition group-hover:translate-x-0.5" aria-hidden />
      </span>
    </Link>
  );
}

const steps = [
  { Icon: FileSpreadsheet, title: 'Upload the voter list', text: 'The organiser adds candidates and a CSV of eligible emails. Emails are stored only as keyed hashes.' },
  { Icon: Lock, title: 'Lock the supply', text: 'One SPL token is minted per eligible voter, then minting is permanently switched off on Solana.' },
  { Icon: Mail, title: 'Verify and vote', text: 'Voters confirm their email with a one-time code and choose a candidate. No wallet or crypto needed.' },
  { Icon: Eye, title: 'Anyone checks the count', text: 'Each vote moves one token to a candidate account. Balances are public on the Solana Explorer.' },
];

const whySolana = [
  { Icon: Coins, title: 'SPL Token program', text: 'Each eligible voter gets exactly one 0-decimal token. Voting transfers it, so a second vote has nothing to spend.' },
  { Icon: KeyRound, title: 'Mint authority revoked', text: 'After the list is locked, the mint authority is set to none. Total supply equals eligible voters, permanently.' },
  { Icon: ScrollText, title: 'Memo audit log', text: 'Election created, list locked and voting closed are each written to the ledger as public Memo records.' },
  { Icon: Gauge, title: 'Fast and cheap', text: 'Votes confirm in seconds for a fraction of a cent, so the platform can pay every fee for voters.' },
];

const limits = [
  ['Devnet prototype only', 'Verivote runs on Solana devnet with test tokens. It has not had a security review.'],
  ['The backend relayer is a trust point', 'The server derives and controls each voter’s token account and submits votes. What it can’t do is create extra votes: the fixed on-chain supply caps it.'],
  ['Votes are pseudonymous, not secret', 'The public sees token accounts, never emails. Whoever holds the backend secret can link an email to its account. There is no zero-knowledge privacy.'],
  ['Not for official or high-stakes elections', 'It doesn’t prevent coercion or vote-buying, and it can’t make an unfair voter list fair.'],
];

const faqs = [
  ['Do voters need a crypto wallet?', 'No. Voters only need the email address on the voter list. The platform holds a token account for each voter and pays every network fee.'],
  ['Can the organiser add votes later?', 'No. After the list is locked, minting is permanently disabled on Solana. Anyone can check that the supply equals the number of eligible voters.'],
  ['Is my vote anonymous?', 'It is pseudonymous. The public sees token accounts, never emails, but the backend operator can link the two. See Honest limits above.'],
  ['Can I vote twice?', 'No. Your single token moves to your chosen candidate when you vote. There is nothing left to spend.'],
  ['What does it cost?', 'Small elections are free while we pilot. Larger ones are priced per voter in SOL. See the pricing calculator.'],
];

export default function Home() {
  useDocumentTitle('');
  return (
    <>
      {/* Hero */}
      <section className="relative overflow-hidden">
        <div className="hero-glow absolute inset-0" aria-hidden />
        <div className="grid-bg absolute inset-0 [mask-image:radial-gradient(ellipse_at_top,black_30%,transparent_75%)]" aria-hidden />
        <Container className="relative grid items-center gap-12 pb-20 pt-12 sm:pt-16 lg:grid-cols-[1.05fr_1fr] lg:pb-28 lg:pt-24">
          <div>
            <CurrentElectionBanner />
            <h1 className="rise mt-6 text-[2.5rem] font-extrabold leading-[1.04] sm:text-6xl" style={{ ['--delay' as string]: '.05s' }}>
              Don’t just trust the results. <span className="bg-gradient-to-r from-accent to-mint bg-clip-text text-transparent">Verify them.</span>
            </h1>
            <p className="rise mt-6 max-w-xl text-lg leading-relaxed text-muted sm:text-xl" style={{ ['--delay' as string]: '.12s' }}>
              Verivote runs school and organisation elections on Solana. Every eligible voter gets one token, every vote is a public transfer, and anyone can check the count.
            </p>
            <div className="rise mt-9 flex flex-wrap gap-3" style={{ ['--delay' as string]: '.2s' }}>
              <ButtonLink to="/vote">
                <VoteIcon className="size-4" aria-hidden /> Cast your vote
              </ButtonLink>
              <ButtonLink to="/results" variant="secondary">
                Verify live results <ArrowRight className="size-4" aria-hidden />
              </ButtonLink>
            </div>
            <ul className="rise mt-10 flex flex-wrap gap-x-6 gap-y-2 text-sm text-muted" style={{ ['--delay' as string]: '.28s' }}>
              {['No wallet needed', 'Fixed token supply', 'Public Explorer links'].map((item) => (
                <li key={item} className="flex items-center gap-2">
                  <BadgeCheck className="size-4 text-mint" aria-hidden /> {item}
                </li>
              ))}
            </ul>
          </div>
          <div className="rise" style={{ ['--delay' as string]: '.15s' }}>
            <LedgerVisual />
          </div>
        </Container>
      </section>

      {/* Problem */}
      <section className="border-y border-line bg-card">
        <Container className="grid gap-10 py-20 md:grid-cols-[1fr_1.3fr] md:gap-16">
          <SectionHeading eyebrow="The problem" title="Results people can’t check are results people don’t trust." />
          <div className="space-y-5 text-lg leading-relaxed text-muted">
            <p>Ballots are counted behind closed doors. A winner is announced and nobody can check the numbers. Voter lists quietly change, and a few extra votes go unnoticed.</p>
            <p>
              <span className="font-semibold text-ink">Verivote puts the count in the open.</span> The number of eligible voters, every vote and the final tally live on a public ledger, and the number of votes can never exceed the number of voters.
            </p>
          </div>
        </Container>
      </section>

      {/* How it works */}
      <section id="how" className="py-24">
        <Container>
          <SectionHeading eyebrow="How it works" title="From voter list to verified result in four steps." center />
          <ol className="mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {steps.map(({ Icon, title, text }, index) => (
              <li key={title}>
                <Card className="h-full p-6 transition hover:-translate-y-0.5 hover:shadow-lg">
                  <div className="flex items-center justify-between">
                    <span className="grid size-11 place-items-center rounded-xl bg-accent-soft text-accent">
                      <Icon className="size-5" aria-hidden />
                    </span>
                    <span className="font-mono text-sm text-muted">0{index + 1}</span>
                  </div>
                  <h3 className="mt-6 text-lg font-bold">{title}</h3>
                  <p className="mt-2 leading-relaxed text-muted">{text}</p>
                </Card>
              </li>
            ))}
          </ol>
          <div className="mt-10 flex flex-wrap justify-center gap-3">
            <ButtonLink to="/vote">
              <Wallet className="size-4" aria-hidden /> Vote: no wallet required
            </ButtonLink>
            <ButtonLink to="/how-it-works" variant="secondary">Full walkthrough</ButtonLink>
          </div>
        </Container>
      </section>

      {/* Live verification (real data from the API) */}
      <section className="border-y border-line bg-card py-24">
        <Container className="grid gap-12 lg:grid-cols-[1fr_1.3fr] lg:items-center">
          <SectionHeading
            eyebrow="Live verification"
            title="Real numbers, straight from Solana devnet."
            lead="These figures come from the backend’s on-chain checks, refreshed every few seconds. Every one links to the Solana Explorer so you can confirm it yourself."
          />
          <LiveSnapshot />
        </Container>
      </section>

      {/* Why Solana */}
      <section className="bg-night py-24 text-white">
        <Container>
          <div className="grid gap-12 lg:grid-cols-[1fr_1.6fr]">
            <div>
              <Eyebrow className="text-[#9db1ff]">Why Solana</Eyebrow>
              <h2 className="mt-3 text-3xl font-bold leading-tight sm:text-4xl">Rules the ledger enforces, not promises.</h2>
              <p className="mt-4 text-lg leading-relaxed text-white/65">
                Verivote uses Solana’s standard SPL Token and Memo programs. There’s no custom on-chain code to audit, just public accounts anyone can read.
              </p>
            </div>
            <dl className="grid gap-5 sm:grid-cols-2">
              {whySolana.map(({ Icon, title, text }) => (
                <div key={title} className="rounded-2xl bg-white/[0.06] p-6 ring-1 ring-white/10 backdrop-blur transition hover:bg-white/[0.09]">
                  <Icon className="size-6 text-[#9db1ff]" aria-hidden />
                  <dt className="mt-4 font-display text-lg font-bold">{title}</dt>
                  <dd className="mt-2 leading-relaxed text-white/70">{text}</dd>
                </div>
              ))}
            </dl>
          </div>
        </Container>
      </section>

      {/* Honest limits */}
      <section id="limits" className="scroll-mt-20 py-24">
        <Container>
          <SectionHeading eyebrow="Honest limits" title="What Verivote doesn’t guarantee." lead="Trust comes from being clear about the weak spots, too." />
          <div className="mt-12 grid gap-5 md:grid-cols-2">
            {limits.map(([title, text]) => (
              <Card key={title} className="flex gap-4 p-6">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-amber-soft text-amber">
                  <AlertTriangle className="size-5" aria-hidden />
                </span>
                <div>
                  <h3 className="font-bold">{title}</h3>
                  <p className="mt-1.5 leading-relaxed text-muted">{text}</p>
                </div>
              </Card>
            ))}
          </div>
        </Container>
      </section>

      {/* FAQ */}
      <section className="border-t border-line bg-card py-24">
        <Container className="grid gap-12 lg:grid-cols-[1fr_1.6fr]">
          <SectionHeading eyebrow="FAQ" title="Questions voters and organisers ask." />
          <div className="divide-y divide-line rounded-2xl ring-1 ring-line">
            {faqs.map(([q, a]) => (
              <details key={q} className="group px-6 py-5 [&_summary::-webkit-details-marker]:hidden">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-semibold">
                  {q}
                  <span className="grid size-7 shrink-0 place-items-center rounded-full bg-paper text-lg leading-none transition group-open:rotate-45" aria-hidden>
                    +
                  </span>
                </summary>
                <p className="mt-3 leading-relaxed text-muted">{a}</p>
              </details>
            ))}
          </div>
        </Container>
      </section>

      {/* Call to action */}
      <section className="pt-24">
        <Container>
          <div className="relative overflow-hidden rounded-3xl bg-[#2f5bff] px-6 py-14 text-center text-white sm:px-12 sm:py-20">
            <div className="grid-bg absolute inset-0 opacity-40 [mask-image:radial-gradient(ellipse,black,transparent_70%)]" aria-hidden />
            <div className="relative">
              <h2 className="mx-auto max-w-2xl text-3xl font-bold leading-tight sm:text-4xl">Running a student union, club or society election?</h2>
              <p className="mx-auto mt-4 max-w-xl text-lg text-white/85">See your price in seconds. Elections with up to 25 voters are free while we pilot.</p>
              <div className="mt-8 flex flex-wrap justify-center gap-3">
                <ButtonLink to="/organizations#pricing" variant="light">
                  See pricing <ArrowRight className="size-4" aria-hidden />
                </ButtonLink>
                <ButtonLink to="/results" variant="glass">
                  See a live tally
                </ButtonLink>
              </div>
            </div>
          </div>
        </Container>
      </section>
    </>
  );
}
