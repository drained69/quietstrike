import { HAS_DEMO, RESALE } from '../lib/deployment';

const FEATURES: { title: string; body: string; doc: string; show?: boolean }[] = [
  {
    title: 'See your profit live',
    body: 'Break-even, what exercising would make now, and a payoff chart. Worked out in your browser, for your eyes only.',
    doc: 'profit',
  },
  {
    title: 'Sell by sealed bid',
    body: 'Invited buyers bid in secret. The highest bidder wins and pays the second-highest bid, or your hidden minimum.',
    doc: 'auction',
  },
  {
    title: 'Sell before expiry',
    body: 'Take a profit or cut a loss early. Your price is encrypted, and the option and the money change hands together.',
    doc: 'resale',
    show: !!RESALE,
  },
  {
    title: 'Get warned before expiry',
    body: 'Save a calendar reminder that never mentions your terms, and get a last-day warning when an option is worth money.',
    doc: 'profit',
  },
  {
    title: 'Let an auditor in',
    body: 'Give one wallet read-only access to your positions until a date you choose. They can’t move funds, and you can revoke it.',
    doc: 'share-access',
  },
  {
    title: 'Try it alone',
    body: 'A demo market maker on-chain writes options and runs auctions for you, so you don’t need a second wallet.',
    doc: 'quick-start',
    show: HAS_DEMO,
  },
];

/** What a trader can do here, each linking to how it works. */
export function Features() {
  return (
    <section className="section" id="features">
      <span className="chip">For traders</span>
      <h2 className="h2">Trade like a professional, without an audience.</h2>
      <div className="features">
        {FEATURES.filter((f) => f.show !== false).map((f) => (
          <a className="feature" key={f.title} href={`/docs#${f.doc}`}>
            <h3>{f.title}</h3>
            <p>{f.body}</p>
            <span className="feature-more">Learn more →</span>
          </a>
        ))}
      </div>
    </section>
  );
}
