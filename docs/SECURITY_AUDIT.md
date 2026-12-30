# Security review: Quietstrike contracts

**Scope:** `contracts/contracts/ConfidentialOptions.sol`, `contracts/contracts/DemoMaker.sol`,
`contracts/contracts/mocks/ConfidentialWrapper.sol`, `contracts/contracts/mocks/FaucetToken.sol`, and the
frontend checks that guard users from silent-zero transfers.
**Compiler:** solc 0.8.27, cancun, viaIR. **Libraries:** `@fhevm/solidity` 0.14.9, OpenZeppelin Confidential
Contracts 0.5.3, OpenZeppelin Contracts 5.6.
**Date:** December 2026.

> This is an internal review by the project, not an independent audit. It covers every external function line by
> line, and every fix is backed by a test. Before mainnet, the contracts need a third-party audit (see
> [MAINNET.md](MAINNET.md)).

## Summary

| ID          | Title                                                                | Severity      | Status                         |
| ----------- | -------------------------------------------------------------------- | ------------- | ------------------------------ |
| L-01        | Auction reserve could already be known to bidders                    | Low           | Fixed                          |
| L-02        | Auction bidders could buy at a premium they cannot see               | Low           | Fixed                          |
| L-03        | No public signal that an offer is unfunded                           | Low           | Fixed                          |
| I-01        | Writer could name themself as taker                                  | Informational | Fixed                          |
| I-02        | `BASE_UNIT` silently truncates for tokens with more than 19 decimals | Informational | Fixed                          |
| I-03        | A position could be transferred to the options contract itself       | Informational | Fixed                          |
| L-04        | "Settle N expired" could build a transaction over the gas cap        | Low           | Fixed                          |
| I-04        | UI used a cached balance after the permit was locked                 | Informational | Fixed                          |
| I-05        | A failed public "funded" check never retried                         | Informational | Fixed                          |
| I-06        | Contract errors reached users without their reason                   | Informational | Fixed                          |
| I-07        | A fast double click could send a transaction twice                   | Informational | Fixed                          |
| I-08        | The write form accepted terms the contract can never fund            | Informational | Fixed                          |
| I-09        | Setup could get stuck with only one of the two test tokens           | Informational | Fixed                          |
| I-10        | A demo auction could be joined too late to bid                       | Informational | Fixed                          |
| I-11        | The delegated view could show an undecrypted option as a put         | Informational | Fixed                          |
| I-12        | The option book did not scale with the number of options             | Informational | Fixed                          |
| A-01 … A-11 | Design trade-offs and platform limits                                | —             | Acknowledged, documented below |

No Critical, High or Medium issues were found; four Low issues were fixed. The core money paths (escrow, purchase, exercise, refunds,
settlement, Vickrey pricing) hold under every scenario reviewed, including ERC-7984's silent-zero transfers.

## Method

1. **State machine.** For each of the 8 statuses, listed which functions can enter and leave it and checked that
   no path leaves funds stranded or lets a status be skipped (`Open → Pending → Active → Settled`,
   `Open → Auction → Awarding → Active | Open`, `Open → Cancelled`).
2. **Token flows.** Traced every `confidentialTransferFrom` and `confidentialTransfer`. The contract only pulls
   from `msg.sender` and always credits what a transfer _returned_, never what it asked for. For every escrowed
   handle, checked that it leaves exactly once (pay out, or refund).
3. **Silent zero transfers.** ERC-7984 moves an encrypted 0 instead of reverting on a short balance. Checked
   each pull for what happens when the writer, buyer, bidder or exerciser is short: the `funded`, `purchaseOk`
   and exercise `ok` ebools catch all four, and the matching refunds return exactly what moved.
4. **FHE arithmetic.** `mulDiv` bounds (`MAX_SIZE × MAX_STRIKE / BASE_UNIT` fits in `uint64` at 6 decimals),
   `FHE.sub` in the Vickrey refund (price ≤ winning bid holds because the second bid ≤ best and the reserve ≤
   best), and the new running totals (every subtraction mirrors an earlier addition of the same handle).
5. **ACL.** For every stored handle, listed who receives `FHE.allow`, and checked that fresh handles (zeros
   after cancel or settle, new totals, new collateral after exercise) are re-granted, so parties never lose read
   access.
6. **Public decryption.** `confirmPurchase` and `settleAuction` verify the KMS proof against the **stored**
   handle, so a forged clear value or a replayed proof from an earlier purchase reverts.
