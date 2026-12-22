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
        Write covered calls and cash-secured puts on BNB Chain. Size, strike, premium, even whether it is a call or a
        put: all encrypted with Zama FHE. Only you and your counterparty can read the terms, and settlement is a
        physical swap that either fully happens or fully refunds.
      </p>
      <div className="hero-cta">
        <a className="btn btn-dark btn-lg" href="#desk">
          Open the desk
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

      <div className="stats">
        <div>
          <strong>0</strong>
          <span>price oracles. Exercise is a physical swap, so nothing needs a price feed.</span>
        </div>
        <div>
          <strong>7</strong>
          <span>encrypted fields per option: call/put, size, strike, premium, notional, collateral, exercised</span>
        </div>
        <div>
          <strong>2 bits</strong>
          <span>ever made public per option: is the collateral funded, and did a purchase go through</span>
        </div>
      </div>
    </section>
  );
}
