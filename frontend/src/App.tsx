import { Header } from './components/Header';
import { Hero } from './components/Hero';
import { Basics } from './components/Basics';
import { HowItWorks } from './components/HowItWorks';
import { Desk } from './components/Desk';
import { Privacy } from './components/Privacy';
import { Footer } from './components/Footer';

export function App() {
  return (
    <>
      <Header />
      <main>
        <Hero />
        <Basics />
        <HowItWorks />
        <Desk />
        <Privacy />
      </main>
      <Footer />
    </>
  );
}
