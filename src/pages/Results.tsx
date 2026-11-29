import { Activity as ActivityIcon, CheckCircle2, Trophy } from 'lucide-react';
import { AuditTimeline, ExplorerChip, ProgressRing, RefreshBar, Sparkline, useActivity } from '../components/Verification';
import { Alert, ButtonLink, Card, Container, PageHeader, Spinner, StatusPill } from '../components/ui';
import { shortAddress, shorten } from '../lib/api';
import { useCurrentElection, useDocumentTitle, useResults } from '../lib/hooks';

// Fixed colours per candidate (by list position) so bars keep their colour as rankings change.
const barColors = ['var(--color-accent)', 'var(--color-mint)', 'var(--color-amber)', 'var(--color-danger)', '#8b5cf6', '#06b6d4'];

export default function Results() {
  const { election, state } = useCurrentElection();
  const { results, error, updatedAt, intervalMs } = useResults(election);
  const { events, history } = useActivity(results);
  useDocumentTitle(election ? `Results: ${election.name}` : 'Live results');

  const tallies = results?.results ?? [];
  const cast = tallies.reduce((sum, r) => sum + Number(r.votes), 0);
  const eligible = results?.eligibleVoterCount ?? election?.eligibleVoterCount ?? 0;
  const supply = Number(results?.totalSupply ?? 0);
  const turnout = eligible ? cast / eligible : 0;
  const sorted = [...tallies].sort((a, b) => Number(b.votes) - Number(a.votes));
  const topVotes = sorted[0] ? Number(sorted[0].votes) : 0;
  const leaders = sorted.filter((r) => Number(r.votes) === topVotes && topVotes > 0);
  const closed = election?.status === 'closed';
  const audit = election?.auditLog ?? [];

  return (
    <>
      <PageHeader
        eyebrow={closed ? 'Final results' : 'Live results'}
        title={election ? election.name : 'Live results'}
        lead="Every number on this page is read from Solana devnet and checked against the fixed token supply. Each one links to the Explorer so you can verify it yourself."
        aside={
          election && (
            <div className="flex flex-col items-start gap-3 md:items-end">
              <StatusPill status={election.status} />
              <RefreshBar updatedAt={updatedAt} intervalMs={intervalMs} />
            </div>
          )
        }
      />
      <Container className="py-12">
        {state === 'loading' && <Spinner label="Loading the election" />}
        {state === 'down' && <Alert tone="error">We can’t reach the voting service right now. Results will appear when it’s back.</Alert>}
        {state === 'none' && (
          <Card className="p-10 text-center">
            <h2 className="text-2xl font-bold">No election to show yet</h2>
            <p className="mt-2 text-muted">Results appear here as soon as an election’s voter list is locked.</p>
          </Card>
        )}
        {election && (election.status === 'draft' || election.status === 'locking') && (
          <div className="space-y-6">
            <Card className="p-10 text-center">
              <h2 className="text-2xl font-bold">{election.status === 'locking' ? 'Locking the voter list on Solana…' : 'The voter list isn’t locked yet'}</h2>
              <p className="mx-auto mt-2 max-w-lg text-muted">Results become available once one token per eligible voter is minted and minting is permanently disabled.</p>
            </Card>
            <Card className="p-6 sm:p-8">
              <h2 className="text-xl font-bold">On-chain audit log</h2>
              <div className="mt-5"><AuditTimeline entries={audit} /></div>
            </Card>
          </div>
        )}
        {election && !results && !error && (election.status === 'open' || election.status === 'closed') && <Spinner label="Verifying the tally on Solana" />}
        {error && !results && <Alert tone="error">{error}</Alert>}

        {results && (
          <div className="space-y-8">
            {error && <Alert tone="warning">Showing the last verified tally. The latest check failed: {error}</Alert>}

            {/* Live progress: turnout ring + key numbers + activity */}
            <div className="grid gap-6 lg:grid-cols-[auto_1fr_1fr]">
              <Card className="flex flex-col items-center justify-center p-6 sm:p-8">
                <ProgressRing value={turnout} label={`${Math.round(turnout * 100)}%`} sub="turnout" />
                <p className="mt-4 text-sm text-muted">
                  <span className="font-semibold text-ink">{cast.toLocaleString()}</span> of {eligible.toLocaleString()} voters
                </p>
              </Card>

              <Card className="p-6 sm:p-8">
                <h2 className="text-sm font-semibold text-muted">{closed ? 'Winner' : 'Currently leading'}</h2>
                <p className="mt-2 flex items-center gap-2 font-display text-3xl font-bold">
                  {closed && leaders.length === 1 && <Trophy className="size-7 text-amber" aria-hidden />}
                  {leaders.length === 1 ? leaders[0].candidate : leaders.length > 1 ? 'Tie' : 'No votes yet'}
                </p>
                {leaders.length > 1 && <p className="mt-1 text-sm text-muted">{leaders.map((l) => l.candidate).join(' & ')}</p>}
                <div className="mt-6 border-t border-line pt-5">
                  <p className="text-sm font-semibold text-muted">Votes observed while this page is open</p>
                  {history.length > 1 ? <Sparkline points={history} /> : <p className="mt-2 text-sm text-muted">The line appears when new votes arrive.</p>}
                </div>
              </Card>

              <Card className="p-6 sm:p-8">
                <h2 className="flex items-center gap-2 text-sm font-semibold text-muted">
                  <ActivityIcon className="size-4" aria-hidden /> Live activity
                </h2>
                {events.length === 0 ? (
                  <p className="mt-3 text-sm leading-relaxed text-muted">{closed ? 'Voting has closed. No new votes can arrive.' : 'Watching the ledger. New votes appear here as balances change.'}</p>
                ) : (
                  <ul className="mt-3 space-y-2.5" aria-live="polite">
                    {events.map((e) => (
                      <li key={e.id} className="rise flex items-center justify-between gap-3 rounded-lg bg-paper px-3 py-2 text-sm">
                        <span>
                          <span className="font-semibold text-mint">+{e.delta}</span> for <span className="font-semibold">{e.candidate}</span>
                        </span>
                        <span className="font-mono text-xs text-muted">{e.at.toLocaleTimeString()}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </div>

            <div className="grid gap-8 lg:grid-cols-[1.6fr_1fr]">
              {/* Tally */}
              <Card className="p-6 sm:p-8">
                <h2 className="text-xl font-bold">Tally by candidate</h2>
                <p className="mt-1 text-sm text-muted">Each tally is the token balance of that candidate’s account on Solana.</p>
                <ul className="mt-6 space-y-6">
                  {sorted.map((r) => {
                    const votes = Number(r.votes);
                    const pct = cast ? (votes / cast) * 100 : 0;
                    const color = barColors[tallies.findIndex((t) => t.candidate === r.candidate) % barColors.length];
                    const isLeader = leaders.some((l) => l.candidate === r.candidate);
                    return (
                      <li key={r.candidate}>
                        <div className="flex items-baseline justify-between gap-4">
                          <span className="flex items-center gap-2 font-semibold">
                            {isLeader && closed && <Trophy className="size-4 text-amber" aria-label="Winner" />}
                            {r.candidate}
                          </span>
                          <span className="text-sm">
                            <span className="font-display text-lg font-bold">{votes.toLocaleString()}</span>
                            <span className="ml-2 text-muted">{pct.toFixed(1)}%</span>
                          </span>
                        </div>
                        <div className="mt-2 h-3 overflow-hidden rounded-full bg-paper ring-1 ring-line" role="presentation">
                          <div className="h-full rounded-full transition-[width] duration-700 ease-out" style={{ width: `${pct}%`, background: color }} />
                        </div>
                        <div className="mt-2">
                          <ExplorerChip href={r.explorerUrl} label={`Account ${shortAddress(r.explorerUrl)}`} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </Card>

              {/* Integrity checks */}
              <Card className="p-6 sm:p-8">
                <h2 className="text-xl font-bold">Integrity checks</h2>
                <p className="mt-1 text-sm text-muted">Checked by the backend against Solana on every refresh. The results only load if they pass.</p>
                <ul className="mt-6 space-y-5 text-sm">
                  <li className="flex gap-3">
                    <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-mint" aria-hidden />
                    <div>
                      <p className="font-semibold">Fixed supply</p>
                      <p className="text-muted">{supply.toLocaleString()} tokens = {eligible.toLocaleString()} eligible voters</p>
                      <div className="mt-1.5"><ExplorerChip href={results.mintExplorerUrl} label={results.mintAddress ? `Mint ${shorten(results.mintAddress)}` : 'Token mint'} /></div>
                    </div>
                  </li>
                  <li className="flex gap-3">
                    <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-mint" aria-hidden />
                    <div>
                      <p className="font-semibold">Minting disabled</p>
                      <p className="text-muted">Mint authority is empty, so no token can ever be added.</p>
                    </div>
                  </li>
                  <li className="flex gap-3">
                    <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-mint" aria-hidden />
                    <div>
                      <p className="font-semibold">Votes within supply</p>
                      <p className="text-muted">{cast.toLocaleString()} cast ≤ {supply.toLocaleString()} supply</p>
                    </div>
                  </li>
                </ul>
                <ButtonLink to="/how-it-works#verify" variant="secondary" className="mt-6 w-full">
                  Verify it yourself
                </ButtonLink>
              </Card>
            </div>

            {/* Memo audit log */}
            <Card className="p-6 sm:p-8">
              <h2 className="text-xl font-bold">On-chain audit log</h2>
              <p className="mt-1 text-sm text-muted">Each milestone is written to Solana as a public Memo record signed by the Verivote relayer.</p>
              <div className="mt-6"><AuditTimeline entries={audit} /></div>
            </Card>

            {election?.status === 'open' && (
              <div className="flex flex-col items-center justify-between gap-4 rounded-2xl bg-night p-6 text-white sm:flex-row sm:p-8">
                <div>
                  <p className="font-display text-xl font-bold">Haven’t voted yet?</p>
                  <p className="mt-1 text-white/70">Voting is open. It takes under a minute, with no wallet needed.</p>
                </div>
                <ButtonLink to="/vote" variant="light">Cast your vote</ButtonLink>
              </div>
            )}
          </div>
        )}
      </Container>
    </>
  );
}
