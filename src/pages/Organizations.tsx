import { ArrowRight, BarChart3, Clock, FileSpreadsheet, Lock, Mail, ShieldCheck, Wallet } from 'lucide-react';
import { PricingCalculator } from '../components/PricingCalculator';
import { ButtonLink, Card, Container, PageHeader, SectionHeading } from '../components/ui';
import { useDocumentTitle } from '../lib/hooks';

const CONTACT_EMAIL = 'codhakpro@gmail.com';

const features = [
  { Icon: FileSpreadsheet, title: 'Bring your own voter list', text: 'Upload a simple CSV of emails. We hash each one; nothing identifiable is stored or published.' },
  { Icon: Wallet, title: 'No wallets, no crypto', text: 'Voters use their email and a one-time code. The platform pays every network fee.' },
  { Icon: Lock, title: 'Locked on Solana', text: 'One token per voter, then minting is switched off for good. Nobody can stuff the box.' },
  { Icon: BarChart3, title: 'Live, verifiable tally', text: 'A public results page everyone can watch, with links to check every number on-chain.' },
  { Icon: Clock, title: 'Ready in an afternoon', text: 'Set up candidates, upload voters and open voting in minutes, not weeks.' },
  { Icon: ShieldCheck, title: 'Honest about limits', text: 'We publish what the system does and doesn’t guarantee, so your members know exactly what they’re trusting.' },
];

const plan = [
  ['Tell us about your election', 'Your organisation, expected number of voters and preferred dates.'],
  ['We set up your console', 'You receive secure access to the organiser console.'],
  ['Upload, lock, vote', 'Add candidates, upload the voter list, lock it on Solana and share the voting link.'],
  ['Close and publish', 'Close voting when you’re done. The verified result stays public.'],
];

export default function Organizations() {
  useDocumentTitle('For organisations');
  return (
    <>
      <PageHeader
        eyebrow="For organisations"
        title="Run an election your members believe in."
        lead="Give your student union, club or association a result nobody has to take on faith. Every vote is a public record, and the count belongs to everyone."
        aside={
          <div className="flex flex-wrap gap-3">
            <a href="#pricing" onClick={(e) => { e.preventDefault(); document.getElementById('pricing')?.scrollIntoView({ behavior: 'smooth' }); }} className="inline-flex items-center gap-2 rounded-xl bg-ink px-5 py-3 font-semibold text-on-ink hover:bg-ink-soft">
              See pricing <ArrowRight className="size-4" aria-hidden />
            </a>
            <ButtonLink to="/admin" variant="secondary">Organiser console</ButtonLink>
          </div>
        }
      />

      <Container className="py-20">
        <SectionHeading eyebrow="What you get" title="Everything you need for a credible election." />
        <div className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {features.map(({ Icon, title, text }) => (
            <Card key={title} className="p-6">
              <span className="grid size-11 place-items-center rounded-xl bg-accent-soft text-accent">
                <Icon className="size-5" aria-hidden />
              </span>
              <h3 className="mt-5 text-lg font-bold">{title}</h3>
              <p className="mt-2 leading-relaxed text-muted">{text}</p>
            </Card>
          ))}
        </div>
      </Container>

      <section id="pricing" className="scroll-mt-20 border-y border-line bg-card py-20">
        <Container>
          <SectionHeading
            eyebrow="Pricing"
            title="Priced by the number of voters, paid in SOL."
            lead="Move the slider to see your price. Small elections are free while we pilot. Every plan includes all Solana network fees for your voters."
          />
          <div className="mt-12">
            <PricingCalculator contactEmail={CONTACT_EMAIL} />
          </div>
        </Container>
      </section>

      <section className="py-20">
        <Container className="grid gap-12 lg:grid-cols-2">
          <SectionHeading eyebrow="Getting started" title="From first email to final result." />
          <ol className="space-y-6">
            {plan.map(([title, text], i) => (
              <li key={title} className="flex gap-5">
                <span className="font-display text-3xl font-extrabold text-accent/30">0{i + 1}</span>
                <div className="border-b border-line pb-6">
                  <p className="text-lg font-bold">{title}</p>
                  <p className="mt-1 leading-relaxed text-muted">{text}</p>
                </div>
              </li>
            ))}
          </ol>
        </Container>
      </section>

      <section id="contact" className="scroll-mt-20 pt-20">
        <Container>
          <div className="grid gap-8 rounded-3xl bg-night p-8 text-white sm:p-12 lg:grid-cols-[1.4fr_1fr] lg:items-center">
            <div>
              <h2 className="text-3xl font-bold leading-tight sm:text-4xl">We’re onboarding our first organisations.</h2>
              <p className="mt-4 max-w-xl text-lg text-white/70">
                Email us with your organisation’s name, how many voters you expect and when you’d like to hold the election. We’ll get back to you within two working days.
              </p>
            </div>
            <div className="rounded-2xl bg-white/[0.07] p-6 ring-1 ring-white/10">
              <p className="text-sm text-white/60">Write to us at</p>
              <p className="mt-1 flex items-center gap-2 break-all font-display text-xl font-bold">
                <Mail className="size-5 shrink-0" aria-hidden /> {CONTACT_EMAIL}
              </p>
              <a
                href={`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent('Run an election with Verivote')}&body=${encodeURIComponent('Organisation:\nExpected number of voters:\nPreferred election dates:\n')}`}
                className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-white px-5 py-3 font-semibold text-[#0b1626] hover:bg-white/90"
              >
                Open in your email app
              </a>
            </div>
          </div>
          <p className="mt-6 text-center text-sm text-muted">Verivote is a prototype on Solana devnet. Designed for low-stakes organisational elections, not official or high-stakes ones.</p>
        </Container>
      </section>
    </>
  );
}
