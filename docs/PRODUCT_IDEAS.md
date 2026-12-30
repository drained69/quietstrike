# Quietstrike: where the product goes next

Ideas ranked by how much they move the five judging criteria (use case, confidentiality design, end-to-end
function, UX, mainnet readiness) per day of work. The first three are worth building before the deadline.

## Build before the deadline

### 1. Hide call vs put (closes the biggest remaining leak) ✅ Built

Today the option type is public, and so is the token each leg moves. An observer who sees cBTC go into escrow
knows it is a covered call. Fix: every option escrows **both** tokens. The writer sends an encrypted amount of
cBTC _and_ of cUSDC, one of them an encrypted zero, and the type becomes an `ebool`. Purchase, exercise and
settle move both legs with `FHE.select(isCall, …)`, so every transaction looks the same on-chain.

- Confidentiality: removes the last economic field that is public. After this, the chain shows only _that_
  two addresses traded an option on a pair, and when.
- Cost: about 2x the HCU of today's write and exercise, still well under the 20M per-transaction cap
  (writeOption is 4.3M today).
- Demo line: "Even the option type is encrypted. The chain can't tell a call from a put."

### 2. Sealed-bid RFQ (shows FHE doing something no other privacy tech does) ✅ Built (second-price, hidden reserve)

A writer posts an option with no counterparty. Approved takers submit **encrypted premium bids**. The contract
keeps a running `FHE.max` and an encrypted index of the best bidder, so losing bids are never revealed, not even
to the writer. On close, the winner's purchase completes and the others are refunded.

- Use case: this is how OTC desks actually price size, minus the information leakage of a quote.
- Zama depth: encrypted comparisons across many users' inputs. That is the canonical "only FHE can do this"
  pattern (ZK and TEEs can't compare secrets from different parties on-chain without a trusted party).

### 3. Encrypted portfolio exposure for risk officers

Keep an encrypted running total per wallet (notional written, collateral locked, premium earned) updated with
`FHE.add`/`FHE.sub` on every lifecycle step. A delegate (already supported through the ACL) sees the **aggregate
risk** without seeing individual trades, or sees both if granted.

- Use case: the institutional story that sells confidential finance. A fund can prove exposure limits to its
  risk desk or an auditor while hiding every position from the market.
- UX: one "Exposure" card in the Access panel showing decrypted totals.

## Strong follow-ups

| Idea                                                                                                                                                       | Why it matters                                                                                              | Effort   |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | -------- |
| **Covered-call vault.** Depositors pool cBTC; the vault writes weekly calls with encrypted strikes and shares premium pro rata.                            | Turns a desk for pros into a one-click yield product for retail. Strategies run without being front-run.    | 3-4 days |
| **Partial exercise and partial fills** with an encrypted fraction                                                                                          | Real options are exercised in pieces; keeps size private even across several fills.                         | 1 day    |
| ✅ Built: **Secondary market for positions.** List a held option at an encrypted ask; the buyer pays via `transferAndCall`.                                | `transferPosition` exists; this makes it tradeable.                                                         | 1-2 days |
| ✅ Expiries built: **Standard weekly expiries** plus batch settle                                                                                          | Free-form expiries fingerprint traders. Common buckets make everyone look alike.                            | 0.5 day  |
| **Optional cash settlement with an encrypted strike.** Compare a public oracle price with the encrypted strike via `FHE.gt`, pay `select(itm, payoff, 0)`. | Lets users avoid holding the full exercise amount. The strike stays secret even though the price is public. | 2 days   |
| **Gasless relayed actions** (EIP-712 meta-transactions for confirm and settle)                                                                             | Anyone can confirm or settle; a keeper does it, so users never come back for housekeeping.                  | 1 day    |
| **Signed audit export.** The delegate downloads a report of decrypted positions with the KMS proofs.                                                       | Compliance teams want a file, not a dashboard.                                                              | 1 day    |

## UX ideas (small, high polish)

- ✅ **Payoff chart** in the expanded row once terms are decrypted: break-even, max gain, max loss.
- **Share link for RFQ:** "send this to your counterparty" opens the desk on that option with the taker field filled.
- **Inbox badge:** count of options offered to me that I haven't decrypted yet.
- **Wallet guidance:** a three-step progress strip (get tokens → shield → approve) that hides once done.
- **Human labels:** ENS / Space ID names for counterparties instead of hex.
- **Demo seed button** (testnet only): writes an option offered to the connected wallet, so judges can try buying
  without a second wallet.

## Mainnet readiness

- **Quote in cUSDT.** The prize pays in cUSDT and the registry is the canonical source of wrappers. Use the
  registry's cUSDT pair when one exists, and read the pair list at runtime rather than hard-coding addresses.
- **Upgrade path:** put ConfidentialOptions behind a UUPS proxy with a timelock, and add a pause switch for
  writes only, so exercise and settle always stay possible.
- **Independent review** of the ACL grants: every `FHE.allow` is a permanent read grant. Add a test that lists
  the expected ACL holders for every handle, after every step.
- **Gas/HCU budget alarms** in CI: fail the build if any entry point passes 50% of the per-transaction HCU cap.
