# Quietstrike

**Confidential, physically settled options on BNB Chain, built on Zama FHE.**

[![Live app](https://img.shields.io/badge/app-live%20on%20testnet-177a42)](https://quietstrike.vercel.app/app)
[![Network](https://img.shields.io/badge/network-BSC%20testnet-f0b90b)](https://testnet.bscscan.com/address/0xb07186381BE80Efda7B25022f428079c9913Ce9a#code)
[![Solidity](https://img.shields.io/badge/solidity-0.8.27-363636)](contracts/hardhat.config.ts)
[![License](https://img.shields.io/badge/license-BSD--3--Clause--Clear-blue)](contracts/LICENSE)

Quietstrike lets two parties trade fully collateralised call and put options without revealing the size, strike, premium,
or even whether the option is a call or a put. Terms are encrypted in the browser and stay encrypted on-chain.
Settlement is a physical token swap, so the protocol needs no price oracle.

![An option as everyone sees it, encrypted, next to what the people in the trade see](frontend/public/og.png)

|                 |                                                                                                 |
| --------------- | ----------------------------------------------------------------------------------------------- |
| **Application** | https://quietstrike.vercel.app/app                                                              |
| **User guide**  | https://quietstrike.vercel.app/docs                                                             |
| **Network**     | BSC testnet (chain 97), on the Zama Protocol                                                    |
| **Status**      | Testnet release. Source-verified contracts, 50 passing contract tests, internal security review |
| **Built for**   | BNB Privacy Hackathon, Zama track: Confidential Onchain Finance                                 |

> [!WARNING]
> Quietstrike is testnet software. It has not been audited by an independent firm. Do not use it with real funds.

## Contents

1. [Overview](#overview)
2. [Key features](#key-features)
3. [Why fully homomorphic encryption](#why-fully-homomorphic-encryption)
4. [Try it](#try-it)
5. [Architecture](#architecture)
6. [Protocol](#protocol)
7. [Confidentiality model](#confidentiality-model)
8. [Zama integration](#zama-integration)
9. [Deployed contracts](#deployed-contracts)
10. [Local development](#local-development)
11. [Deployment](#deployment)
12. [Testing](#testing)
13. [Performance and cost](#performance-and-cost)
14. [Security](#security)
15. [Limitations and path to mainnet](#limitations-and-path-to-mainnet)
16. [Repository structure](#repository-structure)
17. [Further documentation](#further-documentation)
18. [License](#license)

## Overview

An option gives its holder the right, but not the obligation, to swap two assets at a fixed price before a deadline.
Quietstrike supports the two basic forms, both backed in full by collateral locked at the time of writing:

| Type             | The writer locks      | To exercise, the holder pays | The holder receives   |
| ---------------- | --------------------- | ---------------------------- | --------------------- |
| Covered call     | `size` cBTC           | `size × strike` cUSDC        | `size` cBTC           |
| Cash-secured put | `size × strike` cUSDC | `size` cBTC                  | `size × strike` cUSDC |

The writer earns a premium in either case. If the holder does not exercise before expiry, the collateral returns to the
writer.

**Example.** A writer locks 0.1 cBTC and sells a call with a strike of 55,000 cUSDC for a premium of 150 cUSDC. The buyer
pays 150 cUSDC. If BTC trades above 55,000 before expiry, the buyer can pay 5,500 cUSDC and take the 0.1 cBTC. Otherwise
the buyer lets the option expire, and the writer keeps both the premium and the cBTC. An observer sees two addresses and an
expiry date, but none of these figures, nor that the option was a call.

## Key features

### Privacy

- **Encrypted terms.** Size, strike, premium, notional, collateral and exercise status are ciphertexts.
- **Hidden option type.** Every write and every exercise moves both tokens, one leg being an encrypted zero, so a call and a
  put produce the same calls, events and transfers.
- **Encrypted portfolio totals.** Each address has running totals of locked and claimable collateral, readable only by that
  address and anyone it delegates to.
- **Auditor access.** A wallet can delegate time-limited, revocable read access to a risk officer or auditor.
- **Selective disclosure.** After an option closes, both parties can agree to publish its terms with a cryptographic proof.
- **Post-quantum confidentiality.** Encrypted terms rely on Zama's lattice-based TFHE, believed to resist quantum attacks.
  Signatures are still classical; see [the scope](#post-quantum-confidentiality).

### Trading

- **Three ways to sell.** Name a buyer, share terms privately with chosen market makers (RFQ), or run a sealed-bid auction.
- **Sealed-bid Vickrey auctions.** Bids and the reserve are never published. The winner pays the second-highest bid, never
  below the reserve, and only the winner's address is decrypted.
- **Private resale.** The `OptionResale` add-on lets a holder sell before expiry at an encrypted price, swapping the option
  and the payment together. It is [deployed](#deployed-contracts), but switched off in the hosted app until it has been
  tested against the live Zama network.
- **Live profit view.** Break-even, profit if exercised now and a payoff chart for every option you can read, worked out in
  the browser. The BTC price is Chainlink's testnet feed, for display only; no contract reads it.
- **Expiry tools.** Shared Friday 08:00 UTC expiries, so an option does not stand out by its public date; a calendar reminder
  that names no terms; and a last-day warning when an option is worth exercising.
- **Single-wallet demo.** An on-chain demo market maker lets one person try buying, exercising and bidding alone.

### Protocol

- **No oracle.** Exercise is a physical swap that either completes in full or refunds in full.
- **Verifiable funding.** One public bit per offer proves that the collateral arrived in full, so buyers can avoid offers that
  can never activate.
- **No privileged roles.** The options and resale contracts have no owner, no fee, no pause and no upgrade path.
- **Composable.** Other contracts can write options from ciphertexts they already hold.

## Why fully homomorphic encryption

On a public chain, an options book exposes strategy. A treasury that writes covered calls reveals its hedge, a market
maker's quotes can be copied, and a visible strike is a price that others can trade against. On-chain options also usually
settle against a price oracle, which adds a dependency that can fail or be manipulated.

Hiding the inputs alone is not enough. The contract has to compute on them: check ranges, multiply size by strike, compare
a payment with a premium, and rank bids. Fully homomorphic encryption (FHE) allows this directly on ciphertexts, in shared
on-chain state that several parties use, with no trusted operator that sees the plaintext.

## Try it

**You need** MetaMask and a little free tBNB from the [BNB Chain faucet](https://www.bnbchain.org/en/testnet-faucet). The
application asks to switch your wallet to BSC testnet and supplies every other token.

### With one wallet

1. Open https://quietstrike.vercel.app/app and connect. On the **Start** tab, get free gas, then select **Set up
   everything**. It claims test tokens, unlocks private values, shields the tokens and approves trading. Your wallet asks you
   to confirm each step.
2. Select **Get a demo call**. The demo market maker writes you a call on 0.01 cBTC, which appears in the option book.
3. Select **Buy** and confirm the two wallet prompts, then select **Exercise**. Your encrypted totals update at each stage.
   The demo strike is 100,000, so exercising loses money while BTC is below that; it is there for practice.
4. Select **Join a demo auction** and place a sealed bid. When bidding ends, after at most five minutes, select **Close
   bidding & reveal winner**. A sole bidder pays the reserve of 2 cUSDC, whatever they bid.

The demo market maker serves each wallet one call and one auction every 10 minutes.

### With two or more wallets

1. **Writer:** complete the setup, then write a covered call and enter the buyer's address.
2. **Buyer:** complete the setup and decrypt the terms in the option book. Select **Buy** and confirm both prompts.
3. **Outsider:** open the same option from a third wallet. It shows only ciphertext handles.
4. **Buyer:** select **Exercise**.
5. **Auditor:** on the **Access** tab, the writer delegates read access to the third wallet, which can then read the book.
6. **Auction:** the writer writes an option with no buyer address, starts a sealed-bid auction and invites two bidders. The
   higher bidder wins and pays the lower bid, or the reserve if that is higher; the other withdraws in full.

## Architecture

```mermaid
flowchart LR
    subgraph Browser
        UI[React application]
        SDK[Zama SDK<br/>encrypt and decrypt]
    end
    subgraph BSC[BSC testnet]
        OPT[ConfidentialOptions]
        RES[OptionResale]
        DEMO[DemoMaker]
        BASE[cBTC<br/>ERC-7984]
        QUOTE[cUSDC<br/>ERC-7984]
        ACL[Zama ACL and FHEVM contracts]
    end
    subgraph Zama[Zama Protocol]
        REL[Relayer]
        COP[FHE coprocessors]
        KMS[Threshold KMS]
    end
    UI --> SDK
    SDK -- encrypted inputs and proof --> OPT
    SDK -- decryption requests --> REL
    REL --> KMS
    DEMO --> OPT
    RES --> OPT
    RES <--> QUOTE
    OPT <--> BASE
    OPT <--> QUOTE
    OPT --> ACL
    ACL -. symbolic operations .-> COP
    KMS -- signed public results, relayed by any user --> OPT
    KMS -.-> RES
```

| Component             | Responsibility                                                                                              |
| --------------------- | ----------------------------------------------------------------------------------------------------------- |
| `ConfidentialOptions` | Escrow, purchase, exercise, auctions, settlement, access control and disclosure for one token pair          |
| `OptionResale`        | Optional add-on that sells a held option at an encrypted price, using only public functions of the core     |
| `DemoMaker`           | Ownerless testnet counterparty that writes small calls and runs auctions on request                         |
| cBTC, cUSDC           | ERC-7984 confidential tokens wrapping public ERC-20s. cUSDC is Zama's official testnet token                |
| Frontend              | Static React application. There is no Quietstrike server: it talks only to an RPC node and the Zama relayer |
| Zama Protocol         | Executes FHE operations, enforces decryption rights and signs public decryptions                            |

### Technology

| Layer     | Stack                                                                                              |
| --------- | -------------------------------------------------------------------------------------------------- |
| Contracts | Solidity 0.8.27, `@fhevm/solidity` 0.14, OpenZeppelin Contracts 5.6 and Confidential Contracts 0.5 |
| Tooling   | Hardhat 3, Hardhat Ignition, FHEVM mock, viem, TypeScript                                          |
| Frontend  | React 19, Vite 8, wagmi 3, viem 2, `@zama-fhe/react-sdk` 3.9                                       |
| Hosting   | Static build on Vercel                                                                             |

## Protocol

### Lifecycle

```mermaid
stateDiagram-v2
    [*] --> Open: writeOption
    Open --> Pending: buy
    Pending --> Active: confirmPurchase (funded)
    Pending --> Open: confirmPurchase (refund)
    Open --> Auction: startAuction
    Auction --> Awarding: closeAuction
    Awarding --> Active: settleAuction (winner)
    Awarding --> Open: settleAuction (no winner)
    Open --> Cancelled: cancelOffer
    Active --> Settled: settle after expiry
    Open --> Settled: settle after expiry
    Settled --> [*]
    Cancelled --> [*]
```

Exercising does not change the public status, because doing so would reveal whether the holder exercised successfully.

### Writing an option

1. The browser encrypts the type, size, strike and premium together, with a single proof bound to the contract and the wallet.
2. The contract computes the notional on ciphertexts and pulls both collateral legs. One of them is an encrypted zero.
3. It checks, still encrypted, that the terms are in range and that both transfers moved the full amount. The result is the
   offer's public funded bit.

Out-of-range terms never revert, because a revert would leak information. They leave the offer unfunded instead.

### Buying at a fixed premium

The buyer sends the encrypted premium with `confidentialTransferAndCall`, in one transaction and without approving the
contract. The token refunds an incorrect amount automatically. Anyone can then call `confirmPurchase` with a KMS-signed
decryption of one bit: whether the collateral and the premium both arrived. The contract verifies the signatures before it
activates the option, or reopens the offer and refunds the buyer.

### Sealed-bid auction

1. The writer starts an auction on an offer nobody else can read yet. The premium becomes the secret reserve.
2. The writer invites bidders, who can read the contract terms but not the reserve.
3. Each bid is an encrypted transfer. The contract maintains the best bid, second-best bid and leading bidder as ciphertexts.
   A bid below the reserve is refunded in the same transaction.
4. After bidding closes, only the winner's address is publicly decrypted, and the contract verifies the KMS signatures.
5. The winner pays the higher of the second-best bid and the reserve, and is refunded the difference. Other bidders withdraw
   their bids in full.

### Exercise and settlement

`exercise` pulls both payment legs from the holder and swaps them for the collateral. If the payment is short, or the option
was already exercised, the same transfers return the payment, so observers cannot distinguish success from failure. After
expiry, anyone can call `settle`, or `settleExpired` for a batch, to return unexercised collateral to its writer.

### Private resale

`OptionResale` is a separate contract that uses only the public functions of `ConfidentialOptions`.

1. The holder calls `list` with an encrypted price, then transfers the option to the resale contract, which holds it while it
   is for sale. The order matters: an option sent without a listing has no recorded seller.
2. The seller invites buyers. Each can read the price, the contract terms and whether the option was already exercised, but
   not what the seller originally paid. This access cannot be taken back.
3. A buyer sends the price in one transaction. The payment is accepted only if it matches the price **and** the option is
   unexercised, both checked on ciphertexts. Otherwise the token refunds it.
4. Anyone relays the KMS-signed result to `settleSale`. The option and the money change hands in the same transaction, or
   the sale reopens.
5. If the option expires before the sale is settled, `refundExpired` returns the payment without any decryption.

The new holder can read everything a holder can, including the original premium.

### Units and limits

Size, strike and premium are `euint64` values with 6 decimals. An option can cover up to 1,000,000 cBTC at a strike of up to
10,000,000 cUSDC per cBTC; terms outside that range leave the offer unfunded.

### Main entry points

**`ConfidentialOptions`**

| Function                                 | Caller            | Purpose                                                                 |
| ---------------------------------------- | ----------------- | ----------------------------------------------------------------------- |
| `writeOption`                            | Anyone            | Write an option from encrypted browser inputs                           |
| `writeOptionFromHandles`                 | Contracts         | Write an option from ciphertexts the caller may use                     |
| `shareTerms`                             | Writer            | Grant a buyer the terms, or invite an auction bidder                    |
| `cancelOffer`                            | Writer            | Withdraw an unsold offer                                                |
| `confidentialTransferAndCall` (on cUSDC) | Buyer or bidder   | Buy, or place a sealed bid, in one transaction                          |
| `buyOption`                              | Buyer             | Buy through an operator approval instead                                |
| `confirmPurchase`                        | Anyone            | Complete or refund a purchase with a KMS proof                          |
| `startAuction`                           | Writer            | Open a sealed-bid auction                                               |
| `closeAuction`, `settleAuction`          | Anyone            | Close bidding, then award the option with a KMS proof                   |
| `withdrawBid`                            | Losing bidder     | Recover an escrowed bid                                                 |
| `exercise`                               | Holder            | Swap at the strike before expiry                                        |
| `transferPosition`                       | Holder            | Move the option, and read access to it, to another wallet               |
| `settle`, `settleExpired`                | Anyone            | Return collateral after expiry                                          |
| `discloseTerms`                          | Writer and holder | Agree to publish the terms of a closed option                           |
| `portfolioOf`                            | Anyone (view)     | Read an address's encrypted totals, which only that address can decrypt |

**`OptionResale`**

| Function                                 | Caller        | Purpose                                                   |
| ---------------------------------------- | ------------- | --------------------------------------------------------- |
| `list`                                   | Holder        | Set an encrypted price, before transferring the option in |
| `invite`                                 | Seller        | Let a wallet read the terms and price, and buy            |
| `confidentialTransferAndCall` (on cUSDC) | Invited buyer | Pay the price                                             |
| `settleSale`                             | Anyone        | Complete or reopen the sale with a KMS proof              |
| `withdraw`                               | Seller        | Stop selling and take the option back                     |
| `refundExpired`                          | Anyone        | Return a pending payment after expiry                     |

### Building on Quietstrike

A contract can write options from ciphertexts it already holds, for example a vault that sizes its calls from encrypted
inventory. The calling contract becomes the writer, so it must hold the collateral and make `ConfidentialOptions` an operator
on both tokens.

```solidity
FHE.allowTransient(isCall, address(options));
FHE.allowTransient(size, address(options));
FHE.allowTransient(strike, address(options));
FHE.allowTransient(premium, address(options));

// Leave taker as address(0) to share the terms or run an auction later.
uint256 id = options.writeOptionFromHandles(expiry, taker, isCall, size, strike, premium);
```

[`DemoMaker.sol`](contracts/contracts/DemoMaker.sol) is a complete working example.

## Confidentiality model

### Who can read what

| Value                                          | On-chain form                                                                             | Who can decrypt                                                                                                              |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Call or put                                    | `ebool`; both tokens move on every write and exercise                                     | The same people as size and strike                                                                                           |
| Strike, size, premium                          | `euint64`                                                                                 | Writer, holder, buyers the writer offers it to, and anyone they delegate to. Invited auction bidders see all but the premium |
| Notional / exercise cost                       | `euint64` computed with `FHE.mulDiv`                                                      | The same people, bidders included                                                                                            |
| Collateral still locked                        | two `euint64` legs (cBTC, cUSDC), one of them zero                                        | Writer, holder                                                                                                               |
| Exercised?                                     | `ebool`, updated with `FHE.select`                                                        | Writer, holder, and buyers invited to a resale                                                                               |
| Every token amount moved                       | ERC-7984 confidential transfers                                                           | Sender, receiver, and an observer the account names (cBTC)                                                                   |
| Terms of a closed option                       | encrypted unless writer and holder both agree to publish (the writer alone if never sold) | Everyone once published, with a KMS proof                                                                                    |
| Offer funded?                                  | **one bit** per offer, publicly decryptable                                               | Everyone                                                                                                                     |
| Purchase funded?                               | **one bit**, publicly decrypted and verified with KMS signatures                          | Everyone                                                                                                                     |
| Resale price                                   | `euint64`                                                                                 | Seller and the buyers they invite                                                                                            |
| Resale payment accepted?                       | **one bit** per payment, publicly decrypted and verified with KMS signatures              | Everyone                                                                                                                     |
| Your portfolio totals                          | `euint64` running sums per token                                                          | You, and anyone you delegate to                                                                                              |
| Addresses, token pair, expiry, lifecycle stage | plaintext                                                                                 | Everyone                                                                                                                     |

### What is revealed deliberately

- **The funded bit.** Without it, buyers would pay into escrow for offers that can never activate. It reveals only that the
  terms are in range and the collateral arrived, and nothing about the option's type or amounts.
- **The purchase bit.** The public state machine must know whether a sale took place. Otherwise an unfunded buyer could lock a
  writer's collateral until expiry.
- **The resale bit.** It shows whether a resale payment was accepted, not the price or the amount paid.
- **The auction winner's address.** The holder of an active option is public. Bids are not.

The outcome of an exercise is not revealed.

### Known metadata

Addresses, including who is invited, the token pair, expiry, lifecycle stage, the number of bids and transaction timing are
public. Access rights in Zama's ACL are
permanent once granted: a former holder or an invited bidder can still read the terms they were shown. Traders who need
stronger separation should use a new address for each position.

### Post-quantum confidentiality

On-chain ciphertexts can be copied today and attacked later with a quantum computer ("harvest now, decrypt later").
Quietstrike relies on the two parts of the Zama Protocol that [Zama lists as post-quantum today](https://www.zama.org/post/zama-post-quantum-roadmap):

- **TFHE** protects the encrypted terms, bids and balances, and the computations on them. It is built on lattice problems,
  the same family as NIST's post-quantum standards, and is believed to resist quantum attacks.
- **Threshold MPC decryption** serves private reads and the few public results. No single party holds the decryption key.
  Zama plans to upgrade the connections between the nodes in Q1 2027.

This covers confidentiality only. Wallet signatures, BNB Chain and the KMS signatures checked by `FHE.checkSignatures` are
still classical, and the metadata listed above is public.

## Zama integration

Quietstrike uses the Zama Protocol for every confidential value. The tables below map each capability to the code that uses
it. [docs/ZAMA_INTEGRATION.md](docs/ZAMA_INTEGRATION.md) reviews the full Zama stack, including what was left out and why.

### Computing on encrypted data

| Purpose                                                        | FHE operations                                            | Where                             |
| -------------------------------------------------------------- | --------------------------------------------------------- | --------------------------------- |
| Accept four encrypted terms with one input proof               | `FHE.fromExternal`                                        | `writeOption`                     |
| Check that terms are in range, without reverting               | `FHE.gt`, `FHE.le`, `FHE.and`                             | `_write`                          |
| Multiply size by strike with a wider intermediate              | `FHE.mulDiv`                                              | `_write`                          |
| Detect ERC-7984 transfers that moved zero                      | `FHE.eq` on the amount transferred                        | `_write`, `buyOption`, `exercise` |
| Deliver or refund with no visible branch                       | `FHE.select`, `FHE.not`, `FHE.or`                         | `exercise`                        |
| Rank sealed bids and track the leader                          | `FHE.max`, `FHE.ge`, `FHE.gt`, `FHE.select` on `eaddress` | `_placeBid`                       |
| Charge the second price and refund the difference              | `FHE.max`, `FHE.sub`                                      | `settleAuction`                   |
| Keep encrypted totals per address                              | `FHE.add`, `FHE.sub`, `FHE.select`                        | `portfolioOf`                     |
| Accept a resale payment only for a live, correctly paid option | `FHE.eq`, `FHE.not`, `FHE.and`                            | `OptionResale`                    |

### Access and decryption

| Purpose                                           | Zama feature                                                   | Where                                            |
| ------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------ |
| Give each party access to the right values only   | ACL: `FHE.allow`, `FHE.allowThis`, `FHE.allowTransient`        | all contracts                                    |
| Read balances and terms privately                 | EIP-712 permit, `useDecryptValues`, `useConfidentialBalance`   | `Wallet.tsx`, `OptionBook.tsx`                   |
| Publish one result and verify it on-chain         | `FHE.makePubliclyDecryptable`, `FHE.checkSignatures`           | `confirmPurchase`, `settleAuction`, `settleSale` |
| Let anyone check an offer's funding               | `useDecryptPublicValues`                                       | `OptionBook.tsx`                                 |
| Publish the terms of a closed option by agreement | `FHE.makePubliclyDecryptable`                                  | `discloseTerms`                                  |
| Delegate read access, with an expiry and a revoke | ACL delegation, `useDelegateDecryption`, `useRevokeDelegation` | `AccessPanel.tsx`                                |

### Confidential tokens

| Purpose                                                  | Zama or OpenZeppelin feature                                           | Where                                        |
| -------------------------------------------------------- | ---------------------------------------------------------------------- | -------------------------------------------- |
| Pay, bid and buy in one transaction, with a token refund | `IERC7984Receiver`, `confidentialTransferAndCall`                      | `onConfidentialTransferReceived`             |
| Shield and unshield, and resume an interrupted unshield  | `ERC7984ERC20Wrapper`, `useShield`, `useUnshield`, `useResumeUnshield` | `ConfidentialWrapper.sol`, `Wallet.tsx`      |
| Name an observer for a token account                     | `ERC7984ObserverAccess`                                                | `ConfidentialWrapper.sol`, `AccessPanel.tsx` |
| Settle in Zama's listed cUSDC and verify it              | `ConfidentialTokenWrappersRegistry`                                    | `Wallet.tsx`                                 |
| Resolve protocol addresses per chain                     | `ZamaMultiChainConfig`                                                 | all contracts that use FHE                   |

## Deployed contracts

| Contract (BSC testnet)                   | Address                                                                                                                             |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| ConfidentialOptions                      | [`0xb07186381BE80Efda7B25022f428079c9913Ce9a`](https://testnet.bscscan.com/address/0xb07186381BE80Efda7B25022f428079c9913Ce9a#code) |
| DemoMaker (demo counterparty)            | [`0x23f3BDE4727cC8d6c517fC9b2370A1aB3E27acB7`](https://testnet.bscscan.com/address/0x23f3BDE4727cC8d6c517fC9b2370A1aB3E27acB7#code) |
| OptionResale (resale add-on)             | [`0xdc08B081c411A9A7bB93AF266f6814F2199995f2`](https://testnet.bscscan.com/address/0xdc08B081c411A9A7bB93AF266f6814F2199995f2#code) |
| cBTC (ERC-7984 wrapper, observer access) | [`0xe750e811ccE4de68DEe2aC483EE7cAc8ED76875b`](https://testnet.bscscan.com/address/0xe750e811ccE4de68DEe2aC483EE7cAc8ED76875b)      |
| cUSDC (Zama's official cUSDCMock)        | [`0xbD875FBC6048461f703691793049Da082CeF9e78`](https://testnet.bscscan.com/address/0xbD875FBC6048461f703691793049Da082CeF9e78)      |
| mBTC (faucet ERC-20)                     | [`0x6cD2C356fb51ACAc258652E379794F654631e74C`](https://testnet.bscscan.com/address/0x6cD2C356fb51ACAc258652E379794F654631e74C)      |
| USDCMock (Zama's, open mint)             | [`0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC`](https://testnet.bscscan.com/address/0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC)      |

The addresses and ABIs the frontend uses are in [`deployment.json`](frontend/src/deployment.json).

ConfidentialOptions, DemoMaker and OptionResale are source-verified on BscScan (links above). ConfidentialOptions, DemoMaker,
cBTC and mBTC are also exact matches on Sourcify; see Sourcify for [cBTC](https://sourcify.dev/server/repo-ui/97/0xe750e811ccE4de68DEe2aC483EE7cAc8ED76875b)
and [mBTC](https://sourcify.dev/server/repo-ui/97/0x6cD2C356fb51ACAc258652E379794F654631e74C).

## Local development

**Requirements:** Node.js 22.23.4 or later and npm 10 or later.

```bash
git clone https://github.com/drained69/quietstrike.git
cd quietstrike
```

### Run the frontend against the live contracts

```bash
cd frontend
npm install
npm run dev
```

Open http://localhost:5173. No API key is needed. To use a private RPC endpoint, copy `.env.example` to `.env.local` and set
`VITE_BSC_TESTNET_RPC_URL`.

| Frontend command       | Purpose                                 |
| ---------------------- | --------------------------------------- |
| `npm run dev`          | Start the development server            |
| `npm run build`        | Type-check and build to `frontend/dist` |
| `npm run preview`      | Serve the production build locally      |
| `npm run format:check` | Check formatting                        |

### Run the full stack offline

The frontend switches to a local chain when the exported deployment uses chain 31337. Encryption, decryption and KMS
proofs then run against the FHEVM mock.

```bash
# Terminal 1
cd contracts
npm install
npx hardhat node
```

```bash
# Terminal 2
cd contracts
npm run deploy:localhost
npm run export:localhost
cd ../frontend
npm run dev
```

Add the network `http://127.0.0.1:8545` with chain ID 31337 to MetaMask and import one of Hardhat's test accounts. Run
`npm run export:bsc` from `contracts/` to return to BSC testnet.

## Deployment

Secrets are stored in Hardhat's encrypted keystore and never in the repository.

```bash
cd contracts
npx hardhat keystore set BSC_TESTNET_RPC_URL
npx hardhat keystore set BSC_TESTNET_PRIVATE_KEY
npm run deploy:bsc -- --reset
npm run export:bsc
```

To add private resale to your own deployment, first set `V2_OPTIONS` in `ignition/modules/OptionResaleBsc.ts` to your
`ConfidentialOptions` address. Then deploy it and export again:

```bash
npm run deploy:bsc:resale -- --reset
npm run export:bsc
```

The repository records the live deployment in `ignition/deployments/bsc-v2/`. The `--reset` flag replaces that record so
that you deploy your own contracts. `export:bsc` writes the addresses and ABIs to `frontend/src/deployment.json`.

To verify the source on BscScan and Sourcify, add an Etherscan API key:

```bash
npx hardhat keystore set ETHERSCAN_API_KEY
npm run verify:bsc
npm run verify:bsc:resale
```

The frontend is a static build. Deploy the `frontend/` directory to Vercel; `vercel.json` sets the cross-origin isolation
headers that the FHE WebAssembly module needs for multithreading, and blocks other sites from framing the application. The
app shows resale only when `deployment.json` holds a resale address. The complete guide, with troubleshooting, is in
[docs/DEPLOY_BSC.md](docs/DEPLOY_BSC.md).

## Testing

```bash
cd contracts
npm test                 # all contract tests
npm run test:coverage    # with a coverage report
npm run lint             # ESLint and Prettier
npm run build:ts         # type-check scripts and tests
```

The 50 end-to-end tests run on the FHEVM mock, which simulates encrypted inputs, access control and KMS-signed decryptions.

| Area                     | What is covered                                                                           |
| ------------------------ | ----------------------------------------------------------------------------------------- |
| Trading                  | Calls and puts from write to exercise or expiry, position transfer, cancellation          |
| Short balances           | An underfunded writer, buyer or holder, each refunded exactly                             |
| Confidentiality          | Outsiders cannot decrypt; a call and a put leave the same on-chain footprint              |
| Proofs                   | Forged results and replayed proofs are rejected                                           |
| Auctions                 | Second-price award, sole bidder, no valid bid, unfunded offer, reserve secrecy            |
| Portfolio and settlement | Encrypted totals through every transition; batch settlement that skips ineligible options |
| Resale                   | Atomic sale, exercised options, wrong payments, stale listings, expiry mid-sale           |
| Tokens                   | Shield and unshield, observer access, one-transaction payments and refunds                |
| Limits                   | Every measured entry point stays within BSC testnet's FHE compute caps                    |

The following flows were also run through the application on BSC testnet, against the live Zama relayer and KMS:

| Flow                                                 | Result                                                                                                                               |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Setup: faucet, permit, shield, approve               | Passed                                                                                                                               |
| Demo call: request, buy, confirm, exercise           | Passed                                                                                                                               |
| Two-wallet call: write, buy, confirm, expire, settle | Passed                                                                                                                               |
| Auction with bids of 4 and 6 cUSDC                   | The 6 cUSDC bidder won and paid 4; the other withdrew 4 in full                                                                      |
| Put: write, verify funding, cancel                   | Passed                                                                                                                               |
| Position transfer, delegation and delegated reading  | Passed                                                                                                                               |
| Joint disclosure of terms after expiry               | Passed                                                                                                                               |
| Unshield cUSDC to public USDC                        | Passed                                                                                                                               |
| Private resale: list, invite, pay, settle            | Passed: [option 26 changed hands](https://testnet.bscscan.com/tx/0x8665c4f9f7731769357d2c090de4947ea9cf0ddf7a89cda44f356dbc5ed90518) |

## Performance and cost

FHE work is metered in homomorphic complexity units (HCU). The test suite measures each entry point against the caps set
by BSC testnet's `HCULimit` contract.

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
| `OptionResale`: deposit the option                                          |        648,064 |       162,032 |
| `OptionResale`: pay with `confidentialTransferAndCall`                      |      1,589,162 |       776,000 |
| `OptionResale.settleSale`                                                   |      1,234,096 |       369,000 |
| **Cap per transaction**                                                     | **20,000,000** | **5,000,000** |

Gas used by transactions on BSC testnet. At 0.1 gwei, the most expensive costs about 0.0003 tBNB.

| Transaction                                       |               Gas used |
| ------------------------------------------------- | ---------------------: |
| `exercise`                                        |              2,861,271 |
| `DemoMaker.requestAuction` (starts an auction)    |              2,801,125 |
| `DemoMaker.requestOption`                         |              2,752,462 |
| `writeOption`                                     |              2,555,742 |
| `settleAuction`                                   |              1,563,848 |
| Buy or bid with `confidentialTransferAndCall`     | 1,169,799 to 1,280,248 |
| `settleExpired` (one option)                      |              1,222,232 |
| `confirmPurchase`                                 |              1,189,977 |
| `cancelOffer`                                     |              1,017,162 |
| `withdrawBid`                                     |                439,778 |
| `discloseTerms` (second consent, which publishes) |                236,020 |
| `closeAuction`                                    |                223,163 |

## Security

The project reviewed its own contracts line by line and found no Critical, High or Medium issues. In the core contracts, four
Low issues were found and fixed. The later review of `OptionResale` accepted three Low trade-offs, such as an invited buyer
being able to hold up a sale briefly by paying the wrong amount. The method, findings and accepted risks are in
[docs/SECURITY_AUDIT.md](docs/SECURITY_AUDIT.md). **The contracts have not been audited by an independent firm.**

### Safeguards

- **Pull only from the caller.** The contract transfers tokens in only from `msg.sender`, or receives them through the token's
  callback.
- **Credit what moved.** ERC-7984 transfers an encrypted zero when a balance is short. The contract records the amount
  actually transferred, never the amount requested.
- **Bind proofs to stored handles.** Public decryptions are verified against the handle in storage, so forged and replayed
  results revert.
- **Protect external calls.** Every function that moves tokens is `nonReentrant`, and the token pair is immutable.
- **Keep the reserve secret.** An auction cannot start once any other address can read the premium, and an invited bidder
  cannot buy at a price they cannot see.
- **Avoid leaking through reverts.** Invalid encrypted terms produce an unfunded offer rather than an error.
- **Dry-run in the interface.** Contract calls are simulated first, so one that would fail explains why before any gas is
  spent.

### Trust assumptions

- **Zama Protocol.** Confidentiality and correct computation depend on Zama's coprocessors, ACL and threshold KMS. If the KMS
  is unavailable, private reads and pending purchases, awards and resales wait until it returns.
- **Token pair.** The two ERC-7984 tokens are fixed at deployment and trusted to move amounts correctly.
- **No project operator.** Nobody at Quietstrike can pause trading, change terms, move collateral or read private values.

### Reporting a vulnerability

Please do not publish the details. Open a [GitHub issue](https://github.com/drained69/quietstrike/issues/new) that only asks for a
private contact, and share the details there.

## Limitations and path to mainnet

| Limitation                                                          | Plan                                                                                                         |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Test tokens only                                                    | Use registry-listed confidential wrappers of real assets                                                     |
| Internal review only                                                | Commission an independent audit before holding real collateral                                               |
| Settlement after expiry needs a transaction                         | Operate a keeper; anyone can already settle                                                                  |
| Purchases and auction awards depend on Zama's KMS                   | Relay automatically from the keeper; any user can already relay a result                                     |
| A writer can invite a wallet they control to raise the second price | Inherent to seller-invited Vickrey auctions. Bidders should never bid above what the option is worth to them |
| Options are exercised in full                                       | Add partial exercise                                                                                         |

The full plan is in [docs/MAINNET.md](docs/MAINNET.md).

## Repository structure

```
quietstrike/
├── contracts/
│   ├── contracts/
│   │   ├── ConfidentialOptions.sol      Core protocol
│   │   ├── OptionResale.sol             Resale of held options (add-on)
│   │   ├── DemoMaker.sol                Testnet demo counterparty
│   │   └── mocks/                       ERC-7984 wrapper and faucet token
│   ├── ignition/
│   │   ├── modules/                     Local and BSC testnet deployments
│   │   └── deployments/                 Recorded BSC testnet deployments
│   ├── tasks/                           Hardhat tasks
│   ├── scripts/export-frontend.mjs      Exports addresses and ABIs to the frontend
│   └── test/                            End-to-end tests
├── frontend/
│   ├── vercel.json                      Routing, caching and security headers
│   └── src/
│       ├── components/                  Pages and app screens
│       ├── lib/                         Chain configuration, transactions, profit and expiry logic
│       └── deployment.json              Active deployment
└── docs/                                Security, deployment, integration and mainnet documents
```

## Further documentation

| Document                                        | Contents                                               |
| ----------------------------------------------- | ------------------------------------------------------ |
| [SECURITY_AUDIT.md](docs/SECURITY_AUDIT.md)     | Review method, findings, fixes and accepted trade-offs |
| [ZAMA_INTEGRATION.md](docs/ZAMA_INTEGRATION.md) | Every Zama component, and whether and where it is used |
| [DEPLOY_BSC.md](docs/DEPLOY_BSC.md)             | Step-by-step deployment, hosting and troubleshooting   |
| [MAINNET.md](docs/MAINNET.md)                   | Production requirements and roadmap                    |

## License

[BSD-3-Clause-Clear](contracts/LICENSE), as declared in each contract's SPDX header.
