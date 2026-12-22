# Quietstrike: confidential options on BNB Chain

**Physically settled, fully collateralised options whose size, strike and premium stay encrypted with Zama FHE.**

A writer locks collateral and sells someone the right to swap at a strike before expiry. Only the writer and
their counterparty can decrypt the terms. Settlement is a physical swap that either fully happens or fully
refunds, so the contract never needs a price oracle.

Built for the **BNB Privacy Hackathon, Zama track: Confidential Onchain Finance.**

**Live demo: https://quietstrike.vercel.app** (MetaMask on BSC testnet). The app walks a new wallet through gas, test
tokens, the decryption permit, shielding and approval, then offers an on-chain **demo market maker**, so a judge
with one wallet can buy, exercise and win a sealed-bid auction alone.

| Contract (BSC testnet)                   | Address                                                                                                                             |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| ConfidentialOptions                      | [`0xb07186381BE80Efda7B25022f428079c9913Ce9a`](https://testnet.bscscan.com/address/0xb07186381BE80Efda7B25022f428079c9913Ce9a#code) |
| DemoMaker (demo counterparty)            | [`0x23f3BDE4727cC8d6c517fC9b2370A1aB3E27acB7`](https://testnet.bscscan.com/address/0x23f3BDE4727cC8d6c517fC9b2370A1aB3E27acB7#code) |
| cBTC (ERC-7984 wrapper, observer access) | [`0xe750e811ccE4de68DEe2aC483EE7cAc8ED76875b`](https://testnet.bscscan.com/address/0xe750e811ccE4de68DEe2aC483EE7cAc8ED76875b)      |
| cUSDC (Zama's official cUSDCMock)        | [`0xbD875FBC6048461f703691793049Da082CeF9e78`](https://testnet.bscscan.com/address/0xbD875FBC6048461f703691793049Da082CeF9e78)      |
| mBTC (faucet ERC-20)                     | [`0x6cD2C356fb51ACAc258652E379794F654631e74C`](https://testnet.bscscan.com/address/0x6cD2C356fb51ACAc258652E379794F654631e74C)      |
| USDCMock (Zama's, open mint)             | [`0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC`](https://testnet.bscscan.com/address/0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC)      |

All four Quietstrike contracts are source-verified as exact matches on Sourcify. ConfidentialOptions and DemoMaker are also
verified on BscScan (links above); see Sourcify for [cBTC](https://sourcify.dev/server/repo-ui/97/0xe750e811ccE4de68DEe2aC483EE7cAc8ED76875b)
and [mBTC](https://sourcify.dev/server/repo-ui/97/0x6cD2C356fb51ACAc258652E379794F654631e74C).

|               |                                                                                                                                              |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Chain         | BSC testnet (chain 97), on the Zama Protocol                                                                                                 |
| Contracts     | `contracts/`: Hardhat 3, `@fhevm/solidity` 0.14, OpenZeppelin Confidential Contracts (ERC-7984)                                              |
| Frontend      | `frontend/`: React + Vite, wagmi, `@zama-fhe/react-sdk` 3.9                                                                                  |
| Tests         | 38 passing end-to-end tests on the FHEVM mock: HCU budget, call/put indistinguishability, sealed-bid auctions, portfolio totals, audit fixes |
| Security      | Internal review, no Critical/High/Medium findings, 4 Low fixed: [docs/SECURITY_AUDIT.md](docs/SECURITY_AUDIT.md)                             |
| Mainnet plan  | [docs/MAINNET.md](docs/MAINNET.md)                                                                                                           |
| Quote asset   | Zama's official **cUSDCMock**, listed in the BSC testnet wrapper registry                                                                    |
| Zama coverage | Every Zama tool reviewed: see [docs/ZAMA_INTEGRATION.md](docs/ZAMA_INTEGRATION.md)                                                           |

---

## Why this needs FHE

On a public chain, an options book leaks strategy. A treasury writing covered calls shows its hedge. A market
maker's quotes are copyable. A visible strike is a target that someone can push the price toward. Existing
on-chain options also need an oracle to settle, which adds a trust and manipulation surface.

Quietstrike keeps the economics encrypted end to end and removes the oracle completely:

- **Covered call:** the writer locks `size` cBTC. The holder may pay `size × strike` cUSDC and take the cBTC.
- **Cash-secured put:** the writer locks `size × strike` cUSDC. The holder may deliver `size` cBTC and take the cUSDC.

The holder exercises only when it pays off for them, so the market decides moneyness, not an oracle.

**Even call vs put is encrypted.** The direction is an `ebool`, and every write and every exercise moves _both_
tokens: the leg a call doesn't need is an encrypted zero, chosen with `FHE.select`. A covered call and a
cash-secured put produce the same calls, the same events and the same token transfers, so an observer cannot
tell whether a desk is buying protection or selling upside. The test suite checks this directly: the event
footprint of a call write/exercise equals the put's.

**Sealed-bid RFQ.** Instead of naming a price, a writer can auction an offer to invited market makers. Each bid
is an encrypted `confidentialTransferAndCall`. The contract keeps the best bid, the second-best bid and the
leading bidder (an `eaddress`) as ciphertexts, updated with `FHE.max` and `FHE.select`, so nobody (the writer
included) ever sees a bid. Bids under the writer's encrypted reserve are refunded by the token in the same
transaction. When bidding closes, only the **winner's address** is publicly decrypted and verified with a KMS
proof. The winner pays the **second-highest bid** (never below the reserve, a Vickrey auction): honest bidding
is the best strategy, and the winner's own bid is never revealed. Losers withdraw their escrow.

---

## How Zama is used, step by step

| Step                                                                                                                                                                             | Zama feature                                                                                                                                    | Where                                                                                  |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Writer encrypts size, strike and premium in the browser with **one input proof**                                                                                                 | `useEncrypt` → `FHE.fromExternal` ×3                                                                                                            | `WriteOption.tsx`, `writeOption()`                                                     |
| Range checks on encrypted terms (no reverts, so nothing leaks)                                                                                                                   | `FHE.gt`, `FHE.le`, `FHE.and`                                                                                                                   | `writeOption()`                                                                        |
| Notional computed **on ciphertexts** with a widened intermediate                                                                                                                 | `FHE.mulDiv(euint64, euint64, uint64)`                                                                                                          | `writeOption()`                                                                        |
| Collateral, premium and exercise payments are real ERC-7984 transfers                                                                                                            | `confidentialTransferFrom`, operators, `FHE.allowTransient`                                                                                     | throughout                                                                             |
| Handles ERC-7984's "insufficient balance moves 0" behaviour                                                                                                                      | compare transferred vs required with `FHE.eq`, store a `funded` ebool                                                                           | `writeOption()`, `buyOption()`                                                         |
| Per-address access to terms: writer, named taker, RFQ takers, holder                                                                                                             | `FHE.allow`, `FHE.allowThis` (ACL)                                                                                                              | `_allowTerms`, `shareTerms()`                                                          |
| Purchase confirmed by **one public-decryption bit**, verified on-chain against the stored handle                                                                                 | `FHE.makePubliclyDecryptable` + `FHE.checkSignatures` (KMS proof)                                                                               | `buyOption()`, `confirmPurchase()`, `useDecryptPublicValues`                           |
| Atomic, oracle-free exercise: deliver, pay or refund, with no visible branch                                                                                                     | `FHE.select`, `FHE.not`, `FHE.or`                                                                                                               | `exercise()`                                                                           |
| Users read balances and terms with an EIP-712 permit through the relayer                                                                                                         | `useGrantPermit`, `useDecryptValues`, `useConfidentialBalance`                                                                                  | `Wallet.tsx`, `OptionBook.tsx`                                                         |
| Shield and unshield (two-phase unwrap with a proven public decryption)                                                                                                           | `ERC7984ERC20Wrapper`, `useShield`, `useUnshield`                                                                                               | `ConfidentialWrapper.sol`, `Wallet.tsx`                                                |
| Chain config with no hard-coded protocol addresses                                                                                                                               | `ZamaMultiChainConfig` (BSC testnet / mainnet)                                                                                                  | all contracts                                                                          |
| **One-transaction buy and exercise**, no operator approval: the contract is an ERC-7984 receiver and returns an encrypted `ok`, so the token refunds a wrong amount itself       | `IERC7984Receiver`, `confidentialTransferAndCall`, `useConfidentialTransferAndCall`                                                             | `onConfidentialTransferReceived()`, `OptionBook.tsx`                                   |
| **Selective disclosure**: after expiry, writer and holder can jointly make the terms public with a KMS proof anyone can verify                                                   | `FHE.makePubliclyDecryptable` on `euint64`, `useDecryptPublicValues`                                                                            | `discloseTerms()`, `OptionBook.tsx`                                                    |
| **Delegated read access** for a risk or compliance officer, with expiry and revoke; the delegate reads the book with their own key                                               | ACL user-decryption delegation, `useDelegateDecryption`, `useDelegationStatus`, `useRevokeDelegation`, `useDelegatedDecryptValues`              | `AccessPanel.tsx`                                                                      |
| **Auditor on a token account**                                                                                                                                                   | `ERC7984ObserverAccess`                                                                                                                         | `ConfidentialWrapper.sol`, `AccessPanel.tsx`                                           |
| Settles in **Zama's registry-listed confidential USDC**; the UI verifies tokens against the registry                                                                             | `ConfidentialTokenWrappersRegistry`, `useIsConfidentialTokenValid`                                                                              | `ConfidentialOptionsBsc.ts`, `Wallet.tsx`                                              |
| Recovery of an unshield interrupted between its two transactions; one-click wipe of decryption keys                                                                              | `usePendingUnshield`, `useResumeUnshield`, `useRevokePermits`                                                                                   | `Wallet.tsx`                                                                           |
| **Sealed-bid auction**: running best, second-best and leader kept as ciphertexts; reserve hidden from bidders; only the winner's address decrypted; winner pays the second price | `FHE.max`, `FHE.ge`, `FHE.gt`, `FHE.select` on `eaddress`, `FHE.asEaddress`, `FHE.sub`, `makePubliclyDecryptable(eaddress)` + `checkSignatures` | `startAuction()`, `_placeBid()`, `closeAuction()`, `settleAuction()`, `OptionBook.tsx` |
| **Public funded bit per offer**: anyone checks, with a KMS proof, that an offer's collateral moved in full before paying                                                         | `FHE.makePubliclyDecryptable(ebool)`, `useDecryptPublicValues`                                                                                  | `_write()`, `OptionBook.tsx`                                                           |
| **Encrypted portfolio totals**: per address, collateral locked as writer and claimable as holder, updated on every transition and readable only by the owner or a delegate       | `FHE.add`, `FHE.sub`, `FHE.select`, ACL                                                                                                         | `portfolioOf()`, `Wallet.tsx`                                                          |
| **Composable writes** from ciphertexts another contract holds                                                                                                                    | `FHE.isSenderAllowed`, `FHE.allowTransient`                                                                                                     | `writeOptionFromHandles()`, `DemoMaker.sol`                                            |
| **Keyless demo counterparty**: writes options and runs auctions on-chain, encrypting its (public) demo terms in Solidity                                                         | `FHE.asEuint64`, `FHE.asEbool`                                                                                                                  | `DemoMaker.sol`                                                                        |
| Every entry point measured against the **live BSC testnet HCU caps** (20M per tx, 5M depth)                                                                                      | `fhevm.computeTransactionHCU`, `HCULimit`                                                                                                       | `test/ConfidentialOptions.ts`                                                          |

### HCU cost per transaction

Measured by the test suite; the caps are read from BSC testnet's `HCULimit` contract.

| Entry point                                                                 |            HCU |         Depth |
| --------------------------------------------------------------------------- | -------------: | ------------: |
| `writeOption` (encrypted type + 3 terms, `mulDiv`, pulls both legs, totals) |      5,320,288 |     3,274,000 |
| `buyOption` (operator flow)                                                 |        731,032 |       369,000 |
| `confirmPurchase`                                                           |        910,128 |       369,000 |
| `exercise` (pulls both legs, pays both legs, totals)                        |      4,632,258 |     1,018,000 |
| Buy with `confidentialTransferAndCall`                                      |      1,589,128 |       776,000 |
| `cancelOffer` (returns both legs)                                           |      1,496,128 |       369,000 |
| Sealed bid (`confidentialTransferAndCall`)                                  |      2,159,160 |       783,000 |
| `closeAuction`                                                              |        225,032 |       225,000 |
| `settleAuction` (second price, refund, pay writer)                          |      1,876,096 |       804,000 |
| `withdrawBid`                                                               |        586,064 |       369,000 |
| `settleExpired`, 5 options (the UI's batch size)                            |      9,100,640 |     1,237,000 |
| `DemoMaker.requestOption`                                                   |      5,537,544 |     3,274,032 |
| `DemoMaker.requestAuction`                                                  |      6,192,416 |     3,343,032 |
| **Cap per transaction**                                                     | **20,000,000** | **5,000,000** |

Gas measured on BSC testnet (at 0.1 gwei, the heaviest costs about 0.0003 tBNB): `requestOption` 2,752,462, `requestAuction` 2,739,577, `confirmPurchase` 1,189,977, `closeAuction` 223,163, `cancelOffer` 1,017,162, `writeOption` 2,342,790, `settleAuction` 1,563,848, `exercise` 2,861,271; buying or bidding with `confidentialTransferAndCall` 1.2M to 1.3M.

### Lifecycle

```
Open ──buy†──▶ Pending ──confirmPurchase(bit, KMS proof)──▶ Active ──exercise*──▶ (expiry) ──settle / settleExpired──▶ Settled ──discloseTerms‡
 │                 └── bit = false ─▶ refund buyer, back to Open
 ├── cancelOffer ──▶ Cancelled ──discloseTerms‡
 └── startAuction ──▶ Auction ──bid§── (bidding ends) ──closeAuction──▶ Awarding ──settleAuction(winner, KMS proof)──▶ Active
                                                                            └── no winning bid ─▶ back to Open

† either confidentialTransferAndCall to the contract (one tx) or buyOption after setOperator
* needs the desk as operator on both tokens; can be retried; a short payment is refunded
‡ optional; reveals call/put, size, strike and premium once every party agrees
§ confidentialTransferAndCall(ACTION_BID); losers call withdrawBid after settlement
```

---

## Confidentiality design

| Value                                          | On-chain form                                                    | Who can decrypt                                                                          |
| ---------------------------------------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Call or put                                    | `ebool`; both tokens move on every write and exercise            | Writer, named taker, approved RFQ takers, holder                                         |
| Strike, size, premium                          | `euint64`                                                        | Writer, named taker, RFQ takers the writer approves, holder, and anyone they delegate to |
| Notional / exercise cost                       | `euint64` computed with `FHE.mulDiv`                             | Writer, taker, holder                                                                    |
| Collateral still locked                        | two `euint64` legs (cBTC, cUSDC), one of them zero               | Writer, holder                                                                           |
| Exercised?                                     | `ebool`, updated with `FHE.select`                               | Writer, holder                                                                           |
| Every token amount moved                       | ERC-7984 confidential transfers                                  | Sender, receiver, and an observer the account names (cBTC)                               |
| Terms after expiry                             | publicly decryptable only if writer and holder both agree        | Everyone, with a KMS proof                                                               |
| Offer funded?                                  | **one bit** per offer, publicly decryptable                      | Everyone                                                                                 |
| Purchase funded?                               | **one bit**, publicly decrypted and verified with KMS signatures | Everyone                                                                                 |
| Your portfolio totals                          | `euint64` running sums per token                                 | You, and anyone you delegate to                                                          |
| Addresses, token pair, expiry, lifecycle stage | plaintext                                                        | Everyone                                                                                 |

What we deliberately reveal and why:

- **The funded bit.** Whether a writer's collateral moved in full. Without it, buyers would pay into escrow for
  offers that can never activate. It reveals nothing about the terms beyond "in range", and nothing about call
  vs put.
- **The purchase bit.** A plaintext state machine needs to know whether a sale happened. Without it, an unfunded
  buyer could lock a writer's collateral until expiry. Revealing "premium and collateral both moved" says nothing
  about the amounts.
- **Exercise success is NOT revealed.** A failed exercise refunds through the same transfers a successful one
  pays out through, so observers cannot tell which happened.

Known metadata leaks: timing, the addresses of counterparties, and the fact that an option exists on a given
pair. For high-sensitivity desks, use fresh addresses per position (`transferPosition` moves ACL rights too).

---

## Security notes

Full internal review, method and findings: [docs/SECURITY_AUDIT.md](docs/SECURITY_AUDIT.md).

- Every token pull uses `confidentialTransferFrom(msg.sender, …)`, so the contract only ever pulls from the caller.
- Amounts are credited from what the transfer **returned**, never what was requested.
- `confirmPurchase` checks the KMS proof against the **stored** handle and moves state, so a forged result or a
  replayed proof reverts (both covered by tests).
- `nonReentrant` on every function that moves tokens. Pair tokens are immutable.
- An auction can only start while nobody but the writer can read the premium, so its reserve stays secret, and
  invited bidders can bid but not buy.
- Size and strike are bounded (`MAX_SIZE`, `MAX_STRIKE`) so `size × strike / unit` fits in `uint64`. Out-of-range
  or zero-notional terms leave the offer unfundable rather than reverting, because a revert would leak information.

---

## Run it

Requirements: Node ≥ 22.23, npm ≥ 10.

### Contracts

```bash
cd contracts
npm install
npm test
```

The tests cover covered calls, puts, silent-zero transfers (underfunded writer, buyer and exerciser), double
exercise, RFQ access control, forged and replayed proofs, position transfer, cancel and settle, batch settlement,
sealed-bid auctions, the public funded bit, portfolio totals, the demo maker, every audit fix, and the
shield/unshield round trip.

### Deploy to BSC testnet

Full walkthrough with a live-test checklist, hosting and troubleshooting: [docs/DEPLOY_BSC.md](docs/DEPLOY_BSC.md).

Store secrets in Hardhat's encrypted keystore. They are never written to a file in the repo:

```bash
npx hardhat keystore set BSC_TESTNET_RPC_URL
npx hardhat keystore set BSC_TESTNET_PRIVATE_KEY
npm run deploy:bsc -- --reset
npm run export:bsc
npm run verify:bsc   # optional, needs ETHERSCAN_API_KEY in the keystore
```

The repo records our live deployment in `ignition/deployments/bsc-v2/`; `--reset` replaces that record so you get your
own contracts. To run only the app against the live contracts, skip this section.

`export:bsc` writes addresses and ABIs to `frontend/src/deployment.json`. Get test BNB from the
[BNB Chain faucet](https://www.bnbchain.org/en/testnet-faucet).

### Frontend

```bash
cd frontend
npm install
npm run dev
```

Then open http://localhost:5173. The app talks to Zama's public testnet relayer directly, so no API key is
needed. Deploy `frontend/` to Vercel as is: `vercel.json` sets the COOP/COEP headers that let the FHE WASM run
multithreaded.

### Full stack on your machine (no testnet needed)

The frontend switches to a local chain when the exported deployment is chain 31337. It then uses the SDK's
`cleartext` relayer against the Hardhat node's FHEVM mock, so every flow (encrypt, user decryption, KMS public
decryption, delegation) runs offline with the same code paths as BSC testnet.

```bash
# terminal 1
cd contracts && npx hardhat node
# terminal 2
cd contracts && npm run deploy:localhost && npm run export:localhost
cd ../frontend && npm run dev
```

Import a Hardhat test account into MetaMask, and add the network `http://127.0.0.1:8545` with chain id 31337.
Run `npm run export:bsc` to point the frontend back at BSC testnet. Every flow in the walkthrough below was
exercised this way in the browser: faucet, shield, write, buy, confirm, exercise, delegate, observer, unshield,
settle and disclose.

### Demo walkthrough (one wallet)

1. Connect, then follow "Get set up": get gas, get test tokens, sign the permit, shield, approve the desk.
2. In "You're set", click **Get a demo call**. The on-chain demo maker writes you a 0.01 cBTC call; the book shows it
   as "funded in full ✓" with "→ buy".
3. Buy → Confirm purchase → Exercise. Watch "Claimable as holder" in Positions go up, then back to zero.
4. Click **Join a demo auction**, place a sealed bid, and after the 5-minute window: Close bidding → Reveal winner
   & settle. As the only bidder you pay the 2 cUSDC reserve, not your bid.

### Demo walkthrough (two wallets)

1. **Writer:** Faucet mBTC → Shield 1 → Approve desk on cBTC and cUSDC → Sign decryption permit.
2. **Writer:** write a covered call (0.1 cBTC, strike 110,000, premium 150), naming the buyer's address.
3. **Buyer:** Faucet USDC → Shield 20,000 into Zama's cUSDC (note the "Zama registry ✓" badge) → Sign permit →
   Decrypt terms → Buy. One transaction, no operator approval.
4. **Anyone:** Confirm purchase. The app fetches the KMS-signed bit and the contract verifies it.
5. **Buyer:** Approve desk on both tokens → Exercise and watch the cBTC balance increase. An outsider sees only
   ciphertext handles, and the option's type shows as `••••`.
6. **Writer:** in Access & audit, delegate view access to a third wallet for 7 days. That wallet opens
   "Read a book delegated to you" and decrypts the writer's positions with its own key.
7. **After expiry:** Settle, then both sides click Disclose terms, and the terms become public for anyone.
8. **Sealed-bid RFQ:** write an option with no counterparty (the premium becomes the secret reserve) → Start
   sealed-bid auction (10m) → invite two makers. Each maker decrypts the terms (not the reserve) and places a
   sealed bid. After the window: Close bidding → Reveal winner & settle. The best bidder holds the option and
   paid the second-highest bid; the other maker clicks Withdraw bid.

---

## Path to mainnet

See [docs/MAINNET.md](docs/MAINNET.md): production confidential wrappers in place of the demo tokens, an independent
audit, a settlement keeper, and composable writes for vaults through `writeOptionFromHandles`.

## Repository layout

```
contracts/
  contracts/ConfidentialOptions.sol       core protocol
  contracts/DemoMaker.sol                 keyless demo counterparty (testnet only)
  contracts/mocks/ConfidentialWrapper.sol ERC-7984 wrapper (shield / unshield, observer)
  contracts/mocks/FaucetToken.sol         testnet ERC-20 with a faucet
  test/ConfidentialOptions.ts             38 end-to-end tests
  ignition/modules/                       local and BSC testnet deployments
  scripts/export-frontend.mjs             addresses + ABIs → frontend
frontend/
  src/components/Onboarding.tsx           guided setup and demo actions
  src/components/WriteOption.tsx          encrypt terms → writeOption
  src/components/OptionBook.tsx           decrypt, buy, bid, confirm, exercise, settle
  src/components/Wallet.tsx               confidential balances, shield, unshield, portfolio totals
  src/components/AccessPanel.tsx          delegated decryption and observers
docs/
  SECURITY_AUDIT.md  MAINNET.md  DEPLOY_BSC.md  ZAMA_INTEGRATION.md
```

License: BSD-3-Clause-Clear.
