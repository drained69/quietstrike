import { RESALE } from '../lib/deployment';

export const PRIVACY_ROWS: [string, string, string][] = [
  [
    'Strike, size, premium',
    'Encrypted (euint64)',
    'Writer, holder, buyers the writer offers it to, and anyone they delegate to. Invited auction bidders see all but the premium',
  ],
  ['Notional and exercise cost', 'Computed on ciphertexts (FHE.mulDiv)', 'The same people, bidders included'],
  ['Collateral locked', 'Encrypted, what the transfer actually moved', 'Writer, holder'],
  [
    'Whether the holder exercised',
    'Encrypted (ebool), updated with FHE.select',
    RESALE ? 'Writer, holder, and buyers invited to a resale' : 'Writer, holder',
  ],
  [
    'Every token amount moved',
    'ERC-7984 confidential transfers',
    'Sender, receiver, and an observer the account owner names',
  ],
  [
    'Sealed bids, best bid, reserve',
    'Encrypted; best and second-best kept with FHE.max / FHE.select, leader as an eaddress',
    'Each bidder their own bid; clearing price: writer and winner. Only the winner address is decrypted',
  ],
  ...(RESALE
    ? ([
        [
          'Resale price',
          'Encrypted (euint64). One public bit says whether a payment was accepted',
          'Seller and the buyers they invite, who can also read the terms',
        ],
      ] as [string, string, string][])
    : []),
  [
    'Terms of a closed option',
    'Encrypted unless writer and holder both agree to publish (the writer alone if it was never sold)',
    'Everyone once published, with a KMS proof',
  ],
  [
    'Offer funded?',
    'One bit per offer, publicly decryptable so nobody buys an option that cannot activate',
    'Everyone',
  ],
  ['Purchase funded?', 'One bit, publicly decrypted and checked with KMS signatures', 'Everyone'],
  [
    'Your portfolio totals',
    'Encrypted running sums of collateral you locked and collateral you can claim (FHE.add / FHE.sub)',
    'You, and anyone you delegate to',
  ],
  [
    'Call or put',
    'Encrypted (ebool). Both tokens move on every write and exercise, so even the token flow is the same',
    'The same people as size and strike',
  ],
  ['Addresses, pair, expiry, stage', 'Public metadata', 'Everyone'],
];

const PRIVATE = [
  'Whether it is a call or a put',
  'Size, strike and premium',
  'Collateral, and what exercising costs',
  'Whether it was exercised',
  'Every bid, even from other bidders, and the auction’s minimum',
  ...(RESALE ? ['The price an option is resold for'] : []),
];
const PUBLIC = [
  'Wallet addresses, including who is invited and who wins an auction',
  'The token pair and the expiry date',
  'The stage of each trade, when it happened, and how many bids came in',
  'Yes or no: is the collateral there, and did the buyer pay',
];

export function Privacy() {
  return (
    <section className="section" id="privacy">
      <span className="chip">Privacy</span>
      <h2 className="h2">What stays private, and what doesn’t.</h2>
      <p className="lede left">
        On a public option book, anyone can see a fund's hedges and push the price toward a visible strike. Here the
        terms stay encrypted. Only the people in a trade, and those they bring in, can read them.
      </p>
      <div className="sides">
        <div className="side side-private">
          <h3>Only the people in the trade</h3>
          <ul>
            {PRIVATE.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </div>
        <div className="side">
          <h3>Everyone</h3>
          <ul>
            {PUBLIC.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </div>
      </div>
      <details className="tech-table">
        <summary>See every value, how it is stored and who can decrypt it</summary>
        <div className="table">
          <div className="tr th">
            <div>Value</div>
            <div>On-chain form</div>
            <div>Who can decrypt</div>
          </div>
          {PRIVACY_ROWS.map(([a, b, c]) => (
            <div className="tr" key={a}>
              <div>{a}</div>
              <div className="mono">{b}</div>
              <div>{c}</div>
            </div>
          ))}
        </div>
      </details>
      <h3 className="pq-title">Private later, not just today.</h3>
      <p className="lede left">
        Anyone can copy on-chain data now and try to decrypt it years from now with a quantum computer. Quietstrike's
        encrypted terms, bids and balances use Zama's TFHE, which is built on lattice problems believed to resist
        quantum attacks. Wallet and blockchain signatures are not post-quantum yet.{' '}
        <a href="/docs#post-quantum">What is covered</a>
      </p>
    </section>
  );
}
