import { useEffect, useState, type ReactNode } from 'react';
import { Menu, Moon, Sun, X } from 'lucide-react';
import { useTheme } from '../lib/hooks';
import { Link, usePath } from '../lib/router';
import { ButtonLink, Container, cx } from './ui';

const nav = [
  { to: '/how-it-works', label: 'How it works' },
  { to: '/results', label: 'Live results' },
  { to: '/organizations', label: 'Pricing' },
];

/** The Verivote mark. On dark bands (`light`) it switches to a white tile. */
export function Logo({ light }: { light?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <svg viewBox="0 0 32 32" className="size-8" aria-hidden>
        <rect width="32" height="32" rx="9" className={light ? 'fill-white' : 'fill-ink'} />
        <path d="M9 16.5l4.5 4.5L23 11" strokeWidth="3.2" fill="none" strokeLinecap="round" strokeLinejoin="round" className={light ? 'stroke-[#0b1626]' : 'stroke-on-ink'} />
      </svg>
      <span className="leading-none">
        <span className={cx('block font-display text-lg font-bold tracking-tight', light ? 'text-white' : 'text-ink')}>
          Veri<span className={light ? 'text-[#9db1ff]' : 'text-accent'}>vote</span>
        </span>
        <span className={cx('hidden text-[10px] font-medium uppercase tracking-[0.14em] sm:block', light ? 'text-white/55' : 'text-muted')}>
          Transparent Voting on Solana
        </span>
      </span>
    </span>
  );
}

function DevnetBadge() {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-soft px-2.5 py-1 text-[11px] font-semibold text-amber ring-1 ring-amber/20">
      <span className="size-1.5 rounded-full bg-current" aria-hidden /> Devnet Prototype
    </span>
  );
}

function ThemeToggle() {
  const { theme, toggle } = useTheme();
  const dark = theme === 'dark';
  return (
    <button
      type="button"
      onClick={toggle}
      className="grid size-10 place-items-center rounded-xl text-ink ring-1 ring-line transition hover:bg-ink/5"
      aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'}
      title={dark ? 'Light theme' : 'Dark theme'}
    >
      {dark ? <Sun className="size-[18px]" aria-hidden /> : <Moon className="size-[18px]" aria-hidden />}
    </button>
  );
}

function Header() {
  const path = usePath();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [path]);

  return (
    <header className="sticky z-40 border-b border-line/70 bg-paper/80 backdrop-blur-xl" style={{ top: 'env(safe-area-inset-top, 0px)' }}>
      <Container className="flex h-16 items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link to="/" aria-current={path === '/' ? 'page' : undefined}>
            <Logo />
          </Link>
          <span className="hidden lg:inline-flex">
            <DevnetBadge />
          </span>
        </div>
        <nav className="hidden items-center gap-1 md:flex" aria-label="Main">
          {nav.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              aria-current={path === item.to ? 'page' : undefined}
              className={cx(
                'rounded-lg px-3.5 py-2 text-sm font-medium transition hover:bg-ink/5',
                path === item.to ? 'text-ink' : 'text-muted'
              )}
            >
              {item.label}
            </Link>
          ))}
          <span className="ml-2">
            <ThemeToggle />
          </span>
          <ButtonLink to="/vote" className="ml-2 px-4 py-2.5 text-sm">
            Cast your vote
          </ButtonLink>
        </nav>
        <div className="flex items-center gap-2 md:hidden">
          <ThemeToggle />
          <button
            className="grid size-10 place-items-center rounded-xl text-ink"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-label={open ? 'Close menu' : 'Open menu'}
          >
            {open ? <X className="size-6" /> : <Menu className="size-6" />}
          </button>
        </div>
      </Container>
      {open && (
        <nav className="border-t border-line bg-paper md:hidden" aria-label="Mobile">
          <Container className="flex flex-col gap-1 py-4">
            <span className="mb-2">
              <DevnetBadge />
            </span>
            {nav.map((item) => (
              <Link key={item.to} to={item.to} className="rounded-lg px-3 py-3 font-medium hover:bg-ink/5">
                {item.label}
              </Link>
            ))}
            <ButtonLink to="/vote" className="mt-2">
              Cast your vote
            </ButtonLink>
          </Container>
        </nav>
      )}
    </header>
  );
}

function Footer() {
  const cols: Array<[string, Array<[string, string]>]> = [
    ['Voters', [['Cast your vote', '/vote'], ['Live results', '/results'], ['Verify the count', '/how-it-works#verify']]],
    ['Organisers', [['Pricing', '/organizations#pricing'], ['How it works', '/how-it-works'], ['Honest limits', '/how-it-works#limits']]],
  ];
  return (
    <footer className="mt-24 bg-night text-white/80">
      <Container className="grid gap-10 py-14 md:grid-cols-[1.4fr_1fr_1fr]">
        <div className="max-w-sm">
          <Logo light />
          <p className="mt-4 text-sm leading-relaxed text-white/65">
            Elections for schools and organisations, with a tally anyone can verify on the Solana ledger.
          </p>
        </div>
        {cols.map(([title, links]) => (
          <div key={title}>
            <p className="text-sm font-semibold text-white">{title}</p>
            <ul className="mt-4 space-y-2.5 text-sm">
              {links.map(([label, to]) => (
                <li key={to}>
                  <Link to={to} className="text-white/65 transition hover:text-white">
                    {label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </Container>
      <div className="border-t border-white/10">
        <Container className="flex flex-col gap-2 py-6 text-xs text-white/55 sm:flex-row sm:justify-between">
          <p>Devnet prototype. Not for official or high-stakes elections.</p>
          <p className="font-semibold text-white/75">Built by Team NERDS</p>
        </Container>
      </div>
    </footer>
  );
}

export function Layout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-card focus:px-4 focus:py-2">
        Skip to content
      </a>
      <Header />
      <main id="main" className="flex-1">
        {children}
      </main>
      <Footer />
    </div>
  );
}
