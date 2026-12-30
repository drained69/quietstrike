import { breakEven, exerciseValue } from '../lib/profit';
import { formatUnits6 } from '../lib/format';
import { PayoffChart } from './ProfitView';

/** An example option, run through the same sums as the app. */
const TERMS = { isCall: true, size: 100_000n, strike: 50_000_000_000n, cost: 150_000_000n };
const BTC = 53_000_000_000n;
const PUBLIC: [string, string][] = [
  ['Holder', '0x90F7…b906'],
  ['Expires', 'Friday, 08:00 UTC'],
  ['Stage', 'Live'],
];

/** The same option twice: as the blockchain shows it to everyone, and as its holder reads it. */
export function Preview() {
  const value = exerciseValue(TERMS, BTC);
  const even = breakEven(TERMS);
  return (
    <div className="preview" role="group" aria-label="The same option, seen by everyone and by its holder">
      <div className="preview-card">
        <h2 className="preview-head">What everyone sees</h2>
        <dl>
          <Row label="Type" value="••••" cipher />
          <Row label="Size" value="0x9f3a…0500" cipher />
          <Row label="Strike" value="0x07bd…0500" cipher />
          <Row label="Premium" value="0xc8e1…0500" cipher />
          {PUBLIC.map(([label, v]) => (
            <Row key={label} label={label} value={v} />
          ))}
        </dl>
      </div>
      <div className="preview-card preview-yours">
        <h2 className="preview-head">
          What you see <span className="tag">example</span>
        </h2>
        <dl>
          <Row label="Type" value="Call" />
          <Row label="Size" value={`${formatUnits6(TERMS.size)} cBTC`} />
          <Row label="Strike" value={`${formatUnits6(TERMS.strike)} cUSDC`} />
          <Row label="Premium" value={`${formatUnits6(TERMS.cost)} cUSDC`} />
          <Row label="Profit if exercised now" value={`+${formatUnits6(value - TERMS.cost)} cUSDC`} good />
        </dl>
        <PayoffChart terms={TERMS} cost={TERMS.cost} even={even} price={BTC} writer={false} />
      </div>
    </div>
  );
}

function Row({ label, value, cipher, good }: { label: string; value: string; cipher?: boolean; good?: boolean }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd className={cipher ? 'cipher' : good ? 'ok-text' : undefined}>{value}</dd>
    </div>
  );
}
