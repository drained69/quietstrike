# Path to mainnet

Quietstrike runs on BSC testnet today. Nothing in the protocol is testnet-specific: `ZamaMultiChainConfig`
already resolves BSC mainnet (chain 56), and `ConfidentialOptions` takes any ERC-7984 token pair in its
constructor. This is what changes for production, and why.

## 1. Tokens

| Testnet                                         | Mainnet                                                                                                                                             |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| cBTC: our ERC-7984 wrapper around a faucet mBTC | A registry-listed confidential wrapper around real BTCB, checked against `ConfidentialTokenWrappersRegistry` the same way the UI checks cUSDC today |
| cUSDC: Zama's registry-listed cUSDCMock         | Zama's production confidential stablecoin (cUSDT or cUSDC)                                                                                          |
| `DemoMaker`                                     | Not deployed. It exists only so one person can try every flow on testnet                                                                            |

One `ConfidentialOptions` is deployed per pair; an option factory can index them.

## 2. Security

- **Independent audit** of `ConfidentialOptions` before any real collateral. The internal review is in
  [SECURITY_AUDIT.md](SECURITY_AUDIT.md): no Critical, High or Medium issues, four Low issues fixed.
- **No admin keys today.** The contract has no owner, no pause and no upgrade path. For a first mainnet release
  we would keep it that way, deploy per pair, and cap exposure through `MAX_SIZE` and `MAX_STRIKE` rather than
  add an admin who could freeze user funds. If a pause is required, it should only stop new writes, never
  exercise, refunds or settlement.
- **Source verification** on BscScan for every deployment (`npm run verify:bsc`).
- **Monitoring**: index `OptionWritten`, `OfferFunding`, `PurchaseRequested`, `AuctionClosed` and
  `OptionSettled`; alert on options stuck in `Pending` or `Awarding` (they need a KMS round trip, which anyone can
  relay).

## 3. Operations

- **Keeper for expiry.** Collateral returns to writers through `settle` or `settleExpired(ids)`, which anyone can
  call. A small keeper (a cron job reading `OptionWritten` events) settles expired options in batches; the UI
  already offers "Settle N expired".
- **Relaying public decryptions.** `confirmPurchase` and `settleAuction` need a KMS-signed result, fetched from the
  Zama relayer. The UI does this; a keeper can do it too, so a buyer who closes the tab never leaves an option in
  `Pending`.
- **Costs.** Every entry point fits under BSC's HCU caps with a wide margin; the heaviest, `writeOption`, uses
  5.3M of the 20M per-transaction budget (table in [SECURITY_AUDIT.md](SECURITY_AUDIT.md)).

## 4. Product

- **Composability.** `writeOptionFromHandles` lets vaults and structured products write options from ciphertexts
  they computed, such as an encrypted covered-call vault that sizes each strike from encrypted inventory.
- **Risk and compliance.** Encrypted portfolio totals plus Zama's delegated decryption let a desk give its risk
  officer or auditor read access to its exposure, with expiry and revocation, without making anything public.
- **Next features:** partial exercise, an option factory per pair, and a keeper network for settlement.
