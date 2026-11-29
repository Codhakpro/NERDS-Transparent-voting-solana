import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { AlertCircle, CheckCircle2, Info, Loader2 } from 'lucide-react';
import type { ElectionStatus } from '../lib/api';
import { Link } from '../lib/router';

export const cx = (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(' ');

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'light' | 'glass';
const variants: Record<Variant, string> = {
  primary: 'bg-ink text-on-ink hover:bg-ink-soft shadow-sm',
  secondary: 'bg-card text-ink ring-1 ring-line hover:ring-ink/30',
  ghost: 'text-ink hover:bg-ink/5',
  danger: 'bg-danger text-on-ink hover:bg-danger/90',
  light: 'bg-white text-[#0b1626] hover:bg-white/90',
  glass: 'bg-white/10 text-white ring-1 ring-white/30 hover:bg-white/20',
};
const base =
  'inline-flex items-center justify-center gap-2 rounded-xl px-5 py-3 text-[15px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-50';

export function Button({
  variant = 'primary',
  loading,
  className,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; loading?: boolean }) {
  return (
    <button className={cx(base, variants[variant], className)} disabled={loading || props.disabled} {...props}>
      {loading && <Loader2 className="size-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

export function ButtonLink({
  to,
  variant = 'primary',
  className,
  children,
}: {
  to: string;
  variant?: Variant;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Link to={to} className={cx(base, variants[variant], className)}>
      {children}
    </Link>
  );
}

export function Container({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('mx-auto w-full max-w-6xl px-5 sm:px-8', className)}>{children}</div>;
}

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('rounded-2xl bg-card ring-1 ring-line shadow-[0_1px_2px_rgb(11_22_38/0.04)]', className)}>{children}</div>;
}

export function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cx('text-xs font-semibold uppercase tracking-[0.16em] text-accent', className)}>{children}</p>;
}

export function SectionHeading({ eyebrow, title, lead, center }: { eyebrow?: string; title: ReactNode; lead?: ReactNode; center?: boolean }) {
  return (
    <div className={cx('max-w-2xl', center && 'mx-auto text-center')}>
      {eyebrow && <Eyebrow>{eyebrow}</Eyebrow>}
      <h2 className="mt-3 text-3xl font-bold leading-tight sm:text-4xl">{title}</h2>
      {lead && <p className="mt-4 text-lg leading-relaxed text-muted">{lead}</p>}
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="text-sm font-semibold">{label}</span>
      <div className="mt-1.5">{children}</div>
      {hint && <span className="mt-1.5 block text-sm text-muted">{hint}</span>}
    </label>
  );
}

export const inputClass =
  'w-full rounded-xl border border-line bg-card px-4 py-3 text-[15px] text-ink outline-none transition placeholder:text-muted/60 focus:border-accent focus:ring-4 focus:ring-accent/15';

type Tone = 'error' | 'success' | 'info' | 'warning';
const tones: Record<Tone, { cls: string; Icon: typeof Info }> = {
  error: { cls: 'bg-danger-soft text-danger', Icon: AlertCircle },
  success: { cls: 'bg-mint-soft text-mint', Icon: CheckCircle2 },
  info: { cls: 'bg-accent-soft text-accent-dark', Icon: Info },
  warning: { cls: 'bg-amber-soft text-amber', Icon: Info },
};

export function Alert({ tone = 'info', children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  const { cls, Icon } = tones[tone];
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={cx('flex items-start gap-3 rounded-xl px-4 py-3 text-sm leading-relaxed', cls, className)}>
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="text-ink">{children}</div>
    </div>
  );
}

export function Feedback({ error, notice }: { error?: string; notice?: string }) {
  if (error) return <Alert tone="error">{error}</Alert>;
  if (notice) return <Alert tone="success">{notice}</Alert>;
  return null;
}

export const statusMeta: Record<ElectionStatus, { label: string; cls: string; live?: boolean }> = {
  draft: { label: 'Preparing', cls: 'bg-amber-soft text-amber' },
  locking: { label: 'Locking on Solana', cls: 'bg-accent-soft text-accent-dark', live: true },
  open: { label: 'Voting open', cls: 'bg-mint-soft text-mint', live: true },
  closed: { label: 'Closed', cls: 'bg-ink/8 text-ink-soft' },
};

export function StatusPill({ status, className }: { status: ElectionStatus; className?: string }) {
  const meta = statusMeta[status];
  return (
    <span className={cx('inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold', meta.cls, className)}>
      <span className={cx('size-2 rounded-full bg-current', meta.live && 'live-dot')} aria-hidden />
      {meta.label}
    </span>
  );
}

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="flex items-center gap-3 text-muted" role="status">
      <Loader2 className="size-5 animate-spin" aria-hidden />
      <span>{label}…</span>
    </div>
  );
}

export function ExternalLink({ href, children, className }: { href: string; children: ReactNode; className?: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className={cx('font-semibold text-accent underline-offset-4 hover:underline', className)}>
      {children}
    </a>
  );
}

export function PageHeader({ eyebrow, title, lead, aside }: { eyebrow?: string; title: ReactNode; lead?: ReactNode; aside?: ReactNode }) {
  return (
    <div className="border-b border-line bg-card/60">
      <Container className="flex flex-col gap-6 py-12 sm:py-16 md:flex-row md:items-end md:justify-between">
        <div className="max-w-2xl">
          {eyebrow && <Eyebrow>{eyebrow}</Eyebrow>}
          <h1 className="mt-3 text-4xl font-bold leading-[1.1] sm:text-5xl">{title}</h1>
          {lead && <p className="mt-4 text-lg leading-relaxed text-muted">{lead}</p>}
        </div>
        {aside}
      </Container>
    </div>
  );
}
