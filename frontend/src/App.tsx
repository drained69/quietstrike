import { Component, type ReactNode, useEffect } from 'react';
import { Basics } from './components/Basics';
import { Desk } from './components/Desk';
import { Docs } from './components/Docs';
import { Features } from './components/Features';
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

/** If a screen crashes, say so and offer a way on, instead of a blank page. */
class CrashScreen extends Component<{ children: ReactNode }, { crashed: boolean }> {
  state = { crashed: false };
  static getDerivedStateFromError() {
    return { crashed: true };
  }
  render() {
    if (!this.state.crashed) return this.props.children;
    return (
      <div className="empty-state" role="alert">
        <h1 className="h2">This page hit a problem</h1>
        <p>Your options and tokens are safe on-chain. Reload to carry on.</p>
        <button className="btn btn-dark btn-lg" onClick={() => window.location.reload()}>
          Reload
        </button>
      </div>
    );
  }
}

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
        <CrashScreen>
          {' '}
          {page === 'app' ? (
            <Desk />
          ) : page === 'docs' ? (
            <Docs />
          ) : (
            <>
              <Hero />
              <Basics />
              <Features />
              <HowItWorks />
              <Privacy />
              <Launch />
            </>
          )}
        </CrashScreen>{' '}
      </main>
      <Footer />
      <div id="toasts" className="toasts" />
    </>
  );
}
