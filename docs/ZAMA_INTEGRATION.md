# Zama integration matrix

Every tool in the Zama stack (protocol, Solidity library, OpenZeppelin confidential contracts, Hardhat plugin,
client SDK and the on-chain registry), and how Quietstrike uses it. Reviewed against `@fhevm/solidity` 0.14.9,
`@openzeppelin/confidential-contracts` 0.5.3, `@fhevm/hardhat-plugin-v3` and `@zama-fhe/sdk` / `react-sdk` 3.9.2.

Legend: **Used** = shipped and tested. **N/A** = reviewed and deliberately not used, with the reason.

## 1. Protocol on BSC testnet

| Contract (chain 97) | Address | How Quietstrike uses it |
|---|---|---|
| ACL | `0x9Adac873…ac36` | Every handle grant (`allow`, `allowThis`, `allowTransient`), public-decrypt flags, user-decryption delegation from the UI |
| FHEVM executor | `0x24f6bBCd…ece08` | All encrypted operations |
| Input verifier | `0xDd378841…c424` | `FHE.fromExternal` on the encrypted type and three terms (one proof) |
| KMS verifier | `0x1F7CAD0c…cdcB` | `FHE.checkSignatures` in `confirmPurchase` and `settleAuction` |
| HCU limit | `0x7bDfa66E…441E` | Live caps read on chain: 20,000,000 HCU per tx, 5,000,000 depth. A test measures every entry point against them |
| Token wrappers registry | `0x84c5B966…Db43` | The UI reads it to show which tokens are registry-listed; the testnet deploy quotes in the registry-listed **cUSDCMock** |
| cUSDCMock (official) | `0xbD875FBC…9e78` | QUOTE asset of the BSC testnet deployment (Zama's own confidential USDC) |
| Confidential bridge | `0x09564bb4…2FcD` | N/A: cross-chain transfer is outside a single-chain options desk |
| Relayer `relayer.testnet.zama.org` | — | Encryption keys, user decryption, public decryption (via the SDK) |

## 2. Solidity library (`@fhevm/solidity`)

| Feature | Status | Where |
|---|---|---|
| `ZamaMultiChainConfig` | Used | All contracts. Resolves BSC testnet and mainnet with no hard-coded addresses |
| `externalEbool` + `externalEuint64` + `FHE.fromExternal`, one proof for mixed types | Used | `writeOption`: call/put is an encrypted bool alongside size, strike, premium |
| Arithmetic `mulDiv` (widened intermediate) | Used | Notional `size × strike / unit` |
| Comparisons `eq`, `gt`, `le` and logic `and`, `or`, `not` | Used | Range checks, funding check, exercise check |
| `FHE.select` (branch-free control flow) | Used | Picks which leg is real vs encrypted zero for the hidden call/put, exercise, purchase escrow, receiver callbacks |
| `asEuint64` / `asEbool` (trivial encryption) | Used | Zero amounts, initial `exercised` |
| ACL: `allowThis`, `allow`, `allowTransient` | Used | Per-party access, token hand-offs |
| `makePubliclyDecryptable` + `checkSignatures` | Used | Public funded bit per offer; purchase bit; auction winner (`eaddress`); **selective post-trade disclosure** of call/put, size, strike, premium (`discloseTerms`) |
| `add`, `sub` on running totals | Used | Encrypted portfolio totals per address (`portfolioOf`), updated on every transition |
| `isSenderAllowed` | Used | `writeOptionFromHandles`: another contract can write an option from ciphertexts it holds, and only from those |
| Encrypting in Solidity (`asEbool`, `asEuint64`) with `allowTransient` hand-off | Used | `DemoMaker.sol`: keyless on-chain counterparty with public demo terms |
| `isInitialized` | Used | Indirectly via OZ receiver checks |
| User-decryption delegation (`delegateUserDecryption` / ACL `delegateForUserDecryption`) | Used | From the user's wallet: a fund delegates read access to a risk or compliance officer, with expiry and revoke |
| Error handling pattern (no revert on encrypted conditions) | Used | Out-of-range terms make an offer unfundable instead of reverting |
| `randEuint64` / `randEbool` | N/A | An options desk has no need for on-chain randomness; adding it would be decoration |
| `eaddress`: `asEaddress`, `select`, public decryption | Used | Sealed-bid auction: the leading bidder is an encrypted address; only the winner is ever decrypted (`closeAuction`, `settleAuction`) |
| `max`, `ge`, `sub` | Used | Auction: running second-best bid (`FHE.max`), reserve check (`FHE.ge`), Vickrey price `max(second, reserve)`, winner refund (`FHE.sub`) |
| `euint8…euint256`, `min`, `rem`, shifts | N/A | All amounts fit `euint64` (ERC-7984 balance type); no formula needs the rest |

## 3. OpenZeppelin Confidential Contracts

| Component | Status | Where |
|---|---|---|
| `IERC7984` transfers, operators (`setOperator`) | Used | Collateral, premium, exercise payments |
| Silent-zero transfer semantics | Used | We always use the returned amount and compare it in FHE |
| **`IERC7984Receiver` / `confidentialTransferAndCall`** | Used | One-transaction **buy** and **sealed bid** without operator approval. The contract returns an encrypted `ok`, and the token refunds automatically when it is false. Exercise deliberately has no one-transaction path: it must move both tokens so call and put look the same |
| `ERC7984ERC20Wrapper` (shield / two-phase unshield) | Used | cBTC wrapper; official cUSDCMock |
| `ERC7984ObserverAccess` | Used | Our cBTC wrapper: a holder can name an observer (auditor) who can read their balance and transfers |
| `requestDiscloseEncryptedAmount` | N/A | Superseded for our use case by `discloseTerms`, which reveals the trade's terms rather than a token amount |
| `FHESafeMath` | N/A (indirect) | Used inside ERC-7984; our only arithmetic is a bounded `mulDiv` |
| `HandleAccessManager` | N/A | User-decryption delegation covers third-party read access without custom contract logic |
| `ERC7984Freezable` / `Restricted` / `Rwa` / `Omnibus` / hook modules | N/A | Compliance controls for issuers; Quietstrike is a venue, not a token issuer |
| `VestingWalletConfidential`, `BatcherConfidential`, `VotesConfidential` | N/A | Not part of an options lifecycle |

## 4. Hardhat plugin (`@fhevm/hardhat-plugin-v3`)

| Feature | Status | Where |
|---|---|---|
| Mock FHEVM network, `encryptValues` | Used | All tests |
| User decryption helpers (`decryptUint64`, `decryptBool`) | Used | All tests |
| Public decryption with KMS signatures | Used | Purchase confirm, forged and replayed proof tests, disclosure test, unshield test |
| `computeTransactionHCU` | Used | HCU budget test against the live BSC testnet caps |
| Ignition deployment to a public network | Used | `ignition/modules/QuietstrikeBscV2.ts` (live), `ConfidentialOptionsBsc.ts` (from scratch) |

## 5. Client SDK (`@zama-fhe/react-sdk`)

| Hook | Status | Where |
|---|---|---|
| `ZamaProvider`, `createConfig` (wagmi), `web()` relayer, `bscTestnet` preset | Used | `lib/config.ts` |
| `useEncrypt` | Used | Write an option (3 values, one proof) |
| `useGrantPermit`, `useHasPermit`, `useRevokePermits` | Used | One signature for the desk and both tokens; "Lock" wipes keys |
| `useDecryptValues` | Used | Option type (ebool), terms, both collateral legs, exercised flag, portfolio totals |
| `useDecryptPublicValues` | Used | Offer funded bit; purchase bit + proof; auction winner; disclosed terms |
| `useConfidentialBalance` | Used | Wallet |
| `useShield`, `useUnshield`, `usePendingUnshield`, `useResumeUnshield` | Used | Wallet, including recovery of an interrupted unshield |
| `useConfidentialSetOperator`, `useConfidentialIsOperator` | Used | Approve the desk for writing |
| `useConfidentialTransferAndCall` | Used | Buy or place a sealed bid in one transaction |
| `useDelegateDecryption`, `useDelegationStatus`, `useRevokeDelegation`, `useDelegatedDecryptValues` | Used | Delegate view access; delegate's read-only view of another wallet's book |
| `useIsConfidentialTokenValid` / registry reads | Used | Registry badge on tokens |
| `useConfidentialTransfer`, `useBatchDecryptBalancesAs`, vault hooks | N/A | No plain transfers or vaults in the product |

## 6. Zama apps

| App | Status | Reason |
|---|---|---|
| Confidential Swap (RFQ) | N/A | Not deployed on BSC testnet; Quietstrike has its own RFQ (`shareTerms`) and a sealed-bid auction on top |
| Confidential Vault | N/A | Not deployed on BSC testnet, and not part of an options lifecycle |
