import { useEffect, useState } from 'react';
import { Lock } from 'lucide-react';

/*
 * Hero illustration: three voter accounts each send one token to a candidate.
 * Every number here is made up to explain the idea, and the card says so
 * ("Illustration only"). Real numbers live on the Results page.
 */
const voters = [
  { y: 70, id: '7xKq…2fA9' },
  { y: 150, id: 'Bv3m…Q8te' },
  { y: 230, id: 'HnT4…w1Lc' },
];
const candidates = [
  { y: 100, name: 'Candidate A', share: 0.58, color: 'var(--color-accent)' },
  { y: 200, name: 'Candidate B', share: 0.41, color: 'var(--color-mint)' },
];
const routes = [
  { from: 0, to: 0, delay: '0s' },
  { from: 1, to: 1, delay: '1.2s' },
  { from: 2, to: 0, delay: '2.4s' },
];

function useReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const query = matchMedia('(prefers-reduced-motion: reduce)');
    setReduced(query.matches);
    const onChange = () => setReduced(query.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);
  return reduced;
}

export function LedgerVisual() {
  const reduced = useReducedMotion();
  return (
    <div className="relative rounded-3xl bg-card/90 p-4 ring-1 ring-line shadow-[0_30px_80px_-30px_rgb(11_22_38/0.35)] backdrop-blur sm:p-6">
      <div className="flex items-center justify-between px-1 pb-3">
        <p className="font-display text-sm font-bold">How a vote moves</p>
        <span className="rounded-full bg-paper px-3 py-1 text-xs font-semibold text-muted ring-1 ring-line">Illustration only</span>
      </div>
      <svg viewBox="0 0 480 300" className="w-full" role="img" aria-label="Illustration: voter tokens moving to candidate accounts">
        <defs>
          {routes.map((r, i) => {
            const y1 = voters[r.from].y + 18;
            const y2 = candidates[r.to].y + 28;
            return <path key={i} id={`route-${i}`} d={`M150 ${y1} C 240 ${y1}, 250 ${y2}, 318 ${y2}`} />;
          })}
        </defs>
        {routes.map((_, i) => (
          <use key={i} href={`#route-${i}`} fill="none" className="stroke-line" strokeWidth="2" strokeDasharray="4 6" />
        ))}
        {voters.map((v) => (
          <g key={v.id}>
            <rect x="8" y={v.y} width="142" height="36" rx="10" className="fill-paper stroke-line" />
            <circle cx="28" cy={v.y + 18} r="7" className="fill-ink" />
            <text x="44" y={v.y + 23} fontFamily="JetBrains Mono, monospace" fontSize="12" className="fill-ink-soft">{v.id}</text>
          </g>
        ))}
        {candidates.map((c) => (
          <g key={c.name}>
            <rect x="318" y={c.y} width="154" height="56" rx="12" className="fill-card stroke-line" />
            <text x="332" y={c.y + 23} fontFamily="Inter, sans-serif" fontSize="13" fontWeight="600" className="fill-ink">{c.name}</text>
            <rect x="332" y={c.y + 34} width="126" height="8" rx="4" className="fill-paper" />
            <rect x="332" y={c.y + 34} width={126 * c.share} height="8" rx="4" style={{ fill: c.color }} />
          </g>
        ))}
        {routes.map((r, i) => (
          <circle key={i} r="7" style={{ fill: candidates[r.to].color }} className="stroke-card" strokeWidth="2.5" opacity={reduced ? 0 : 1}>
            {!reduced && (
              <animateMotion dur="3.6s" repeatCount="indefinite" begin={r.delay} keyPoints="0;1;1" keyTimes="0;0.7;1" calcMode="spline" keySplines="0.5 0 0.3 1; 0 0 1 1">
                <mpath href={`#route-${i}`} />
              </animateMotion>
            )}
          </circle>
        ))}
      </svg>
      <div className="mt-2 grid grid-cols-3 gap-2 text-center text-xs sm:gap-3">
        {[
          ['1 voter', '= 1 token'],
          ['1 vote', '= 1 transfer'],
          ['Tally', '= balances'],
        ].map(([a, b]) => (
          <div key={a} className="rounded-xl bg-paper px-2 py-3">
            <p className="font-display text-base font-bold">{a}</p>
            <p className="font-medium text-muted">{b}</p>
          </div>
        ))}
      </div>
      <p className="mt-3 flex items-center justify-center gap-1.5 text-xs text-muted">
        <Lock className="size-3.5" aria-hidden /> After the list is locked, minting is disabled for good.
      </p>
    </div>
  );
}
