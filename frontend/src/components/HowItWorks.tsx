import { useState } from 'react';

const STEPS = [
  {
    title: 'Write',
    body: 'Encrypt call or put, size, strike and premium in your browser with one input proof. The contract computes the notional with FHE.mulDiv and pulls both tokens, one an encrypted zero, so nobody sees which side you wrote.',
  },
  {
    title: 'Sell privately',
    body: 'Name a counterparty or share terms with a few market makers (RFQ). Only they get ACL access to decrypt. Or run a sealed-bid auction: makers bid encrypted premiums and the best one wins at the second price, with no bid ever revealed. The buyer pays the premium; a single public-decryption bit, verified on-chain with KMS signatures, confirms both sides were funded.',
  },
  {
    title: 'Exercise or expire',
    body: 'Before expiry the holder swaps in one call, moving both tokens either way. FHE.select pays the writer, delivers the collateral, or refunds everything. Observers cannot tell which. After expiry, leftover collateral returns to the writer.',
  },
];

export function HowItWorks() {
  const [active, setActive] = useState(0);
  return (
    <section className="section how" id="how">
      <div className="how-text">
        <span className="chip">How it works</span>
        {STEPS.map((s, i) => (
          <div key={s.title} className={`how-step${i === active ? ' active' : ''}`} onMouseEnter={() => setActive(i)}>
            <h3 onClick={() => setActive(i)}>{s.title}</h3>
            {i === active && <p>{s.body}</p>}
          </div>
        ))}
      </div>
      <div className="frame">
        <Payoff step={active} />
      </div>
    </section>
  );
}

/** A dashed payoff diagram whose strike is "encrypted": the kink sits behind a ciphertext band. */
function Payoff({ step }: { step: number }) {
  const cipher = '0x9f3a…e41c 0x07bd…22af 0xc8e1…9d03 0x5a6f…10be';
  return (
    <svg viewBox="0 0 420 300" className="payoff" aria-label="Call option payoff with a hidden strike">
      <line x1="30" y1="230" x2="400" y2="230" className="axis" />
      <line x1="30" y1="30" x2="30" y2="230" className="axis" />
      <text x="400" y="250" className="axis-label" textAnchor="end">
        price at exercise
      </text>
      <text x="38" y="40" className="axis-label">
        payoff
      </text>
      <path d="M30 230 L190 230 L390 60" className={`curve${step >= 2 ? ' solid' : ''}`} />
      <rect x="150" y="120" width="90" height="150" className="cipher-band" />
      <text x="195" y="285" className="mono-label" textAnchor="middle">
        strike = euint64
      </text>
      {cipher.split(' ').map((c, i) => (
        <text key={c} x="195" y={150 + i * 26} className="cipher-text" textAnchor="middle">
          {c}
        </text>
      ))}
      {step >= 1 && (
        <g className="fade-in">
          <circle cx="190" cy="230" r="4" className="node" />
          <text x="250" y="215" className="mono-label">
            holder + writer can decrypt
          </text>
        </g>
      )}
    </svg>
  );
}
