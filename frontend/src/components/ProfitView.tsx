import { formatExpiry, formatUnits6 } from '../lib/format';
import { type Terms, breakEven, exerciseValue, maxGain } from '../lib/profit';
import type { BtcPrice } from '../lib/useBtcPrice';

const usd = (x: bigint) => `${x < 0n ? '−' : ''}${formatUnits6(x < 0n ? -x : x, 2)} cUSDC`;
const signed = (x: bigint) => (x > 0n ? `+${usd(x)}` : usd(x));
const tone = (x: bigint) => (x > 0n ? 'ok-text' : x < 0n ? 'error' : undefined);

/** What a decrypted option is worth right now, from the holder's side or the writer's. */
export function ProfitView({ terms, btc, writer }: { terms: Terms; btc: BtcPrice | undefined; writer: boolean }) {
  const { cost } = terms;
  const side = writer ? -1n : 1n;
  const even = breakEven(terms);
  const most = maxGain(terms);
  const value = btc && exerciseValue(terms, btc.price);
  const net = value !== undefined && cost !== undefined ? side * (value - cost) : undefined;

  return (
    <section className="profit" aria-label="Profit and loss">
      <div className="profit-facts">
        <Fact label="BTC now" value={btc ? formatUnits6(btc.price, 0) : 'unavailable'} />
        {even !== undefined && <Fact label="Break-even" value={formatUnits6(even, 0)} />}
        {value !== undefined && (
          <Fact label="If exercised now" value={value === 0n ? 'worth nothing' : signed(side * value)} />
        )}
        {net !== undefined && (
          <Fact
            label={writer ? 'After premium earned' : 'After what it cost'}
            value={signed(net)}
            className={tone(net)}
          />
        )}
      </div>
      {cost !== undefined && <PayoffChart terms={terms} cost={cost} even={even} price={btc?.price} writer={writer} />}
      <p className="muted small">
        {cost !== undefined &&
          (writer
            ? `Most you can earn: ${usd(cost)}. ${
                terms.isCall
                  ? `Above ${formatUnits6(terms.strike, 0)} the gains on your cBTC go to the holder.`
                  : `Most you can lose, if BTC went to zero: ${usd(most ?? 0n)}.`
              } `
            : `Most you can lose: ${usd(cost)}. Most you can gain: ${most === undefined ? 'no limit' : usd(most)}. `)}
        Before gas.{' '}
        {btc
          ? `BTC price from Chainlink, ${formatExpiry(BigInt(btc.updatedAt))}, for display only. Worked out on your device.`
          : 'The BTC price feed is not answering, so today’s value is hidden.'}
      </p>
    </section>
  );
}

function Fact({ label, value, className }: { label: string; value: string; className?: string }) {
  return (
    <div>
      <span>{label}</span>
      <strong className={className}>{value}</strong>
    </div>
  );
}

const W = 640;
const H = 150;
const PAD = 14;

/** Profit at expiry against the BTC price: flat on one side of the strike, sloped on the other. */
export function PayoffChart({
  terms,
  cost,
  even,
  price,
  writer,
}: {
  terms: Terms;
  cost: bigint;
  even?: bigint;
  price?: bigint;
  writer: boolean;
}) {
  const strike = Number(terms.strike);
  const marks = [strike, even, price].filter((x) => x !== undefined).map(Number);
  const spread = Math.max(Math.max(...marks) - Math.min(...marks), strike * 0.1);
  const lo = Math.max(0, Math.min(...marks) - spread * 0.35);
  const hi = Math.max(...marks) + spread * 0.35;
  const at = (p: number) => {
    const edge = Math.max(0, terms.isCall ? p - strike : strike - p);
    const holder = (edge * Number(terms.size)) / 1e6 - Number(cost);
    return writer ? -holder : holder;
  };
  const line = [lo, strike, hi].map((p) => ({ p, y: at(p) }));
  const ys = [0, ...line.map((d) => d.y)];
  const [bottom, top] = [Math.min(...ys), Math.max(...ys)];
  const X = (p: number) => ((p - lo) / (hi - lo)) * W;
  const Y = (v: number) => PAD + ((top - v) / (top - bottom || 1)) * (H - 2 * PAD);

  return (
    <figure className="payoff-chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Profit at expiry for each BTC price">
        <line x1="0" x2={W} y1={Y(0)} y2={Y(0)} className="pc-zero" />
        {price !== undefined && <line x1={X(Number(price))} x2={X(Number(price))} y1="0" y2={H} className="pc-price" />}
        <polyline points={line.map((d) => `${X(d.p)},${Y(d.y)}`).join(' ')} className="pc-line" />
        <circle cx={X(strike)} cy={Y(at(strike))} r="4.5" className="pc-strike" />
        {even !== undefined && <circle cx={X(Number(even))} cy={Y(0)} r="4.5" className="pc-even" />}
      </svg>
      <figcaption className="muted small">
        <span className="pc-key pc-key-strike">strike</span>
        {even !== undefined && <span className="pc-key pc-key-even">break-even</span>}
        {price !== undefined && <span className="pc-key pc-key-price">BTC now</span>}
        <span>Profit at expiry, by BTC price</span>
      </figcaption>
    </figure>
  );
}
