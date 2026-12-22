/** Closing call to action on the landing page. */
export function Launch() {
  return (
    <section className="launch">
      <h2 className="h2">Try it with one wallet.</h2>
      <p>
        Connect, follow five short setup steps, and an on-chain demo market maker trades with you. It runs on BSC
        testnet, so everything is free.
      </p>
      <div className="hero-cta">
        <a className="btn btn-dark btn-lg" href="/app">
          Launch app
        </a>
        <a className="btn btn-outline btn-lg" href="/docs">
          Read the docs
        </a>
      </div>
    </section>
  );
}
