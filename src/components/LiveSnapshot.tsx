/*
 * Home-page card with the CURRENT election's real, verified numbers.
 * If there is no election (or the API is down) it says so instead of
 * showing placeholder figures.
 */
import { ArrowRight, Lock } from 'lucide-react';
import { shorten } from '../lib/api';
import { useCurrentElection, useResults } from '../lib/hooks';
import { Link } from '../lib/router';
import { Card, Spinner, StatusPill } from './ui';
import { ExplorerChip } from './Verification';

export function LiveSnapshot() {
  const { election, state } = useCurrentElection(15000);
  const { results, error } = useResults(election, 10000);

  let body;
  if (state === 'loading') body = <Spinner label="Connecting to devnet" />;
  else if (state === 'down') body = <p className="text-muted">The voting service is offline right now, so there’s nothing live to show.</p>;
  else if (!election) body = <p className="text-muted">No election is running at the moment. When one starts, its verified on-chain numbers appear here.</p>;
  else if (election.status === 'draft' || election.status === 'locking')
    body = <p className="text-muted">The voter list for this election isn’t locked yet. Verified numbers appear once tokens are minted on Solana.</p>;
  else if (!results) body = error ? <p className="text-danger">{error}</p> : <Spinner label="Verifying on Solana" />;
  else {
    const cast = results.results.reduce((s, r) => s + Number(r.votes), 0);
    const mintId = results.mintAddress || '';
    const rows: Array<[string, string, string]> = [
      ['Eligible voters', results.eligibleVoterCount.toLocaleString(), results.mintExplorerUrl],
      ['Token supply', Number(results.totalSupply).toLocaleString(), results.mintExplorerUrl],
      ['Votes cast', cast.toLocaleString(), results.mintExplorerUrl],
    ];
    body = (
      <>
        <dl className="grid grid-cols-3 gap-3">
          {rows.map(([label, value, href]) => (
            <div key={label} className="rounded-xl bg-paper p-4">
              <dt className="text-xs font-medium text-muted">{label}</dt>
              <dd className="mt-1 font-display text-2xl font-bold">{value}</dd>
              <dd className="mt-2">
                <ExplorerChip href={href} label="Verify" />
              </dd>
            </div>
          ))}
        </dl>
        <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-mint-soft px-3 py-1 font-semibold text-mint">
            <Lock className="size-3.5" aria-hidden /> Minting disabled (verified)
          </span>
          {mintId && (
            <span className="flex items-center gap-2 text-muted">
              Mint <ExplorerChip href={results.mintExplorerUrl} label={shorten(mintId)} />
            </span>
          )}
        </div>
      </>
    );
  }

  return (
    <Card className="p-6 sm:p-7">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <p className="font-display font-bold">{election ? election.name : 'Current election'}</p>
        {election && <StatusPill status={election.status} />}
      </div>
      {body}
      <Link to="/results" className="mt-6 inline-flex items-center gap-1.5 text-sm font-semibold text-accent hover:underline">
        Open the full live dashboard <ArrowRight className="size-4" aria-hidden />
      </Link>
    </Card>
  );
}
