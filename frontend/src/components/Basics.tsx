/** Options in plain words, for visitors who have never traded one. */
export function Basics() {
  return (
    <section className="section basics" id="basics">
      <span className="chip">New to options?</span>
      <h2 className="h2">Two trades, in plain words.</h2>
      <div className="basics-grid">
        <div className="basics-card">
          <div className="basics-head">
            <span className="tag">CALL</span>
            <strong>Earn on BTC you hold</strong>
          </div>
          <p>
            Alice locks <b>0.1 BTC</b> and sells Bob the right to buy it at <b>110,000 per BTC</b> within 7 days. Bob
            pays her <b>150 USDC</b> now.
          </p>
          <ul>
            <li>BTC rises above 110,000: Bob exercises, pays 11,000 USDC and takes the BTC.</li>
            <li>It doesn't: Bob lets it expire. Alice gets her BTC back and keeps the 150 USDC.</li>
          </ul>
        </div>
        <div className="basics-card">
          <div className="basics-head">
            <span className="tag tag-ink">PUT</span>
            <strong>Insure against a drop</strong>
          </div>
          <p>
            Carol locks <b>9,000 USDC</b> and sells Dan the right to sell her 0.1 BTC at <b>90,000 per BTC</b> within 7
            days. Dan pays her <b>120 USDC</b> now.
          </p>
          <ul>
            <li>BTC falls below 90,000: Dan exercises, delivers 0.1 BTC and receives 9,000 USDC.</li>
            <li>It doesn't: Dan lets it expire. Carol gets her USDC back and keeps the 120 USDC.</li>
          </ul>
        </div>
        <div className="basics-card basics-why">
          <div className="basics-head">
            <span className="tag tag-cipher">••••</span>
            <strong>Why keep it secret?</strong>
          </div>
          <p>
            On a normal chain everyone sees Alice&apos;s strike, size and price, and can trade against her. Here all of
            it, even whether it is a call or a put, is encrypted. Only Alice and Bob can read it.
          </p>
          <p className="muted small">
            And no price oracle: the holder decides whether to exercise, and the swap either happens in full or not at
            all.
          </p>
        </div>
      </div>
    </section>
  );
}
