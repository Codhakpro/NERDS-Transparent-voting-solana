import { Check, X } from 'lucide-react';
import { ButtonLink, Card, Container, PageHeader, SectionHeading } from '../components/ui';
import { useDocumentTitle } from '../lib/hooks';

const lifecycle = [
  ['Create', 'The organiser names the election and lists 2–20 candidates. An “election created” Memo record is written to Solana.'],
  ['Register', 'A CSV of eligible emails is uploaded. Each email is turned into a keyed hash; the raw address is never stored.'],
  ['Lock', 'The backend creates a 0-decimal SPL token on Solana, a token account for each candidate and voter, mints exactly one token per voter, then permanently disables minting. A “voter list locked” Memo record follows.'],
  ['Vote', 'A voter confirms their email with a one-time code and picks a candidate. Their single token moves to that candidate’s account. The platform pays the fee.'],
  ['Close', 'The organiser closes voting and a “voting closed” Memo record is written. The final balances stay on Solana for anyone to inspect.'],
];

const does = [
  'Caps total votes at the number of eligible voters',
  'Makes double voting impossible: each voter holds exactly one token',
  'Prevents anyone from minting extra votes after the list is locked',
  'Publishes a tally anyone can recompute from the ledger',
  'Keeps raw email addresses off the ledger and out of storage',
];
const doesNot = [
  'Run anywhere but Solana devnet. This is a prototype with test tokens and no security review',
  'Remove the backend relayer as a trust point. It derives and controls voter token accounts and submits votes, though the fixed on-chain supply caps how many votes can exist',
  'Keep votes secret. They are pseudonymous on-chain, not zero-knowledge: whoever holds the backend secret can link an email to its account',
  'Stop coercion or vote-buying, or make an unfair voter list fair',
  'Suit official, legally binding or other high-stakes elections',
]

const verifySteps = [
  ['Open the token mint', 'From the Results page, open the mint link on Solana Explorer.'],
  ['Check the supply', 'The supply should equal the number of eligible voters, and the decimals should be 0.'],
  ['Check the mint authority', 'It should be empty (disabled). That proves no tokens can be created after the list was locked.'],
  ['Check each candidate', 'Open each candidate’s token account. Its balance is that candidate’s vote count.'],
  ['Check your own vote', 'Open the transaction link from your receipt. It shows one token moving to a candidate account.'],
  ['Read the audit log', 'Open the Memo records on the Results page. Each shows when the election was created, locked and closed.'],
];

export default function HowItWorks() {
  useDocumentTitle('How it works');

  return (
    <>
      <PageHeader
        eyebrow="How it works"
        title="A count you can check, explained."
        lead="Verivote turns each eligible voter into exactly one token on Solana. Voting moves that token to a candidate. The tally is simply each candidate’s balance."
      />

      <Container className="py-20">
        <SectionHeading eyebrow="Lifecycle" title="The five stages of an election" />
        <ol className="relative mt-12 space-y-4 border-l-2 border-line pl-8 sm:pl-10">
          {lifecycle.map(([title, text], i) => (
            <li key={title} className="relative">
              <span className="absolute -left-[3.05rem] top-5 grid size-9 place-items-center rounded-full bg-ink font-mono text-sm font-bold text-on-ink ring-4 ring-paper sm:-left-[3.55rem]">
                {i + 1}
              </span>
              <Card className="p-6">
                <h3 className="text-lg font-bold">{title}</h3>
                <p className="mt-1.5 leading-relaxed text-muted">{text}</p>
              </Card>
            </li>
          ))}
        </ol>
      </Container>

      <section id="limits" className="scroll-mt-20 border-y border-line bg-card py-20">
        <Container>
          <SectionHeading eyebrow="Guarantees & limits" title="What it guarantees, and what it doesn’t." lead="Trust comes from being clear about both." />
          <div className="mt-12 grid gap-6 md:grid-cols-2">
            <Card className="p-7">
              <h3 className="text-lg font-bold text-mint">It does</h3>
              <ul className="mt-5 space-y-3.5">
                {does.map((item) => (
                  <li key={item} className="flex gap-3 leading-relaxed">
                    <Check className="mt-1 size-4 shrink-0 text-mint" aria-hidden /> {item}
                  </li>
                ))}
              </ul>
            </Card>
            <Card className="p-7">
              <h3 className="text-lg font-bold text-danger">It does not</h3>
              <ul className="mt-5 space-y-3.5">
                {doesNot.map((item) => (
                  <li key={item} className="flex gap-3 leading-relaxed">
                    <X className="mt-1 size-4 shrink-0 text-danger" aria-hidden /> {item}
                  </li>
                ))}
              </ul>
            </Card>
          </div>
        </Container>
      </section>

      <section id="verify" className="scroll-mt-20 py-20">
        <Container className="grid gap-12 lg:grid-cols-[1fr_1.5fr]">
          <div>
            <SectionHeading eyebrow="Verify it yourself" title="Check the count in a few minutes." lead="You don’t need a wallet or any software, just a browser and the links on the Results page." />
            <ButtonLink to="/results" className="mt-8">Open the results</ButtonLink>
          </div>
          <ol className="space-y-3">
            {verifySteps.map(([title, text], i) => (
              <li key={title} className="flex gap-4 rounded-2xl bg-card p-5 ring-1 ring-line">
                <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent-soft font-mono text-sm font-bold text-accent">{i + 1}</span>
                <div>
                  <p className="font-semibold">{title}</p>
                  <p className="mt-1 leading-relaxed text-muted">{text}</p>
                </div>
              </li>
            ))}
          </ol>
        </Container>
      </section>
    </>
  );
}
