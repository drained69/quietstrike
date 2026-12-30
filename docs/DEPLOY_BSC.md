# Deploying Quietstrike to BSC testnet

About 15 minutes. You run every command in this guide yourself: it needs your private key, and that key should
never be pasted into a chat, a file in the repo, or a `.env` that could be committed.

What gets deployed (chain 97, Zama's FHEVM is live there):

| Contract                                           | Source                                                                                             |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `mBTC` faucet ERC-20                               | new, `FaucetToken`                                                                                 |
| `cBTC` confidential wrapper (with observer access) | new, `ConfidentialWrapper`                                                                         |
| `cUSDC`                                            | **Zama's official cUSDCMock** `0xbD87…9e78`, already deployed and registry-listed (not redeployed) |
| `ConfidentialOptions`                              | new, about 14.8 KB of bytecode (limit 24 KB)                                                       |

---

## 0. Before you start

1. **Use a fresh deployer wallet.** Create a new account in MetaMask just for this. Never use a wallet that holds
   real funds.
2. **Get test BNB.** About 0.1 tBNB is plenty. Use the official faucet at
   <https://www.bnbchain.org/en/testnet-faucet> (it may require a small mainnet BNB balance on the requesting
   address; if so, any other BSC testnet faucet works).
3. Check the suite is green from the `contracts` folder:

   ```bash
   cd contracts && npx hardhat test
   ```

## 1. Store the deployment secrets in Hardhat's encrypted keystore

From `contracts/`. The first `set` asks you to choose a keystore password; every later deploy asks for it.

```bash
npx hardhat keystore set BSC_TESTNET_RPC_URL
```

Paste an RPC URL, for example `https://bsc-testnet-rpc.publicnode.com` (or a private one from QuickNode, Ankr,
etc. — more reliable under load).

```bash
npx hardhat keystore set BSC_TESTNET_PRIVATE_KEY
```

Paste the **deployer** wallet's private key (MetaMask → account menu → Account details → Show private key). It is
stored encrypted on your machine, outside the repo.

Optional, for source verification on BscScan (an Etherscan V2 API key works for BscScan testnet):

```bash
npx hardhat keystore set ETHERSCAN_API_KEY
```

Check what is stored (names only, no values):

```bash
npx hardhat keystore list
```

## 2. Deploy

```bash
npm run deploy:bsc
```

Ignition shows the plan and asks you to confirm, then deploys ConfidentialOptions and the DemoMaker on the existing
mBTC/cBTC pair (so shielded balances carry over) and Zama's cUSDCMock, and prints the addresses. It records
progress in `ignition/deployments/bsc-v2/`, so if the RPC drops halfway, re-running the same command resumes
instead of redeploying.

The repo already records a finished deployment there, so running it again deploys nothing new. For your own copy,
add `-- --reset`: `npm run deploy:bsc -- --reset`. This replaces the recorded addresses.

**Private resale** is a separate add-on with its own record (`ignition/deployments/bsc-v2-resale/`). It points at the live
`ConfidentialOptions`, and any wallet can deploy it: `npm run deploy:bsc:resale`, then `npm run verify:bsc:resale`.

To deploy everything from scratch instead (new mBTC and cBTC too, no DemoMaker), run `npm run deploy:bsc:fresh -- --reset`, then
`node scripts/export-frontend.mjs 97` (it reads `ignition/deployments/chain-97/`).

## 3. Point the frontend at the deployment

```bash
npm run export:bsc
```

This writes `frontend/src/deployment.json` with chain 97, the new addresses, the ABIs and `deployed: true`.
Commit this file: the hosted frontend reads it at build time.

## 4. Verify the source on BscScan (optional, recommended for judges)

```bash
npx hardhat keystore set ETHERSCAN_API_KEY
npm run verify:bsc
```

One free etherscan.io key covers BscScan testnet. The `HHE80027` Blockscout line is harmless: chain 97 has no
Blockscout explorer configured.

## 5. Test the live app on your machine

```bash
cd ../frontend && npm run dev
```

Open <http://localhost:5173> in a browser with MetaMask on **BSC Testnet** (chain 97). Use two MetaMask accounts,
each with a little tBNB for gas:

1. **Writer:** Faucet mBTC → Shield 0.5 → Approve desk on cBTC **and** cUSDC → Sign decryption permit.
2. **Writer:** write a covered call (0.1 cBTC, strike 100,000, premium 150) naming the buyer's address.
3. **Buyer:** Faucet USDC → Shield 1,000 into Zama's cUSDC (the "Zama registry ✓" badge shows) → Sign permit →
   Decrypt terms → Buy (two wallet prompts).
4. **Buyer:** Approve desk on both tokens → Exercise (needs 10,000 cUSDC; shield more first or lower the strike).
5. **Sealed-bid auction:** writer writes with no counterparty → Start auction (10m) → invite the buyer
   → buyer places a sealed bid → after 10 minutes, Close bidding & reveal winner (two wallet prompts).

Expect each decryption to take a few seconds on testnet: it goes through Zama's relayer and KMS, not a local mock.

## 6. Host it (Vercel)

The frontend is a static Vite build. `frontend/vercel.json` already sets the cross-origin headers the Zama SDK's
WASM needs.

1. Push the repo to GitHub.
2. In Vercel: **Add New → Project →** import the repo, then set **Root Directory** to `frontend`. Vercel detects
   Vite (build `npm run build`, output `dist`).
3. Optional environment variable: `VITE_BSC_TESTNET_RPC_URL` with a private RPC, so the demo doesn't depend on
   the public endpoint.
4. Deploy, then run the step 5 checklist again on the live URL.

Or from the terminal: `cd frontend && npx vercel` (then `npx vercel --prod`).

---

## Troubleshooting

| Symptom                                                              | Fix                                                                                                                                                 |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Configuration variable BSC_TESTNET_… not found`                     | Run the `keystore set` commands from `contracts/`.                                                                                                  |
| `insufficient funds`                                                 | The deployer needs more tBNB.                                                                                                                       |
| Ignition reports a reconciliation error after you changed a contract | Deploy again with `npm run deploy:bsc -- --reset`, then `npm run export:bsc` again. This gives new addresses; old options stay on the old contract. |
| App says "not deployed"                                              | `deployment.json` still has the placeholder: run `npm run export:bsc` and rebuild / redeploy the frontend.                                          |
| "This wallet has no ACL access…" right after a transaction           | Wait one or two blocks and retry: the relayer reads the ACL from chain state.                                                                       |
| Decryption fails with a permit / signature error                     | Click "Lock" on the wallet panel, then sign the permit again.                                                                                       |
| Wallet on the wrong network                                          | Click "Switch to BSC Testnet" in the header (chain 97).                                                                                             |

## Going back to a local demo

`npm run export:localhost` (with a local node running) points the frontend at the local chain;
`node scripts/export-frontend.mjs --placeholder` restores the undeployed BSC placeholder.
