import { useEffect } from 'react';
import { Basics } from './components/Basics';
import { Desk } from './components/Desk';
import { Docs } from './components/Docs';
import { Footer } from './components/Footer';
import { Header } from './components/Header';
import { Hero } from './components/Hero';
import { HowItWorks } from './components/HowItWorks';
import { Launch } from './components/Launch';
import { Privacy } from './components/Privacy';

const path = window.location.pathname.replace(/\/+$/, '');
const page = path === '/app' ? 'app' : path === '/docs' ? 'docs' : 'home';
// The desk used to be a section of the landing page: keep old links working.
if (page === 'home' && window.location.hash === '#desk') window.location.replace('/app');

const TITLES = {
  home: 'Quietstrike — confidential options on BNB Chain',
  app: 'App — Quietstrike',
  docs: 'Docs — Quietstrike',
};

export function App() {
  // The browser looks for a link's #section before React has rendered it, so scroll there once it exists.
  useEffect(() => {
    document.title = TITLES[page];
    const id = window.location.hash.slice(1);
    if (page !== 'app' && id) document.getElementById(id)?.scrollIntoView({ behavior: 'instant' });
  }, []);

  return (
    <>
      <Header page={page} />
      <main>
        {page === 'app' ? (
          <Desk />
        ) : page === 'docs' ? (
          <Docs />
        ) : (
          <>
            <Hero />
            <Basics />
            <HowItWorks />
            <Privacy />
            <Launch />
          </>
        )}
      </main>
      <Footer />
      <div id="toasts" className="toasts" />
    </>
  );
}
