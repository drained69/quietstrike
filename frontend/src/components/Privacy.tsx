export const PRIVACY_ROWS: [string, string, string][] = [
  [
    'Strike, size, premium',
    'Encrypted (euint64)',
    'Writer, named taker, RFQ takers the writer approves, holder, and anyone they delegate to',
  ],
  ['Notional and exercise cost', 'Computed on ciphertexts (FHE.mulDiv)', 'Writer, taker, holder'],
  ['Collateral locked', 'Encrypted, what the transfer actually moved', 'Writer, holder'],
  ['Whether the holder exercised', 'Encrypted (ebool), updated with FHE.select', 'Writer, holder'],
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
  ['Terms after expiry', 'Publicly decryptable only if writer and holder both agree', 'Everyone, with a KMS proof'],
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
    'Writer, taker, holder',
  ],
  ['Addresses, pair, expiry, stage', 'Public metadata', 'Everyone'],
];

export function Privacy() {
  return (
    <section className="section" id="privacy">
      <span className="chip">Privacy model</span>
      <h2 className="h2">What stays encrypted, and who can decrypt it.</h2>
      <p className="lede left">
        Public option books leak strategy: anyone can see a fund's hedges and push the price toward a visible strike.
        Here, the economic terms never appear in plaintext on-chain. Access is granted per address with Zama's ACL, and
        users decrypt with a signed permit through the relayer.
      </p>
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