7. **Reentrancy and external calls.** Every token-moving function is `nonReentrant`; the pair tokens are
   immutable and trusted; the receiver hook only accepts calls from the two pair tokens.
8. **Information flow.** For each revert and each public value, asked what an observer learns about encrypted
   terms. Out-of-range terms make an offer unfunded instead of reverting, so a revert never leaks a term.
9. **Tests.** 38 end-to-end tests on the FHEVM mock, including the HCU budget of every entry point against BSC
   testnet's live caps.

`OptionResale.sol` was added after this review and reviewed separately: see [Resale review](#resale-review).

## Resale review

`contracts/contracts/OptionResale.sol`, reviewed line by line by the project on 30 December 2026, with the 12 tests in
`contracts/test/OptionResale.ts`. No Critical, High or Medium issues were found. Like the rest of this document, it is
not an independent audit.

**What holds.** The option and the money leave in one transaction (`settleSale`), or neither does. The KMS proof is checked
against the stored handle. A payment only counts if it equals the price _and_ the option is unexercised, both checked on
ciphertexts. While an option is deposited its holder is the contract, so nobody can overwrite a live listing. Invitations
belong to one listing round. A payment still pending at expiry is refunded without any decryption.

| ID   | Topic                                        | Severity | Status and reasoning                                                                                                                                                                                                                                                                                                                                                                                |
| ---- | -------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R-01 | An option sent without listing it first      | Low      | Acknowledged. The options contract has no transfer callback, so an option sent straight here has no seller on record. If an earlier holder left an unfinished listing, that person could withdraw it. The app always lists first, checks the listing on-chain before moving the option, and refuses this address in "Give this option to another wallet". Direct contract callers must do the same. |
| R-02 | An invited buyer can hold up a sale          | Low      | Acknowledged. A wrong payment puts the sale in `Pending` until anyone settles it with a KMS proof, and the seller cannot withdraw meanwhile. Close to expiry, or if the KMS is down, the seller could miss the chance to exercise. Only wallets the seller invited can do it.                                                                                                                       |
| R-03 | A valid sale nobody settles before expiry    | Low      | Acknowledged. The buyer is refunded and the option expires, so the seller loses its value. Anyone can settle, the seller included, and the app does so right after payment.                                                                                                                                                                                                                         |
| R-04 | Access given to an invited buyer is for good | —        | Platform limit. Zama's ACL has no revoke for `FHE.allow`. The app says so before every invitation.                                                                                                                                                                                                                                                                                                  |

## Interface review

The app was reviewed on the same day, with automated accessibility checks (axe-core) on every page.

| ID   | Title                                                                    | Status |
| ---- | ------------------------------------------------------------------------ | ------ |
| U-01 | The site could be framed by another page (clickjacking)                  | Fixed  |
| U-02 | Options that failed to load were shown as an empty book                  | Fixed  |
| U-03 | A failed decryption left "decrypting…" on screen with no way to retry    | Fixed  |
| U-04 | Declining the decryption signature in the book gave no feedback          | Fixed  |
| U-05 | After a wallet switch, a row could show the previous attempt's error     | Fixed  |
| U-06 | An unexpected error left a blank page                                    | Fixed  |
| U-07 | Low text contrast, missing page heading, steps not reachable by keyboard | Fixed  |

## Findings

### L-01: Auction reserve could already be known to bidders (fixed)

`startAuction` turns the offer's premium into the auction's secret reserve. It only checked that the offer was
`Open`. If the writer had named a taker, or had shared the terms with a maker through `shareTerms`, those
addresses could already decrypt the premium, so a bidder could know the "secret" reserve. That contradicts the
contract's stated guarantee that bidders "never see the reserve".

**Fix.** The contract counts the addresses that can read the premium (`premiumViewers`). `startAuction` reverts
with `TermsAlreadyShared` unless that count is zero, and the UI hides the auction button and explains why.
**Test:** `keeps the auction reserve secret: no auction once anyone can read the premium`.

### L-02: Auction bidders could buy at a premium they cannot see (fixed)

Inviting a bidder used to set `isApprovedTaker`, the same flag that allows a purchase. If an auction ended with no
winning bid, the offer returned to `Open` and every invited bidder could call `buyOption`. With the operator flow,
that pulls `o.premium`, an amount the bidder was never allowed to decrypt.

**Fix.** Bidders get a separate `isInvitedBidder` flag, checked by `_placeBid`. Buying still needs
`isApprovedTaker`, which only comes with full terms (`_allowTerms`). After a failed auction, the writer can sell
to a bidder in the open with `shareTerms`. **Test:** `never lets an auction bidder buy at the reserve they cannot
see`.

### L-03: No public signal that an offer is unfunded (fixed)

A writer whose shielded balance is short creates an offer whose collateral is an encrypted zero. The buyer only
found out after paying the premium into escrow and waiting for the KMS round trip (the purchase then fails and
refunds). A careless or malicious writer could keep buyers cycling through failed purchases.

**Fix.** `writeOption` makes the `funded` ebool publicly decryptable and emits `OfferFunding`. Anyone can now
check, with a KMS-signed result, that an offer is fully collateralised before paying. The bit says nothing about
the terms beyond "in range", and nothing about call vs put. The UI shows "funded in full ✓" or "unfunded" and
hides Buy and Bid on unfunded offers. **Test:** `publishes whether an offer is funded, to anyone, without
revealing the terms`.

### I-01: Writer could name themself as taker (fixed)

`shareTerms` rejected the writer as taker, but `writeOption` did not. It was harmless (a writer paying their own
premium), but inconsistent. `_write` now reverts with `InvalidAddress`. **Test:** `refuses a writer naming
themself as taker`.

### I-02: `BASE_UNIT` truncation (fixed)

`uint64(10 ** decimals)` silently truncates above 19 decimals. ERC-7984 wrappers cap at 6 decimals, so this was
unreachable with the deployed tokens, but the constructor now reverts with `UnsupportedDecimals` above 18.

### I-03: Position transfer to the contract itself (fixed)

`transferPosition(id, address(options))` would make the option unexercisable, a self-inflicted loss.
`transferPosition` now rejects it. **Test:** `rejects a position transfer to the contract itself`.

### L-04: "Settle N expired" could build a transaction over the gas cap (fixed)

`settleExpired` settles a caller-supplied list. Each settlement costs about 1.7M gas and 1.8M HCU (it returns both
collateral legs and updates the writer's and holder's encrypted totals). The UI sent every expired id in one
transaction, so with ten or more expired options the transaction would exceed the 16.7M per-transaction gas cap
(EIP-7825) and revert, and nobody could settle from the UI.

**Fix.** The UI settles at most 5 options per transaction ("Settle 5 of 9 expired", then "Settle 4 expired"). A
worst-case batch of 5 (same writer, same holder, all bought) measures 9.1M HCU, 1.24M depth and 8.4M gas. **Test:**
`fits a full UI batch under the BSC HCU caps`, which also asserts the gas cap.

### I-04: UI used a cached balance after the permit was locked (fixed)

After Lock, the write form and the book kept using the last decrypted balance to block payments, while also
asking the user to sign the permit. Balance checks now only use a balance the wallet can currently decrypt.

### I-05: A failed public "funded" check never retried (fixed)

If the relayer request for an offer's public funded bit failed, the row showed "checking…" indefinitely and the Buy
button stayed visible. The row now says "check failed" with a retry link.

### Second pass: application findings (all fixed)

A second full read of the contracts found no new issue that puts funds at risk. The same pass over the frontend found seven
Informational issues. The fixes were tested in the browser on BSC testnet unless noted.

- **I-06.** The app looked for contract error names in text that does not contain them, so users saw only "reverted". Errors are
  now decoded and explained. Calls are also simulated first, so a call that would revert costs no gas.
- **I-07.** Buttons stayed active while a transaction was pending. A second payment would have been rejected or refunded, but a
  shield or faucet mint could run twice. Controls now lock, and a synchronous guard blocks a second click.
- **I-08.** Zero, out-of-range or dust terms passed the form and produced an offer that can never be funded. The form now checks
  the contract's own limits, and refuses the writer's own address as buyer.
- **I-09.** Setup counted as complete with either token, and a retry hit the first faucet's cooldown. Each token is now tracked
  separately, and only what is missing is requested.
- **I-10.** Joining an auction seconds before it closed spent the 10-minute cooldown on an auction the user could not bid in.
  With under 90 seconds left, the app waits for it to end and then starts a new one.
- **I-11.** After typing another delegator address, earlier results could be shown against the new wallet's options, with an
  unknown type shown as a put. Results are now cleared, and an unknown type shows as hidden.
- **I-12.** The book rendered every option and split its reads into many small RPC requests. It now shows 20 at a time and
  batches reads. Checked by type-check and build; paging has not been exercised with more than 20 options.

## Acknowledged design trade-offs

| ID   | Topic                                                 | Notes                                                                                                                                                                                                                                                                        |
| ---- | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A-01 | Liveness depends on Zama's KMS                        | `Pending` and `Awarding` need a KMS-signed public decryption to move on. Anyone can relay it, and the values are publicly decryptable, so no party can block it. `settle` only handles `Open` and `Active`; a `Pending` option past expiry is refunded by `confirmPurchase`. |
| A-02 | ACL grants are permanent                              | FHE ACL cannot be revoked. A previous holder (after `transferPosition`), approved takers and invited bidders keep read access to the terms they were shown. Use fresh addresses for sensitive positions.                                                                     |
| A-03 | A bidder learns whether their own bid met the reserve | A bid under the reserve is refunded at once, which the bidder sees in their own balance. One bid per address and invitation-only auctions limit probing.                                                                                                                     |
| A-04 | Approved takers can start purchases they cannot fund  | Each attempt makes an offer `Pending` until the KMS round trip completes. Only addresses the writer approved can do this.                                                                                                                                                    |
| A-05 | Token trust                                           | The pair is immutable. On BSC testnet the quote token is Zama's cUSDCMock, an upgradeable proxy that Zama controls.                                                                                                                                                          |
| A-06 | Demo maker                                            | `DemoMaker` writes options with public constant terms (encrypted on-chain with `FHE.asEuint64`), has no owner, and keeps the premiums and payments it receives. It exists only for the testnet demo.                                                                         |
| A-07 | Metadata                                              | Addresses, token pair, expiry, lifecycle stage and timing are public.                                                                                                                                                                                                        |
| A-08 | One auction per offer                                 | A failed auction returns the offer to `Open`. It can then be sold by RFQ, or cancelled and rewritten.                                                                                                                                                                        |
| A-09 | Collateral returns need a transaction                 | After expiry anyone can call `settle` or `settleExpired(ids)` (batch, skips ineligible ids). There is no on-chain scheduler; a keeper or the UI's "Settle N expired" button triggers it.                                                                                     |
| A-10 | Shill bidding                                         | A writer can invite a wallet they control and bid to raise the second price. They cannot see other bids, and risk winning their own option. This is inherent to seller-invited Vickrey auctions.                                                                             |
| A-11 | Base tokens with fewer than 6 decimals                | `MAX_SIZE` and `MAX_STRIKE` keep the notional inside `uint64` for 6 or more decimals. The constructor does not enforce that minimum. The deployed pair uses 6; a future deployment must not use fewer.                                                                       |

## New code reviewed in this pass

- **`writeOptionFromHandles`.** Lets contracts write options from ciphertexts they hold. Requires
  `FHE.isSenderAllowed` on all four handles, so a caller cannot reuse someone else's ciphertexts (tested), and
  the FHE library re-checks each handle's type when it is used.
- **Encrypted portfolio totals.** Per address: collateral locked as writer and claimable as holder, both tokens.
  Updated on write, confirm, auction award, transfer, exercise (only what actually left escrow), cancel and
  settle. Each update re-grants the owner's ACL. Tested through every transition, including a failed second
  exercise.
- **`settleExpired`.** Loops over caller-supplied ids and settles only eligible ones, so a bad id cannot revert
  the batch.
- **`DemoMaker`.** No owner and no withdrawal path. A 10-minute cooldown per address and action. Tops up from the public mBTC
  faucet, and if the faucet is on cooldown it still writes, and the public funded bit shows the offer as unfunded.

## HCU budget (BSC testnet caps: 20,000,000 per transaction, 5,000,000 depth)

| Entry point                                      |       HCU |     Depth |
| ------------------------------------------------ | --------: | --------: |
| `writeOption`                                    | 5,320,288 | 3,274,000 |
| `buyOption`                                      |   731,032 |   369,000 |
| `confirmPurchase`                                |   910,128 |   369,000 |
| `exercise`                                       | 4,632,258 | 1,018,000 |
| Buy with `confidentialTransferAndCall`           | 1,589,128 |   776,000 |
| `cancelOffer`                                    | 1,496,128 |   369,000 |
| Sealed bid                                       | 2,159,160 |   783,000 |
| `closeAuction`                                   |   225,032 |   225,000 |
| `settleAuction`                                  | 1,876,096 |   804,000 |
| `withdrawBid`                                    |   586,064 |   369,000 |
| `settleExpired`, 5 options (the UI's batch size) | 9,100,640 | 1,237,000 |
| `DemoMaker.requestOption`                        | 5,537,544 | 3,274,032 |
| `DemoMaker.requestAuction`                       | 6,192,416 | 3,343,032 |
