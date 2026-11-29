import { useEffect, type ReactNode } from 'react';
import { Layout } from './components/Layout';
import { ButtonLink, Container } from './components/ui';
import Admin from './pages/Admin';
import Home from './pages/Home';
import HowItWorks from './pages/HowItWorks';
import Organizations from './pages/Organizations';
import Results from './pages/Results';
import Vote from './pages/Vote';
import { useDocumentTitle } from './lib/hooks';
import { usePath } from './lib/router';

function NotFound() {
  useDocumentTitle('Page not found');
  return (
    <Container className="py-32 text-center">
      <p className="font-mono text-sm text-accent">404</p>
      <h1 className="mt-3 text-4xl font-bold">This page isn’t on the ledger.</h1>
      <p className="mt-3 text-muted">The link may be broken, or the page may have moved.</p>
      <ButtonLink to="/" className="mt-8">Back to home</ButtonLink>
    </Container>
  );
}

const routes: Record<string, () => ReactNode> = {
  '/': () => <Home />,
  '/vote': () => <Vote />,
  '/results': () => <Results />,
  '/how-it-works': () => <HowItWorks />,
  '/organizations': () => <Organizations />,
  '/admin': () => <Admin />,
};

export default function App() {
  const path = usePath().replace(/\/+$/, '') || '/';
  const page = routes[path]?.() ?? <NotFound />;
  // Links like /how-it-works#verify scroll to that section after the page renders.
  useEffect(() => {
    const id = location.hash.slice(1);
    if (id) requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }, [path]);
  return <Layout>{page}</Layout>;
}
