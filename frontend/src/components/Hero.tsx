import { Preview } from './Preview';

export function Hero() {
  return (
    <section className="hero" id="top">
      <p className="eyebrow">Your strike is nobody's business.</p>
      <h1>
        Confidential options,
        <br />
        settled without an oracle.
      </h1>
      <p className="lede">
        Trade covered calls and cash-secured puts on BNB Chain without showing anyone your size, strike or premium. The
        terms stay encrypted on-chain with Zama FHE, and only the people in the trade can read them.
      </p>
      <div className="hero-cta">
        <a className="btn btn-dark btn-lg" href="/app">
          Launch app
        </a>
        <a className="btn btn-outline btn-lg" href="#privacy">
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden>
            <rect x="3" y="7" width="10" height="7" rx="1.5" stroke="currentColor" strokeWidth="1.4" />
            <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" stroke="currentColor" strokeWidth="1.4" />
          </svg>
          What stays encrypted
        </a>
      </div>
      <div className="status-pill">
        <span className="dot dot-amber" /> Encrypted with Zama FHE <span className="sep" /> BSC testnet
      </div>

      <Preview />

      <div className="stats">
        <div>
          <strong>7</strong>
          <span>
            encrypted fields per option: type, size, strike, premium, exercise cost, collateral, exercised or not
          </span>
        </div>
        <div>
          <strong>0</strong>
          <span>price oracles in settlement. Exercising swaps the real tokens, or refunds everything.</span>
        </div>
        <div>
          <strong>0</strong>
          <span>admin keys on the options contract. No owner, no pause, no upgrades.</span>
        </div>
      </div>
    </section>
  );
}
