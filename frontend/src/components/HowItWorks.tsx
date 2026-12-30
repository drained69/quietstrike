import { useState } from 'react';
import { RESALE } from '../lib/deployment';

const STEPS = [
  {
    title: 'Write',
    body: 'Pick a call or a put, the size, strike, premium and expiry. Your browser encrypts everything except the expiry before it leaves the page, and your collateral is locked in the contract.',
    tech: 'One input proof for an ebool and three euint64s. FHE.mulDiv computes the notional on ciphertexts; both tokens are pulled, one as an encrypted zero, so nobody can tell which side you wrote.',
  },
  {
    title: 'Sell privately',
    body: 'Offer it to one buyer, share it with a few, or run a sealed-bid auction where nobody sees any bid. The buyer pays the premium and one public yes/no confirms both sides really paid.',
    tech: 'Access is granted per address with the ACL. Bids are kept with FHE.max / FHE.select and the winner pays the second price. The yes/no is a public decryption verified on-chain with KMS signatures.',
  },
  {
    title: RESALE ? 'Exercise or sell on' : 'Exercise or expire',
    body: `Before expiry the holder can do the swap at the strike in one click${RESALE ? ', or sell the option to someone else' : ''}. If it is never exercised, the writer gets the collateral back. Outsiders cannot even tell whether a swap happened.`,
    tech: 'FHE.select pays the writer, delivers the collateral, or refunds everything, moving both tokens every time. Anyone can settle expired options in batches.',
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
            <h3>
              <button aria-expanded={i === active} onClick={() => setActive(i)}>
                {s.title}
              </button>
            </h3>
            {i === active && (
              <>
                <p>{s.body}</p>
                <p className="how-tech">
                  <span>Under the hood</span> {s.tech}
                </p>
              </>
            )}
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
