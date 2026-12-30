import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import { network } from 'hardhat';
import { type Address, type Hex, encodeAbiParameters, getAddress, zeroAddress, zeroHash } from 'viem';

/** Selling a held option before expiry through the OptionResale add-on, on the FHEVM mock. */

const BTC = 1_000_000n;
const USD = 1_000_000n;
const DAY = 86_400n;
const PREMIUM = 500n * USD;
const PRICE = 800n * USD;

enum Sale {
  None,
  Listed,
  Pending,
  Sold,
}

void describe('OptionResale', async function () {
  const { fhevm, viem, networkHelpers } = await network.create();
  const publicClient = await viem.getPublicClient();
  const [, writer, seller, buyer, outsider] = await viem.getWalletClients();
  type Wallet = typeof writer;

  async function deploy() {
    const mBTC = await viem.deployContract('FaucetToken', ['Mock Bitcoin', 'mBTC', 8, 10n * 100_000_000n]);
    const mUSDC = await viem.deployContract('FaucetToken', ['Mock USD Coin', 'mUSDC', 6, 1_000_000n * USD]);
    const cBTC = await viem.deployContract('ConfidentialWrapper', [mBTC.address, 'Confidential Bitcoin', 'cBTC']);
    const cUSDC = await viem.deployContract('ConfidentialWrapper', [mUSDC.address, 'Confidential USD Coin', 'cUSDC']);
    const options = await viem.deployContract('ConfidentialOptions', [cBTC.address, cUSDC.address]);
    const resale = await viem.deployContract('OptionResale', [options.address]);
    return { mBTC, mUSDC, cBTC, cUSDC, options, resale };
  }
  let f: Awaited<ReturnType<typeof deploy>>;
  let id: bigint;

  const now = async () => (await publicClient.getBlock()).timestamp;

  async function fund(who: Wallet, token: 'BTC' | 'USDC', amount: bigint) {
    const [erc20, wrapper] = token === 'BTC' ? [f.mBTC, f.cBTC] : [f.mUSDC, f.cUSDC];
    const underlying = amount * (await wrapper.read.rate());
    await erc20.write.faucet({ account: who.account });
    await erc20.write.approve([wrapper.address, underlying], { account: who.account });
    await wrapper.write.wrap([who.account.address, underlying], { account: who.account });
    const until = Number((await now()) + 365n * DAY);
    await f.cBTC.write.setOperator([f.options.address, until], { account: who.account });
    await f.cUSDC.write.setOperator([f.options.address, until], { account: who.account });
  }

  async function balance(token: 'BTC' | 'USDC', who: Wallet): Promise<bigint> {
    const wrapper = token === 'BTC' ? f.cBTC : f.cUSDC;
    const euint64 = await wrapper.read.confidentialBalanceOf([who.account.address]);
    if (euint64 === zeroHash) return 0n;
    return fhevm.helpers.decryptUint64({
      euint64,
      contractAddress: wrapper.address,
      userAddress: who.account.address,
    });
  }

  const read64 = (euint64: Hex, contractAddress: Address, who: Wallet) =>
    fhevm.helpers.decryptUint64({ euint64, contractAddress, userAddress: who.account.address });

  /** Pay `amount` to the resale contract in one transaction. */
  async function pay(who: Wallet, amount: bigint, token: 'BTC' | 'USDC' = 'USDC') {
    const wrapper = token === 'BTC' ? f.cBTC : f.cUSDC;
    const enc = await fhevm.helpers.encryptUint64({
      value: amount,
      contractAddress: wrapper.address,
      userAddress: who.account.address,
    });
    const data = encodeAbiParameters([{ type: 'uint256' }], [id]);
    return wrapper.write.confidentialTransferAndCall([f.resale.address, enc.externalEuint64, enc.inputProof, data], {
      account: who.account,
    });
  }

  async function list(who: Wallet, price = PRICE) {
    const enc = await fhevm.helpers.encryptUint64({
      value: price,
      contractAddress: f.resale.address,
      userAddress: who.account.address,
    });
    return f.resale.write.list([id, enc.externalEuint64, enc.inputProof], { account: who.account });
  }
  const deposit = (who: Wallet) => f.options.write.transferPosition([id, f.resale.address], { account: who.account });
  const invite = (who: Wallet, by = seller) =>
    f.resale.write.invite([id, who.account.address], { account: by.account });

  async function offer() {
    await list(seller);
    await deposit(seller);
    await invite(buyer);
  }

  async function proof() {
    const { purchaseOk } = await f.resale.read.getListing([id]);
    const r = await fhevm.helpers.decryptPublicBoolWithSignatures({ ebool: purchaseOk });
    return { ok: r.clearValue, sig: r.checkSignaturesArgs.decryptionProof };
  }
  async function settleSale() {
    const { ok, sig } = await proof();
    const hash = await f.resale.write.settleSale([id, ok, sig], { account: outsider.account });
    return { ok, hash };
  }

  const holder = async () => getAddress((await f.options.read.getOption([id])).holder);
  const saleStatus = async () => (await f.resale.read.getListing([id])).status;

  // Every test starts with `seller` holding a live 0.5 BTC call at 90,000 they paid 500 cUSDC for.
  beforeEach(async function () {
    f = await deploy();
    await fund(writer, 'BTC', BTC);
    await fund(seller, 'USDC', 50_000n * USD);
    await fund(buyer, 'USDC', 60_000n * USD);
    const enc = await fhevm.client.encryptValues({
      values: [
        { type: 'ebool', value: true },
        { type: 'euint64', value: BTC / 2n },
        { type: 'euint64', value: 90_000n * USD },
        { type: 'euint64', value: PREMIUM },
      ],
      contractAddress: f.options.address,
      userAddress: writer.account.address,
    });
    const [a, b, c, d] = enc.encryptedValues as readonly Hex[];
    await f.options.write.writeOption(
      [(await now()) + 7n * DAY, seller.account.address, a, b, c, d, enc.inputProof as Hex],
      { account: writer.account },
    );
    id = await f.options.read.optionCount();
    await f.options.write.buyOption([id], { account: seller.account });
    const { purchaseOk } = await f.options.read.getOption([id]);
    const r = await fhevm.helpers.decryptPublicBoolWithSignatures({ ebool: purchaseOk });
    await f.options.write.confirmPurchase([id, r.clearValue, r.checkSignaturesArgs.decryptionProof]);
    assert.equal(await holder(), getAddress(seller.account.address));
  });

  void it('swaps the option for the price, and the new holder can exercise', async function () {
    await offer();
    await pay(buyer, PRICE);
    assert.equal((await settleSale()).ok, true);

    assert.equal(await saleStatus(), Sale.Sold);
    assert.equal(await holder(), getAddress(buyer.account.address));
    assert.equal(await balance('USDC', seller), 50_000n * USD - PREMIUM + PRICE);
    assert.equal(await balance('USDC', buyer), 60_000n * USD - PRICE);

    await assert.rejects(f.options.write.exercise([id], { account: seller.account }), /NotHolder/);
    await f.options.write.exercise([id], { account: buyer.account });
    assert.equal(await balance('BTC', buyer), BTC / 2n);
    assert.equal(await balance('USDC', buyer), 60_000n * USD - PRICE - 45_000n * USD);
  });

  void it('shows invited buyers the price and terms but not what the seller paid, and outsiders nothing', async function () {
    await offer();
    const o = await f.options.read.getOption([id]);
    const { price } = await f.resale.read.getListing([id]);
    assert.equal(await read64(price, f.resale.address, buyer), PRICE);
    assert.equal(await read64(o.size, f.options.address, buyer), BTC / 2n);
    assert.equal(await read64(o.strike, f.options.address, buyer), 90_000n * USD);
    await assert.rejects(read64(o.premium, f.options.address, buyer));
    await assert.rejects(read64(price, f.resale.address, outsider));
    await assert.rejects(read64(o.strike, f.options.address, outsider));
    await assert.rejects(pay(outsider, 0n), /NotInvited/);
  });

  void it('refunds a wrong payment and reopens the sale', async function () {
    await offer();
    await pay(buyer, PRICE - 1n);
    assert.equal(await balance('USDC', buyer), 60_000n * USD); // the token returned it straight away
    assert.equal((await settleSale()).ok, false);
    assert.equal(await saleStatus(), Sale.Listed);
    assert.equal(await holder(), getAddress(f.resale.address));

    await pay(buyer, PRICE);
    assert.equal((await settleSale()).ok, true);
    assert.equal(await holder(), getAddress(buyer.account.address));
  });

  void it('never takes money for an option that was already exercised', async function () {
    await f.options.write.exercise([id], { account: seller.account });
    await offer();
    await pay(buyer, PRICE);
    assert.equal(await balance('USDC', buyer), 60_000n * USD);
    assert.equal((await settleSale()).ok, false);
  });

  void it('returns the option on withdraw, and drops old invitations when relisted', async function () {
    await offer();
    await assert.rejects(f.resale.write.withdraw([id], { account: buyer.account }), /NotSeller/);
    await f.resale.write.withdraw([id], { account: seller.account });
    assert.equal(await holder(), getAddress(seller.account.address));
    await assert.rejects(pay(buyer, PRICE), /InvalidStatus/);
    await assert.rejects(f.resale.write.withdraw([id], { account: seller.account }), /InvalidStatus/);

    await list(seller, PRICE * 2n);
    await deposit(seller);
    assert.equal(await f.resale.read.isInvited([id, buyer.account.address]), false);
    await assert.rejects(pay(buyer, PRICE * 2n), /NotInvited/);
  });

  void it('only lets the holder list, and a stale listing cannot capture a later holder’s option', async function () {
    await assert.rejects(list(outsider), /NotHolder/);
    await assert.rejects(list(writer), /NotHolder/);

    // The seller lists, never deposits, and gives the option away. The new holder's listing replaces theirs.
    await list(seller);
    await assert.rejects(invite(buyer), /NotDeposited/);
    await f.options.write.transferPosition([id, outsider.account.address], { account: seller.account });
    await assert.rejects(list(seller), /NotHolder/);
    await list(outsider);
    await deposit(outsider);
    await assert.rejects(f.resale.write.withdraw([id], { account: seller.account }), /NotSeller/);
    // Once deposited, nobody can overwrite the sale.
    await assert.rejects(list(outsider), /NotHolder/);
    await f.resale.write.withdraw([id], { account: outsider.account });
    assert.equal(await holder(), getAddress(outsider.account.address));
  });

  void it('refuses buyers the options contract could never accept', async function () {
    await list(seller);
    await deposit(seller);
    for (const bad of [
      zeroAddress,
      seller.account.address,
      writer.account.address,
      f.resale.address,
      f.options.address,
    ]) {
      await assert.rejects(f.resale.write.invite([id, bad], { account: seller.account }), /InvalidAddress/);
    }
    await assert.rejects(invite(buyer, outsider), /NotSeller/);
  });

  void it('rejects the wrong token, direct callbacks, forged results, and a second buyer or withdrawal mid-sale', async function () {
    await offer();
    await invite(outsider);
    await fund(buyer, 'BTC', BTC / 10n);
    await assert.rejects(pay(buyer, BTC / 10n, 'BTC'), /UnsupportedToken/);
    await assert.rejects(
      f.resale.write.onConfidentialTransferReceived([
        buyer.account.address,
        buyer.account.address,
        zeroHash,
        encodeAbiParameters([{ type: 'uint256' }], [id]),
      ]),
      /UnsupportedToken/,
    );

    await pay(buyer, 1n); // not enough
    const { ok, sig } = await proof();
    assert.equal(ok, false);
    await assert.rejects(f.resale.write.settleSale([id, true, sig]));
    await assert.rejects(pay(outsider, 0n), /InvalidStatus/);
    await assert.rejects(f.resale.write.withdraw([id], { account: seller.account }), /InvalidStatus/);
    await f.resale.write.settleSale([id, false, sig]);

    // The refusal's proof is worthless for the next payment.
    await pay(buyer, PRICE);
    await assert.rejects(f.resale.write.settleSale([id, false, sig]));
    assert.equal((await settleSale()).ok, true);
    await assert.rejects(f.resale.write.settleSale([id, true, sig]), /InvalidStatus/);
  });

  void it('refunds the buyer without any decryption if the option expires mid-sale', async function () {
    await offer();
    await pay(buyer, PRICE);
    assert.equal(await balance('USDC', buyer), 60_000n * USD - PRICE);
    await assert.rejects(f.resale.write.refundExpired([id]), /NotExpired/);
    const { ok, sig } = await proof();
    await networkHelpers.time.increase(8n * DAY);
    await assert.rejects(f.resale.write.settleSale([id, ok, sig]), /Expired/);
    // Settling the option itself first changes nothing for the buyer.
    await f.options.write.settle([id]);
    await f.resale.write.refundExpired([id], { account: outsider.account });
    assert.equal(await balance('USDC', buyer), 60_000n * USD);
    assert.equal(await balance('BTC', writer), BTC);
    await assert.rejects(f.resale.write.refundExpired([id]), /InvalidStatus/);
  });

  void it('lets the writer reclaim collateral when a listed option expires unsold', async function () {
    await offer();
    await networkHelpers.time.increase(8n * DAY);
    await assert.rejects(pay(buyer, PRICE), /Expired/);
    await f.options.write.settle([id]);
    assert.equal(await balance('BTC', writer), BTC);
    await f.resale.write.withdraw([id], { account: seller.account }); // clears the listing, nothing to return
    assert.equal(await saleStatus(), Sale.None);
  });

  void it('moves the claimable totals with the option', async function () {
    const claim = async (who: Wallet) => {
      const [, , claimBase] = await f.options.read.portfolioOf([who.account.address]);
      return claimBase === zeroHash ? 0n : read64(claimBase, f.options.address, who);
    };
    assert.equal(await claim(seller), BTC / 2n);
    await offer();
    assert.equal(await claim(seller), 0n);
    await pay(buyer, PRICE);
    await settleSale();
    assert.equal(await claim(buyer), BTC / 2n);
  });

  void it('stays within the BSC testnet HCU caps', async function () {
    const measure = async (label: string, hash: Hex) => {
      const { globalHCU, maxHCUDepth } = await fhevm.computeTransactionHCU(hash);
      console.log(`    ${label.padEnd(26)} ${String(globalHCU).padStart(10)} ${String(maxHCUDepth).padStart(10)}`);
      assert.ok(globalHCU <= 20_000_000 && maxHCUDepth <= 5_000_000, label);
    };
    await measure('list', await list(seller));
    await measure('deposit', await deposit(seller));
    await measure('invite', await invite(buyer));
    await measure('pay', await pay(buyer, PRICE));
    await measure('settleSale', (await settleSale()).hash);
  });
});
