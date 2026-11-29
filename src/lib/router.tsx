import { useEffect, useState, type MouseEvent, type ReactNode } from 'react';

export function navigate(to: string) {
  if (to === location.pathname + location.hash) return;
  history.pushState(null, '', to);
  dispatchEvent(new PopStateEvent('popstate'));
  const hash = to.split('#')[1];
  if (!hash) scrollTo({ top: 0 });
  else requestAnimationFrame(() => document.getElementById(hash)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
}

export function usePath() {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const onChange = () => setPath(location.pathname);
    addEventListener('popstate', onChange);
    return () => removeEventListener('popstate', onChange);
  }, []);
  return path;
}

type LinkProps = {
  to: string;
  children: ReactNode;
  className?: string;
  onClick?: () => void;
  'aria-current'?: 'page' | undefined;
};

export function Link({ to, children, className = '', onClick, ...rest }: LinkProps) {
  const handle = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    onClick?.();
    navigate(to);
  };
  return (
    <a href={to} className={className} onClick={handle} {...rest}>
      {children}
    </a>
  );
}
