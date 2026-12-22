import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import { network } from 'hardhat';
import { type Address, type Hex, encodeAbiParameters, getAddress, zeroAddress, zeroHash } from 'viem';

/**
 * End-to-end tests for ConfidentialOptions on the FHEVM mock.
 *
 * Covers the paths mocks make easy to skip (per Zama's guidance): ERC-7984 transfers that silently move zero,
 * access to stored handles across transactions, and public-decryption proofs that are forged or replayed.
 */

const BTC = 1_000_000n; // 1 cBTC (6 decimals)
const USD = 1_000_000n; // 1 cUSDC (6 decimals)
const DAY = 86_400n;
const SETTLE_BATCH = 5n; // must match SETTLE_BATCH in frontend/src/components/OptionBook.tsx

enum Status {
  None,
  Open,
  Pending,
  Active,
  Settled,
  Cancelled,
  Auction,
  Awarding,
}

void describe('ConfidentialOptions', async function () {
  const connection = await network.create();
  const { fhevm, viem, networkHelpers } = connection;
  const publicClient = await viem.getPublicClient();
  const [, writer, buyer, outsider, rfqTaker, maker3] = await viem.getWalletClients();

  type Fixture = Awaited<ReturnType<typeof deploy>>;
  let f: Fixture;

  async function deploy() {
    const mBTC = await viem.deployContract('FaucetToken', ['Mock Bitcoin', 'mBTC', 8, 10n * 100_000_000n]);
    const mUSDC = await viem.deployContract('FaucetToken', ['Mock USD Coin', 'mUSDC', 6, 1_000_000n * USD]);
    const cBTC = await viem.deployContract('ConfidentialWrapper', [mBTC.address, 'Confidential Bitcoin', 'cBTC']);
    const cUSDC = await viem.deployContract('ConfidentialWrapper', [mUSDC.address, 'Confidential USD Coin', 'cUSDC']);
    const options = await viem.deployContract('ConfidentialOptions', [cBTC.address, cUSDC.address]);
    return { mBTC, mUSDC, cBTC, cUSDC, options };
  }

  async function now(): Promise<bigint> {
    return (await publicClient.getBlock()).timestamp;
  }

  /** Faucet the ERC-20 and shield `amount` of confidential units, without approving any operator. */
  async function shield(who: typeof writer, token: 'BTC' | 'USDC', confidentialAmount: bigint) {
    const [erc20, wrapper] = token === 'BTC' ? [f.mBTC, f.cBTC] : [f.mUSDC, f.cUSDC];
    const underlying = confidentialAmount * (await wrapper.read.rate());
    if ((await erc20.read.balanceOf([who.account.address])) < underlying) {
      await erc20.write.faucet({ account: who.account });
    }
    await erc20.write.approve([wrapper.address, underlying], { account: who.account });
    await wrapper.write.wrap([who.account.address, underlying], { account: who.account });
  }

  /** Send `amount` to the options contract with confidentialTransferAndCall: one transaction, no operator. */
  async function sendAndCall(who: typeof writer, token: 'BTC' | 'USDC', amount: bigint, action: number, id: bigint) {
    const wrapper = token === 'BTC' ? f.cBTC : f.cUSDC;
    const enc = await fhevm.helpers.encryptUint64({
      value: amount,
      contractAddress: wrapper.address,
      userAddress: who.account.address,
    });
    const data = encodeAbiParameters([{ type: 'uint8' }, { type: 'uint256' }], [action, id]);
    return wrapper.write.confidentialTransferAndCall([f.options.address, enc.externalEuint64, enc.inputProof, data], {
      account: who.account,
    });
  }

  async function confirm(id: bigint): Promise<boolean> {
    const opt = await f.options.read.getOption([id]);
    const { clearValue, checkSignaturesArgs } = await fhevm.helpers.decryptPublicBoolWithSignatures({
      ebool: opt.purchaseOk,
    });
    await f.options.write.confirmPurchase([id, clearValue, checkSignaturesArgs.decryptionProof], {
      account: outsider.account,
    });
    return clearValue;
  }

  /**
   * Faucet the ERC-20, shield `amount` of confidential units, and approve the options contract as operator on BOTH
   * tokens: writes and exercises always move both legs so that call vs put stays hidden.
   */
  async function fund(who: typeof writer, token: 'BTC' | 'USDC', confidentialAmount: bigint) {
    const [erc20, wrapper] = token === 'BTC' ? [f.mBTC, f.cBTC] : [f.mUSDC, f.cUSDC];
    const rate = await wrapper.read.rate();
    const underlying = confidentialAmount * rate;
    if ((await erc20.read.balanceOf([who.account.address])) < underlying) {
      await erc20.write.faucet({ account: who.account });
    }
    await erc20.write.approve([wrapper.address, underlying], { account: who.account });
    await wrapper.write.wrap([who.account.address, underlying], { account: who.account });
    const until = Number((await now()) + 365n * DAY);
    await f.cBTC.write.setOperator([f.options.address, until], { account: who.account });
    await f.cUSDC.write.setOperator([f.options.address, until], { account: who.account });
  }

  async function balance(token: 'BTC' | 'USDC', who: Address): Promise<bigint> {
    const wrapper = token === 'BTC' ? f.cBTC : f.cUSDC;
    const handle = await wrapper.read.confidentialBalanceOf([who]);
    if (handle === zeroHash) return 0n; // never held the token
    return fhevm.helpers.decryptUint64({ euint64: handle, contractAddress: wrapper.address, userAddress: who });
  }

  async function decrypt64(handle: Hex, who: Address): Promise<bigint> {
    return fhevm.helpers.decryptUint64({ euint64: handle, contractAddress: f.options.address, userAddress: who });
  }

  async function decryptBool(handle: Hex, who: Address): Promise<boolean> {
    return fhevm.helpers.decryptBool({ ebool: handle, contractAddress: f.options.address, userAddress: who });
  }

  async function write(params: {
    isCall: boolean;
    size: bigint;
    strike: bigint;
    premium: bigint;
    taker?: Address;
    expiresIn?: bigint;
    from?: typeof writer;
  }): Promise<bigint> {
    const from = params.from ?? writer;
    // One input proof covers all four encrypted terms, including call vs put.
    const enc = await fhevm.client.encryptValues({
      values: [
        { type: 'ebool', value: params.isCall },
        { type: 'euint64', value: params.size },
        { type: 'euint64', value: params.strike },
        { type: 'euint64', value: params.premium },
      ],
      contractAddress: f.options.address,
      userAddress: from.account.address,
    });
    const expiry = (await now()) + (params.expiresIn ?? 7n * DAY);
    await f.options.write.writeOption(
      [
        expiry,
        params.taker ?? buyer.account.address,
        enc.encryptedValues[0] as Hex,
        enc.encryptedValues[1] as Hex,
        enc.encryptedValues[2] as Hex,
        enc.encryptedValues[3] as Hex,
        enc.inputProof as Hex,
      ],
      { account: from.account },
    );
    return f.options.read.optionCount();
  }

  async function buyAndConfirm(id: bigint, from = buyer): Promise<boolean> {
    await f.options.write.buyOption([id], { account: from.account });
    const opt = await f.options.read.getOption([id]);
    assert.equal(opt.status, Status.Pending);
    const { clearValue, checkSignaturesArgs } = await fhevm.helpers.decryptPublicBoolWithSignatures({
      ebool: opt.purchaseOk,
    });
    // Anyone can relay the KMS-signed result.
    await f.options.write.confirmPurchase([id, clearValue, checkSignaturesArgs.decryptionProof], {
      account: outsider.account,
    });
    return clearValue;
  }

  /** Close bidding, fetch the KMS-signed winner, settle. Returns the winner (zero address if none). */
  async function award(id: bigint): Promise<Address> {
    await f.options.write.closeAuction([id], { account: outsider.account });
    const a = await f.options.read.getAuction([id]);
    const { clearValue, checkSignaturesArgs } = await fhevm.helpers.decryptPublicAddressWithSignatures({
      eaddress: a.winner,
    });
    await f.options.write.settleAuction([id, clearValue, checkSignaturesArgs.decryptionProof], {
      account: outsider.account,
    });
    return getAddress(clearValue);
  }

  /** Write an RFQ call with `reserve` as the secret premium, start an auction, invite `makers`. */
  async function auction(reserve: bigint, makers: (typeof writer)[], biddingFor = DAY) {
    const id = await write({ isCall: true, size: BTC, strike: 100_000n * USD, premium: reserve, taker: zeroAddress });
    await f.options.write.startAuction([id, (await now()) + biddingFor], { account: writer.account });
    for (const m of makers) {
      await f.options.write.shareTerms([id, m.account.address], { account: writer.account });
    }
    return id;
  }

  beforeEach(async function () {
    f = await deploy();
  });

  void describe('covered call', function () {
    void it('lets the buyer decrypt terms, buy, and exercise atomically', async function () {
      await fund(writer, 'BTC', 2n * BTC);
      await fund(buyer, 'USDC', 100_000n * USD);

      // 0.5 BTC call, strike 90,000, premium 1,500
      const id = await write({ isCall: true, size: BTC / 2n, strike: 90_000n * USD, premium: 1_500n * USD });
      let opt = await f.options.read.getOption([id]);
      assert.equal(opt.status, Status.Open);
      assert.equal(getAddress(opt.writer), getAddress(writer.account.address));

      // The designated taker can decrypt the terms before committing.
      assert.equal(await decrypt64(opt.size, buyer.account.address), BTC / 2n);
      assert.equal(await decrypt64(opt.strike, buyer.account.address), 90_000n * USD);
      assert.equal(await decrypt64(opt.premium, buyer.account.address), 1_500n * USD);
      assert.equal(await decryptBool(opt.isCall, buyer.account.address), true);
      assert.equal(await decrypt64(opt.payQuote, buyer.account.address), 45_000n * USD);
      assert.equal(await decrypt64(opt.payBase, buyer.account.address), 0n);
      assert.equal(await balance('BTC', writer.account.address), 2n * BTC - BTC / 2n);

      assert.equal(await buyAndConfirm(id), true);
      opt = await f.options.read.getOption([id]);
      assert.equal(opt.status, Status.Active);
      assert.equal(getAddress(opt.holder), getAddress(buyer.account.address));
      assert.equal(await balance('USDC', writer.account.address), 1_500n * USD);

      await f.options.write.exercise([id], { account: buyer.account });
      opt = await f.options.read.getOption([id]);
      assert.equal(await decryptBool(opt.exercised, buyer.account.address), true);
      assert.equal(await decryptBool(opt.exercised, writer.account.address), true);
      assert.equal(await balance('BTC', buyer.account.address), BTC / 2n);
      assert.equal(await balance('USDC', buyer.account.address), 100_000n * USD - 1_500n * USD - 45_000n * USD);
      assert.equal(await balance('USDC', writer.account.address), 1_500n * USD + 45_000n * USD);

      // After expiry, settlement returns nothing because the collateral was delivered.
      await networkHelpers.time.increase(8n * DAY);
      await f.options.write.settle([id], { account: outsider.account });
      assert.equal((await f.options.read.getOption([id])).status, Status.Settled);
      assert.equal(await balance('BTC', writer.account.address), 2n * BTC - BTC / 2n);
    });

    void it('returns the collateral to the writer when the option expires unexercised', async function () {
      await fund(writer, 'BTC', BTC);
      await fund(buyer, 'USDC', 10_000n * USD);
      const id = await write({ isCall: true, size: BTC, strike: 120_000n * USD, premium: 900n * USD });
      assert.equal(await buyAndConfirm(id), true);

      await assert.rejects(f.options.write.settle([id]), /NotExpired/);
      await networkHelpers.time.increase(8n * DAY);
      await assert.rejects(f.options.write.exercise([id], { account: buyer.account }), /Expired/);
      await f.options.write.settle([id]);
      // Both parties can still read the (now empty) collateral after settlement.
      const done = await f.options.read.getOption([id]);
      assert.equal(await decrypt64(done.collateralBase, writer.account.address), 0n);
      assert.equal(await decrypt64(done.collateralBase, buyer.account.address), 0n);

      assert.equal(await balance('BTC', writer.account.address), BTC);
      assert.equal(await balance('USDC', writer.account.address), 900n * USD);
      assert.equal(await balance('BTC', buyer.account.address), 0n);
    });
  });

  void describe('cash-secured put', function () {
    void it('locks the notional and swaps it for the underlying on exercise', async function () {
      await fund(writer, 'USDC', 200_000n * USD);
      await fund(buyer, 'BTC', 2n * BTC);
      await fund(buyer, 'USDC', 1_000n * USD);

      // Right to sell 2 BTC at 80,000 => writer escrows 160,000 cUSDC
      const id = await write({ isCall: false, size: 2n * BTC, strike: 80_000n * USD, premium: 700n * USD });
      assert.equal(await balance('USDC', writer.account.address), 40_000n * USD);
      const opt = await f.options.read.getOption([id]);
      assert.equal(await decryptBool(opt.isCall, buyer.account.address), false);
      assert.equal(await decrypt64(opt.collateralQuote, writer.account.address), 160_000n * USD);
      assert.equal(await decrypt64(opt.collateralBase, writer.account.address), 0n);
      assert.equal(await decrypt64(opt.payBase, buyer.account.address), 2n * BTC);
      assert.equal(await decrypt64(opt.payQuote, buyer.account.address), 0n);

      assert.equal(await buyAndConfirm(id), true);
      await f.options.write.exercise([id], { account: buyer.account });

      assert.equal(await balance('BTC', buyer.account.address), 0n);
      assert.equal(await balance('BTC', writer.account.address), 2n * BTC);
      assert.equal(await balance('USDC', buyer.account.address), 300n * USD + 160_000n * USD);
      assert.equal(await balance('USDC', writer.account.address), 40_000n * USD + 700n * USD);
    });
  });

  void describe('silent zero transfers', function () {
    void it('reopens the offer and refunds when the buyer cannot pay the premium', async function () {
      await fund(writer, 'BTC', BTC);
      await fund(buyer, 'USDC', 100n * USD); // premium is 500

      const id = await write({ isCall: true, size: BTC, strike: 90_000n * USD, premium: 500n * USD });
      assert.equal(await buyAndConfirm(id), false);

      const opt = await f.options.read.getOption([id]);
      assert.equal(opt.status, Status.Open);
      assert.equal(opt.holder, zeroAddress);
      assert.equal(await balance('USDC', buyer.account.address), 100n * USD);
      assert.equal(await balance('USDC', writer.account.address), 0n);
    });

    void it('never activates an offer the writer did not fully collateralise', async function () {
      await fund(writer, 'BTC', BTC / 10n); // has 0.1 BTC, writes 1 BTC
      await fund(buyer, 'USDC', 10_000n * USD);

      const id = await write({ isCall: true, size: BTC, strike: 90_000n * USD, premium: 500n * USD });
      const opt = await f.options.read.getOption([id]);
      assert.equal(await decryptBool(opt.funded, writer.account.address), false);
      assert.equal(await decrypt64(opt.collateralBase, writer.account.address), 0n);

      assert.equal(await buyAndConfirm(id), false);
      assert.equal(await balance('USDC', buyer.account.address), 10_000n * USD);
      assert.equal((await f.options.read.getOption([id])).status, Status.Open);

      await f.options.write.cancelOffer([id], { account: writer.account });
      assert.equal(await balance('BTC', writer.account.address), BTC / 10n);
    });

    void it('refunds a short exercise, then allows a full one, and never double-delivers', async function () {
      await fund(writer, 'BTC', BTC);
      await fund(buyer, 'USDC', 5_000n * USD);

      const id = await write({ isCall: true, size: BTC / 10n, strike: 90_000n * USD, premium: 100n * USD });
      assert.equal(await buyAndConfirm(id), true);

      // Holder has 4,900 but exercise costs 9,000: payment is refunded, collateral stays locked.
      await f.options.write.exercise([id], { account: buyer.account });
      let opt = await f.options.read.getOption([id]);
      assert.equal(await decryptBool(opt.exercised, buyer.account.address), false);
      assert.equal(await decrypt64(opt.collateralBase, writer.account.address), BTC / 10n);
      assert.equal(await balance('USDC', buyer.account.address), 4_900n * USD);
      assert.equal(await balance('BTC', buyer.account.address), 0n);

      // Top up and exercise for real.
      await fund(buyer, 'USDC', 10_000n * USD);
      await f.options.write.exercise([id], { account: buyer.account });
      opt = await f.options.read.getOption([id]);
      assert.equal(await decryptBool(opt.exercised, buyer.account.address), true);
      assert.equal(await balance('BTC', buyer.account.address), BTC / 10n);
      assert.equal(await balance('USDC', buyer.account.address), 14_900n * USD - 9_000n * USD);

      // A second exercise refunds and delivers nothing.
      await f.options.write.exercise([id], { account: buyer.account });
      assert.equal(await balance('BTC', buyer.account.address), BTC / 10n);
      assert.equal(await balance('USDC', buyer.account.address), 5_900n * USD);
      assert.equal(await balance('USDC', writer.account.address), 100n * USD + 9_000n * USD);
    });
  });

  void describe('confidentiality and access control', function () {
    void it('hides terms from outsiders and gates purchase to approved takers (RFQ)', async function () {
      await fund(writer, 'BTC', BTC);
      await fund(rfqTaker, 'USDC', 10_000n * USD);
      await fund(outsider, 'USDC', 10_000n * USD);

      const id = await write({
        isCall: true,
        size: BTC,
        strike: 95_000n * USD,
        premium: 1_000n * USD,
        taker: zeroAddress,
      });
      const opt = await f.options.read.getOption([id]);

      await assert.rejects(decrypt64(opt.strike, outsider.account.address));
      await assert.rejects(decrypt64(opt.strike, rfqTaker.account.address));
      await assert.rejects(f.options.write.buyOption([id], { account: rfqTaker.account }), /NotApprovedTaker/);
      await assert.rejects(
        f.options.write.shareTerms([id, rfqTaker.account.address], { account: outsider.account }),
        /NotWriter/,
      );

      await f.options.write.shareTerms([id, rfqTaker.account.address], { account: writer.account });
      assert.equal(await decrypt64(opt.strike, rfqTaker.account.address), 95_000n * USD);
      await assert.rejects(decrypt64(opt.strike, outsider.account.address));
      await assert.rejects(f.options.write.buyOption([id], { account: outsider.account }), /NotApprovedTaker/);

      assert.equal(await buyAndConfirm(id, rfqTaker), true);
      await assert.rejects(f.options.write.exercise([id], { account: outsider.account }), /NotHolder/);
    });

    void it('rejects a forged purchase result and a replayed proof', async function () {
      await fund(writer, 'BTC', BTC);
      await fund(buyer, 'USDC', 100n * USD);
      const id = await write({ isCall: true, size: BTC, strike: 90_000n * USD, premium: 500n * USD });

      await f.options.write.buyOption([id], { account: buyer.account });
      const opt = await f.options.read.getOption([id]);
      const { clearValue, checkSignaturesArgs } = await fhevm.helpers.decryptPublicBoolWithSignatures({
        ebool: opt.purchaseOk,
      });
      assert.equal(clearValue, false);

      // Claiming success with a proof for "false" must fail.
      await assert.rejects(f.options.write.confirmPurchase([id, true, checkSignaturesArgs.decryptionProof]));
      await f.options.write.confirmPurchase([id, false, checkSignaturesArgs.decryptionProof]);

      // Replaying the same proof against a new purchase attempt fails: it binds the old handle.
      await fund(buyer, 'USDC', 1_000n * USD);
      await f.options.write.buyOption([id], { account: buyer.account });
      await assert.rejects(f.options.write.confirmPurchase([id, true, checkSignaturesArgs.decryptionProof]));
      const next = await f.options.read.getOption([id]);
      const fresh = await fhevm.helpers.decryptPublicBoolWithSignatures({ ebool: next.purchaseOk });
      assert.equal(fresh.clearValue, true);
      await f.options.write.confirmPurchase([id, true, fresh.checkSignaturesArgs.decryptionProof]);
      assert.equal((await f.options.read.getOption([id])).status, Status.Active);
    });

    void it('transfers a position and its decryption rights', async function () {
      await fund(writer, 'BTC', BTC);
      await fund(buyer, 'USDC', 1_000n * USD);
      await fund(rfqTaker, 'USDC', 100_000n * USD);
      const id = await write({ isCall: true, size: BTC, strike: 90_000n * USD, premium: 500n * USD });
      await buyAndConfirm(id);

      await assert.rejects(
        f.options.write.transferPosition([id, rfqTaker.account.address], { account: outsider.account }),
        /NotHolder/,
      );
      await f.options.write.transferPosition([id, rfqTaker.account.address], { account: buyer.account });
      const opt = await f.options.read.getOption([id]);
      assert.equal(await decrypt64(opt.payQuote, rfqTaker.account.address), 90_000n * USD);
      await assert.rejects(f.options.write.exercise([id], { account: buyer.account }), /NotHolder/);
      await f.options.write.exercise([id], { account: rfqTaker.account });
      assert.equal(await balance('BTC', rfqTaker.account.address), BTC);
    });
  });

  void describe('lifecycle guards', function () {
    void it('lets the writer cancel an unsold offer and blocks invalid transitions', async function () {
      await fund(writer, 'BTC', BTC);
      await assert.rejects(write({ isCall: true, size: BTC, strike: 1n, premium: 1n, expiresIn: 0n }), /InvalidExpiry/);
      const id = await write({ isCall: true, size: BTC, strike: 90_000n * USD, premium: 500n * USD });
      assert.equal(await balance('BTC', writer.account.address), 0n);

      await assert.rejects(f.options.write.cancelOffer([id], { account: buyer.account }), /NotWriter/);
      await f.options.write.cancelOffer([id], { account: writer.account });
      assert.equal((await f.options.read.getOption([id])).status, Status.Cancelled);
      const cancelled = await f.options.read.getOption([id]);
      assert.equal(await decrypt64(cancelled.collateralBase, writer.account.address), 0n);
      assert.equal(await decrypt64(cancelled.collateralQuote, writer.account.address), 0n);
      assert.equal(await balance('BTC', writer.account.address), BTC);
      await assert.rejects(f.options.write.buyOption([id], { account: buyer.account }), /InvalidStatus/);
    });

    void it('treats out-of-range terms as unfunded', async function () {
      await fund(writer, 'BTC', BTC);
      await fund(buyer, 'USDC', 1_000n * USD);
      const id = await write({ isCall: true, size: BTC, strike: 0n, premium: 10n * USD });
      const opt = await f.options.read.getOption([id]);
      assert.equal(await decryptBool(opt.funded, writer.account.address), false);
      assert.equal(await buyAndConfirm(id), false);
    });
  });

  void describe('one-transaction flows (ERC-7984 receiver)', function () {
    void it('buys with confidentialTransferAndCall, without any operator approval', async function () {
      await fund(writer, 'BTC', BTC);
      await shield(buyer, 'USDC', 60_000n * USD); // no setOperator for the buyer

      const id = await write({ isCall: true, size: BTC / 2n, strike: 100_000n * USD, premium: 1_000n * USD });
      await sendAndCall(buyer, 'USDC', 1_000n * USD, 1, id);
      assert.equal((await f.options.read.getOption([id])).status, Status.Pending);
      assert.equal(await confirm(id), true);
      assert.equal((await f.options.read.getOption([id])).holder, getAddress(buyer.account.address));
      assert.equal(await balance('USDC', writer.account.address), 1_000n * USD);
      assert.equal(await balance('USDC', buyer.account.address), 59_000n * USD);
    });

    void it('has the token refund a wrong premium in the same transaction', async function () {
      await fund(writer, 'BTC', BTC);
      await shield(buyer, 'USDC', 60_000n * USD);
      const id = await write({ isCall: true, size: BTC / 2n, strike: 100_000n * USD, premium: 1_000n * USD });

      // Underpay the premium: the callback returns encrypted false and the token refunds in the same tx.
      await sendAndCall(buyer, 'USDC', 999n * USD, 1, id);
      assert.equal(await balance('USDC', buyer.account.address), 60_000n * USD);
      assert.equal(await confirm(id), false);
      assert.equal((await f.options.read.getOption([id])).status, Status.Open);
      assert.equal(await balance('USDC', buyer.account.address), 60_000n * USD); // no double refund
    });

    void it('rejects callbacks from the wrong token, unknown actions and direct calls', async function () {
      await fund(writer, 'BTC', BTC);
      await shield(buyer, 'BTC', BTC);
      await shield(buyer, 'USDC', 10_000n * USD);
      const id = await write({ isCall: true, size: BTC / 2n, strike: 100_000n * USD, premium: 1_000n * USD });

      await assert.rejects(sendAndCall(buyer, 'BTC', 1_000n * USD, 1, id)); // premium must be QUOTE
      // Unknown action. Exercise has no one-transaction path: it would move only one token and reveal call vs put.
      await assert.rejects(sendAndCall(buyer, 'USDC', 1_000n * USD, 9, id), /UnknownAction/);
      await assert.rejects(sendAndCall(buyer, 'USDC', 1_000n * USD, 2, id), /InvalidStatus/); // a bid, but no auction
      await assert.rejects(sendAndCall(outsider, 'USDC', 0n, 1, id)); // not an approved taker
      await assert.rejects(
        f.options.write.onConfidentialTransferReceived([buyer.account.address, buyer.account.address, zeroHash, '0x'], {
          account: buyer.account,
        }),
      );
      assert.equal(await balance('USDC', buyer.account.address), 10_000n * USD);
    });
  });

  void describe('sealed-bid RFQ', function () {
    void it('awards the best bid at the second price, refunds losers, and never reveals a bid', async function () {
      await fund(writer, 'BTC', BTC);
      for (const m of [buyer, rfqTaker, maker3]) await shield(m, 'USDC', 5_000n * USD);
      const id = await auction(500n * USD, [buyer, rfqTaker, maker3]);
      assert.equal((await f.options.read.getOption([id])).status, Status.Auction);

      // Bidders see what they bid on, but not the writer's reserve.
      const opt = await f.options.read.getOption([id]);
      assert.equal(await decrypt64(opt.size, buyer.account.address), BTC);
      await assert.rejects(decrypt64(opt.premium, buyer.account.address));

      await sendAndCall(buyer, 'USDC', 800n * USD, 2, id);
      await sendAndCall(rfqTaker, 'USDC', 1_200n * USD, 2, id);
      await sendAndCall(maker3, 'USDC', 300n * USD, 2, id); // under the reserve: the token refunds it at once
      assert.equal(await balance('USDC', maker3.account.address), 5_000n * USD);
      assert.equal(
        await decrypt64(await f.options.read.bidOf([id, buyer.account.address]), buyer.account.address),
        800n * USD,
      );
      // Another bidder's escrow is not readable, by them or by the writer.
      await assert.rejects(
        decrypt64(await f.options.read.bidOf([id, buyer.account.address]), rfqTaker.account.address),
      );
      await assert.rejects(decrypt64(await f.options.read.bidOf([id, buyer.account.address]), writer.account.address));

      await assert.rejects(sendAndCall(outsider, 'USDC', 0n, 2, id)); // not invited
      await assert.rejects(sendAndCall(buyer, 'USDC', 900n * USD, 2, id), /AlreadyBid/);
      await assert.rejects(f.options.write.closeAuction([id]), /BiddingOpen/);
      await assert.rejects(f.options.write.cancelOffer([id], { account: writer.account }), /InvalidStatus/);
      await assert.rejects(f.options.write.withdrawBid([id], { account: buyer.account }), /AuctionNotSettled/);

      await networkHelpers.time.increase(DAY);
      await assert.rejects(sendAndCall(rfqTaker, 'USDC', 1n, 2, id));
      assert.equal(await award(id), getAddress(rfqTaker.account.address));

      // The winner holds the option and paid the second-highest bid, 800, not their own 1,200.
      const after = await f.options.read.getOption([id]);
      assert.equal(after.status, Status.Active);
      assert.equal(getAddress(after.holder), getAddress(rfqTaker.account.address));
      assert.equal(await decrypt64(after.premium, writer.account.address), 800n * USD);
      assert.equal(await decrypt64(after.premium, rfqTaker.account.address), 800n * USD);
      assert.equal(await balance('USDC', writer.account.address), 800n * USD);
      assert.equal(await balance('USDC', rfqTaker.account.address), 4_200n * USD);

      // The loser withdraws in full; nobody can withdraw twice.
      assert.equal(await balance('USDC', buyer.account.address), 4_200n * USD);
      await f.options.write.withdrawBid([id], { account: buyer.account });
      assert.equal(await balance('USDC', buyer.account.address), 5_000n * USD);
      await assert.rejects(f.options.write.withdrawBid([id], { account: buyer.account }), /NoBid/);
      await assert.rejects(f.options.write.withdrawBid([id], { account: rfqTaker.account }), /NoBid/);

      // The winner exercises like any holder.
      await fund(rfqTaker, 'USDC', 100_000n * USD);
      await f.options.write.exercise([id], { account: rfqTaker.account });
      assert.equal(await balance('BTC', rfqTaker.account.address), BTC);
    });

    void it('charges the reserve to a lone bidder', async function () {
      await fund(writer, 'BTC', BTC);
      await shield(buyer, 'USDC', 5_000n * USD);
      const id = await auction(500n * USD, [buyer]);
      await sendAndCall(buyer, 'USDC', 2_000n * USD, 2, id);
      await networkHelpers.time.increase(DAY);
      assert.equal(await award(id), getAddress(buyer.account.address));
      assert.equal(await balance('USDC', writer.account.address), 500n * USD);
      assert.equal(await balance('USDC', buyer.account.address), 4_500n * USD);
    });

    void it('reopens the offer when no bid meets the reserve, then lets the writer cancel', async function () {
      await fund(writer, 'BTC', BTC);
      await shield(buyer, 'USDC', 5_000n * USD);
      const id = await auction(1_000n * USD, [buyer]);
      await sendAndCall(buyer, 'USDC', 999n * USD, 2, id);
      await networkHelpers.time.increase(DAY);
      assert.equal(await award(id), zeroAddress);
      assert.equal((await f.options.read.getOption([id])).status, Status.Open);
      await assert.rejects(
        f.options.write.startAuction([id, (await now()) + DAY], { account: writer.account }),
        /InvalidStatus/,
      );
      await f.options.write.withdrawBid([id], { account: buyer.account }); // zero escrowed: refunded at bid time
      assert.equal(await balance('USDC', buyer.account.address), 5_000n * USD);
      await f.options.write.cancelOffer([id], { account: writer.account });
      assert.equal(await balance('BTC', writer.account.address), BTC);
    });

    void it('never awards an offer whose collateral did not move', async function () {
      await fund(writer, 'BTC', BTC / 10n); // writes 1 BTC with 0.1
      await shield(buyer, 'USDC', 5_000n * USD);
      const id = await auction(100n * USD, [buyer]);
      await sendAndCall(buyer, 'USDC', 1_000n * USD, 2, id);
      await networkHelpers.time.increase(DAY);
      assert.equal(await award(id), zeroAddress);
      await f.options.write.withdrawBid([id], { account: buyer.account });
      assert.equal(await balance('USDC', buyer.account.address), 5_000n * USD);
    });
  });

  void describe('hidden option type', function () {
    void it('makes a call and a put indistinguishable on-chain, from write to exercise', async function () {
      await fund(writer, 'BTC', BTC);
      await fund(writer, 'USDC', 100_000n * USD);
      await fund(buyer, 'BTC', BTC);
      await fund(buyer, 'USDC', 100_000n * USD);

      /** What an observer sees: which contract emitted which event, in order. */
      const footprint = async (hash: Hex) => {
        const receipt = await publicClient.waitForTransactionReceipt({ hash });
        return receipt.logs.map((l) => `${getAddress(l.address)}:${l.topics[0] ?? ''}:${String(l.topics.length)}`);
      };
      const writeTx = async (isCall: boolean) => {
        await write({ isCall, size: BTC / 4n, strike: 40_000n * USD, premium: 100n * USD });
        const block = await publicClient.getBlock({ includeTransactions: false });
        return block.transactions[0];
      };

      // Warm-up: the contract's very first escrow initialises its balance in both tokens (two extra
      // TrivialEncrypt events whatever the direction), so compare steady-state transactions.
      await writeTx(true);
      await f.options.write.cancelOffer([await f.options.read.optionCount()], { account: writer.account });

      const putWrite = await writeTx(false);
      const putId = await f.options.read.optionCount();
      const callWrite = await writeTx(true);
      const callId = await f.options.read.optionCount();
      assert.deepEqual(await footprint(putWrite), await footprint(callWrite));

      // The flag itself is a ciphertext: the counterparty can read it, an outsider cannot.
      const callOpt = await f.options.read.getOption([callId]);
      const putOpt = await f.options.read.getOption([putId]);
      assert.equal(await decryptBool(callOpt.isCall, buyer.account.address), true);
      assert.equal(await decryptBool(putOpt.isCall, buyer.account.address), false);
      await assert.rejects(decryptBool(callOpt.isCall, outsider.account.address));

      assert.equal(await buyAndConfirm(callId), true);
      assert.equal(await buyAndConfirm(putId), true);
      const callEx = await f.options.write.exercise([callId], { account: buyer.account });
      const putEx = await f.options.write.exercise([putId], { account: buyer.account });
      assert.deepEqual(await footprint(putEx), await footprint(callEx));

      // Both swaps really happened: call 10,000 USDC -> 0.25 BTC, put 0.25 BTC -> 10,000 USDC.
      assert.equal(await balance('BTC', buyer.account.address), BTC);
      assert.equal(await balance('USDC', buyer.account.address), 100_000n * USD - 200n * USD);
      assert.equal(await balance('BTC', writer.account.address), BTC);
      assert.equal(await balance('USDC', writer.account.address), 100_000n * USD + 200n * USD);
    });

    void it('refunds a put exercise when the holder lacks the underlying', async function () {
      await fund(writer, 'USDC', 100_000n * USD);
      await fund(buyer, 'USDC', 1_000n * USD); // no BTC to deliver
      const id = await write({ isCall: false, size: BTC, strike: 50_000n * USD, premium: 100n * USD });
      assert.equal(await buyAndConfirm(id), true);

      await f.options.write.exercise([id], { account: buyer.account });
      const opt = await f.options.read.getOption([id]);
      assert.equal(await decryptBool(opt.exercised, buyer.account.address), false);
      assert.equal(await decrypt64(opt.collateralQuote, writer.account.address), 50_000n * USD);
      assert.equal(await balance('USDC', buyer.account.address), 900n * USD);

      await networkHelpers.time.increase(8n * DAY);
      await f.options.write.settle([id]);
      assert.equal(await balance('USDC', writer.account.address), 100_000n * USD + 100n * USD);
    });
  });

  void describe('selective disclosure', function () {
    void it('reveals the terms publicly only after the writer and the holder both agree', async function () {
      await fund(writer, 'BTC', BTC);
      await fund(buyer, 'USDC', 10_000n * USD);
      const id = await write({
        isCall: true,
        size: BTC / 4n,
        strike: 120_000n * USD,
        premium: 750n * USD,
        expiresIn: DAY,
      });
      await assert.rejects(f.options.write.discloseTerms([id], { account: writer.account })); // still open
      assert.equal(await buyAndConfirm(id), true);
      await networkHelpers.time.increase(DAY + 1n);
      await f.options.write.settle([id]);

      await assert.rejects(f.options.write.discloseTerms([id], { account: outsider.account }));
      await f.options.write.discloseTerms([id], { account: writer.account });
      assert.equal(await f.options.read.isDisclosed([id]), false); // holder has not agreed yet
      await f.options.write.discloseTerms([id], { account: buyer.account });
      assert.equal(await f.options.read.isDisclosed([id]), true);

      // Anyone can now read the terms, with a KMS proof.
      const opt = await f.options.read.getOption([id]);
      assert.equal(await fhevm.helpers.decryptPublicUint64({ euint64: opt.strike }), 120_000n * USD);
      assert.equal(await fhevm.helpers.decryptPublicUint64({ euint64: opt.size }), BTC / 4n);
      assert.equal(await fhevm.helpers.decryptPublicUint64({ euint64: opt.premium }), 750n * USD);
      assert.equal(await fhevm.helpers.decryptPublicBool({ ebool: opt.isCall }), true);
    });

    void it('lets the writer alone disclose a cancelled offer', async function () {
      await fund(writer, 'BTC', BTC);
      const id = await write({ isCall: true, size: BTC / 4n, strike: 120_000n * USD, premium: 750n * USD });
      await f.options.write.cancelOffer([id], { account: writer.account });
      await f.options.write.discloseTerms([id], { account: writer.account });
      assert.equal(await f.options.read.isDisclosed([id]), true);
    });
  });

  void describe('HCU budget', function () {
    void it('keeps every entry point under the BSC testnet HCU caps', async function () {
      const MAX_HCU_PER_TX = 20_000_000; // read from HCULimit 0x7bDf…441E on BSC testnet
      const MAX_HCU_DEPTH = 5_000_000;
      const rows: [string, number, number][] = [];
      const measure = async (label: string, hash: Hex) => {
        const { globalHCU, maxHCUDepth } = await fhevm.computeTransactionHCU(hash);
        rows.push([label, globalHCU, maxHCUDepth]);
        assert.ok(globalHCU <= MAX_HCU_PER_TX, `${label}: ${String(globalHCU)} HCU`);
        assert.ok(maxHCUDepth <= MAX_HCU_DEPTH, `${label}: depth ${String(maxHCUDepth)}`);
      };

      await fund(writer, 'BTC', BTC);
      await fund(buyer, 'USDC', 200_000n * USD);
      const enc = await fhevm.client.encryptValues({
        values: [
          { type: 'ebool', value: true },
          { type: 'euint64', value: BTC / 2n },
          { type: 'euint64', value: 100_000n * USD },
          { type: 'euint64', value: 1_000n * USD },
        ],
        contractAddress: f.options.address,
        userAddress: writer.account.address,
      });
      const expiry = (await now()) + 7n * DAY;
      const args = [
        expiry,
        buyer.account.address,
        enc.encryptedValues[0] as Hex,
        enc.encryptedValues[1] as Hex,
        enc.encryptedValues[2] as Hex,
        enc.encryptedValues[3] as Hex,
        enc.inputProof as Hex,
      ] as const;
      await measure('writeOption', await f.options.write.writeOption(args, { account: writer.account }));
      const id = await f.options.read.optionCount();
      await measure('buyOption', await f.options.write.buyOption([id], { account: buyer.account }));
      const opt = await f.options.read.getOption([id]);
      const pub = await fhevm.helpers.decryptPublicBoolWithSignatures({ ebool: opt.purchaseOk });
      await measure(
        'confirmPurchase',
        await f.options.write.confirmPurchase([id, pub.clearValue, pub.checkSignaturesArgs.decryptionProof]),
      );
      await measure('exercise', await f.options.write.exercise([id], { account: buyer.account }));

      const id2 = await write({ isCall: true, size: BTC / 4n, strike: 100_000n * USD, premium: 500n * USD });
      await measure('transferAndCall buy', await sendAndCall(buyer, 'USDC', 500n * USD, 1, id2));
      await confirm(id2);
      await measure(
        'cancelOffer',
        await (async () => {
          const id3 = await write({ isCall: false, size: BTC / 4n, strike: 50_000n * USD, premium: 100n * USD });
          return f.options.write.cancelOffer([id3], { account: writer.account });
        })(),
      );

      await shield(rfqTaker, 'USDC', 5_000n * USD);
      const id4 = await write({
        isCall: false,
        size: BTC / 4n,
        strike: 50_000n * USD,
        premium: 100n * USD,
        taker: zeroAddress,
      });
      await measure(
        'startAuction',
        await f.options.write.startAuction([id4, (await now()) + DAY], { account: writer.account }),
      );
      await f.options.write.shareTerms([id4, buyer.account.address], { account: writer.account });
      await f.options.write.shareTerms([id4, rfqTaker.account.address], { account: writer.account });
      await measure('sealed bid (transferAndCall)', await sendAndCall(buyer, 'USDC', 300n * USD, 2, id4));
      await measure('second sealed bid', await sendAndCall(rfqTaker, 'USDC', 200n * USD, 2, id4));
      await networkHelpers.time.increase(DAY);
      await measure('closeAuction', await f.options.write.closeAuction([id4]));
      const au = await f.options.read.getAuction([id4]);
      const w = await fhevm.helpers.decryptPublicAddressWithSignatures({ eaddress: au.winner });
      await measure(
        'settleAuction',
        await f.options.write.settleAuction([id4, w.clearValue, w.checkSignaturesArgs.decryptionProof]),
      );
      await measure('withdrawBid', await f.options.write.withdrawBid([id4], { account: rfqTaker.account }));

      console.log('\n    HCU per transaction (cap 20,000,000 / depth 5,000,000)');
      for (const [label, total, depth] of rows) {
        console.log(`    ${label.padEnd(26)} ${String(total).padStart(10)} ${String(depth).padStart(10)}`);
      }
    });
  });

  void describe('confidential wrapper', function () {
    void it('shields and unshields with a proven public decryption', async function () {
      await fund(buyer, 'USDC', 250n * USD);
      const before = await f.mUSDC.read.balanceOf([buyer.account.address]);

      const enc = await fhevm.helpers.encryptUint64({
        value: 100n * USD,
        contractAddress: f.cUSDC.address,
        userAddress: buyer.account.address,
      });
      const hash = await f.cUSDC.write.unwrap(
        [buyer.account.address, buyer.account.address, enc.externalEuint64, enc.inputProof],
        { account: buyer.account },
      );
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      const events = await f.cUSDC.getEvents.UnwrapRequested({}, { blockHash: receipt.blockHash });
      const { unwrapRequestId, amount } = events[0].args as { unwrapRequestId: Hex; amount: Hex };

      const { clearValue, checkSignaturesArgs } = await fhevm.helpers.decryptPublicUint64WithSignatures({
        euint64: amount,
      });
      await f.cUSDC.write.finalizeUnwrap([unwrapRequestId, clearValue, checkSignaturesArgs.decryptionProof]);

      assert.equal(await f.mUSDC.read.balanceOf([buyer.account.address]), before + 100n * USD);
      assert.equal(await balance('USDC', buyer.account.address), 150n * USD);
    });

    void it('lets a holder name an observer who can read their balance', async function () {
      await shield(buyer, 'USDC', 500n * USD);
      const auditor = rfqTaker.account.address;
      await f.cUSDC.write.setObserver([buyer.account.address, auditor], { account: buyer.account });
      await shield(buyer, 'USDC', 250n * USD); // a later transfer is visible to the observer too
      const handle = await f.cUSDC.read.confidentialBalanceOf([buyer.account.address]);
      const seen = await fhevm.helpers.decryptUint64({
        euint64: handle,
        contractAddress: f.cUSDC.address,
        userAddress: auditor,
      });
      assert.equal(seen, 750n * USD);
      await assert.rejects(
        fhevm.helpers.decryptUint64({
          euint64: handle,
          contractAddress: f.cUSDC.address,
          userAddress: outsider.account.address,
        }),
      );
    });
  });

  void describe('audit hardening', function () {
    void it('publishes whether an offer is funded, to anyone, without revealing the terms', async function () {
      await fund(writer, 'BTC', BTC);
      const funded = await write({ isCall: true, size: BTC / 2n, strike: 90_000n * USD, premium: 100n * USD });
      const unfunded = await write({ isCall: true, size: 5n * BTC, strike: 90_000n * USD, premium: 100n * USD });
      const pub = async (id: bigint) =>
        (
          await fhevm.helpers.decryptPublicBoolWithSignatures({
            ebool: (await f.options.read.getOption([id])).funded,
          })
        ).clearValue;
      assert.equal(await pub(funded), true);
      assert.equal(await pub(unfunded), false);
      // The terms themselves stay private to the parties.
      const opt = await f.options.read.getOption([funded]);
      await assert.rejects(decrypt64(opt.size, outsider.account.address));
    });

    void it('refuses a writer naming themself as taker', async function () {
      await fund(writer, 'BTC', BTC);
      await assert.rejects(
        write({ isCall: true, size: BTC / 10n, strike: 90_000n * USD, premium: 1n, taker: writer.account.address }),
        /InvalidAddress/,
      );
    });

    void it('keeps the auction reserve secret: no auction once anyone can read the premium', async function () {
      await fund(writer, 'BTC', BTC);
      const named = await write({ isCall: true, size: BTC / 10n, strike: 90_000n * USD, premium: 50n * USD });
      await assert.rejects(
        f.options.write.startAuction([named, (await now()) + DAY], { account: writer.account }),
        /TermsAlreadyShared/,
      );
      const rfq = await write({
        isCall: true,
        size: BTC / 10n,
        strike: 90_000n * USD,
        premium: 50n * USD,
        taker: zeroAddress,
      });
      await f.options.write.shareTerms([rfq, rfqTaker.account.address], { account: writer.account });
      assert.equal(await f.options.read.premiumViewers([rfq]), 1n);
      await assert.rejects(
        f.options.write.startAuction([rfq, (await now()) + DAY], { account: writer.account }),
        /TermsAlreadyShared/,
      );
    });

    void it('never lets an auction bidder buy at the reserve they cannot see', async function () {
      await fund(writer, 'BTC', BTC);
      await fund(buyer, 'USDC', 5_000n * USD);
      const id = await auction(1_000n * USD, [buyer]);
      assert.equal(await f.options.read.isInvitedBidder([id, buyer.account.address]), true);
      assert.equal(await f.options.read.isApprovedTaker([id, buyer.account.address]), false);
      await networkHelpers.time.increase(DAY);
      assert.equal(await award(id), zeroAddress); // no bids: back to Open
      await assert.rejects(f.options.write.buyOption([id], { account: buyer.account }), /NotApprovedTaker/);
      // The writer can still sell to them in the open, by sharing the full terms.
      await f.options.write.shareTerms([id, buyer.account.address], { account: writer.account });
      const opt = await f.options.read.getOption([id]);
      assert.equal(await decrypt64(opt.premium, buyer.account.address), 1_000n * USD);
    });

    void it('rejects a position transfer to the contract itself', async function () {
      await fund(writer, 'BTC', BTC);
      await fund(buyer, 'USDC', 1_000n * USD);
      const id = await write({ isCall: true, size: BTC / 10n, strike: 90_000n * USD, premium: 10n * USD });
      await buyAndConfirm(id);
      await assert.rejects(
        f.options.write.transferPosition([id, f.options.address], { account: buyer.account }),
        /InvalidAddress/,
      );
    });

    void it('only writes from handles the caller is allowed to use', async function () {
      await fund(writer, 'BTC', BTC);
      const id = await write({ isCall: true, size: BTC / 10n, strike: 90_000n * USD, premium: 10n * USD });
      const o = await f.options.read.getOption([id]);
      // The outsider has no ACL on someone else's ciphertexts, so cannot reuse them.
      await assert.rejects(
        f.options.write.writeOptionFromHandles(
          [(await now()) + DAY, zeroAddress, o.isCall, o.size, o.strike, o.premium],
          { account: outsider.account },
        ),
        /NotAllowed/,
      );
      // Even the writer, who can decrypt them, cannot: ACL to read is not a transient grant to the caller here.
      await assert.rejects(
        f.options.write.writeOptionFromHandles(
          [(await now()) + DAY, zeroAddress, zeroHash, zeroHash, zeroHash, zeroHash],
          {
            account: writer.account,
          },
        ),
        /NotAllowed/,
      );
    });
  });

  void describe('encrypted portfolio totals', function () {
    async function portfolio(who: Address) {
      const [lb, lq, cb, cq] = await f.options.read.portfolioOf([who]);
      const d = (h: Hex) => (h === zeroHash ? Promise.resolve(0n) : decrypt64(h, who));
      return { lockedBase: await d(lb), lockedQuote: await d(lq), claimBase: await d(cb), claimQuote: await d(cq) };
    }

    void it('tracks locked and claimable collateral through every transition, readable only by the owner', async function () {
      await fund(writer, 'BTC', 2n * BTC);
      await fund(writer, 'USDC', 100_000n * USD);
      await fund(buyer, 'USDC', 200_000n * USD);
      await fund(buyer, 'BTC', BTC);

      const call = await write({ isCall: true, size: BTC / 2n, strike: 100_000n * USD, premium: 10n * USD });
      const put = await write({ isCall: false, size: BTC / 4n, strike: 80_000n * USD, premium: 10n * USD });
      let w = await portfolio(writer.account.address);
      assert.deepEqual(w, { lockedBase: BTC / 2n, lockedQuote: 20_000n * USD, claimBase: 0n, claimQuote: 0n });

      await buyAndConfirm(call);
      await buyAndConfirm(put);
      let b = await portfolio(buyer.account.address);
      assert.deepEqual(b, { lockedBase: 0n, lockedQuote: 0n, claimBase: BTC / 2n, claimQuote: 20_000n * USD });

      // Totals are private to their owner.
      const [, , cb] = await f.options.read.portfolioOf([buyer.account.address]);
      await assert.rejects(decrypt64(cb, outsider.account.address));

      // Move the put to rfqTaker: the claim moves with it.
      await f.options.write.transferPosition([put, rfqTaker.account.address], { account: buyer.account });
      b = await portfolio(buyer.account.address);
      assert.equal(b.claimQuote, 0n);
      assert.equal((await portfolio(rfqTaker.account.address)).claimQuote, 20_000n * USD);

      // Exercise the call: collateral leaves escrow, both sides update.
      await f.options.write.exercise([call], { account: buyer.account });
      w = await portfolio(writer.account.address);
      assert.equal(w.lockedBase, 0n);
      assert.equal((await portfolio(buyer.account.address)).claimBase, 0n);

      // A failed second exercise changes nothing.
      await f.options.write.exercise([call], { account: buyer.account });
      assert.equal((await portfolio(writer.account.address)).lockedBase, 0n);

      // Expiry settles the unexercised put back to the writer and clears the holder's claim.
      await networkHelpers.time.increase(8n * DAY);
      await f.options.write.settle([put]);
      w = await portfolio(writer.account.address);
      assert.equal(w.lockedQuote, 0n);
      assert.equal((await portfolio(rfqTaker.account.address)).claimQuote, 0n);
    });

    void it('credits the auction winner and clears totals on cancel', async function () {
      await fund(writer, 'BTC', BTC);
      await shield(buyer, 'USDC', 5_000n * USD);
      const id = await auction(100n * USD, [buyer]);
      await sendAndCall(buyer, 'USDC', 300n * USD, 2, id);
      await networkHelpers.time.increase(DAY);
      await award(id);
      assert.equal((await portfolio(buyer.account.address)).claimBase, BTC);

      assert.equal((await portfolio(writer.account.address)).lockedBase, BTC);

      // An unfunded offer locks nothing (all the cBTC is in the auctioned option), and cancelling it keeps the
      // total at the one live option's collateral.
      const id2 = await write({
        isCall: true,
        size: BTC / 10n,
        strike: 90_000n * USD,
        premium: 1n,
        taker: zeroAddress,
      });
      assert.equal((await portfolio(writer.account.address)).lockedBase, BTC);
      await f.options.write.cancelOffer([id2], { account: writer.account });
      assert.equal((await portfolio(writer.account.address)).lockedBase, BTC);
    });
  });

  void describe('batch settlement', function () {
    void it('settles every expired option in a batch and skips the rest', async function () {
      await fund(writer, 'BTC', 2n * BTC);
      await fund(buyer, 'USDC', 1_000n * USD);
      const a = await write({ isCall: true, size: BTC / 4n, strike: 90_000n * USD, premium: 1n, expiresIn: DAY });
      const b = await write({ isCall: true, size: BTC / 4n, strike: 90_000n * USD, premium: 1n, expiresIn: DAY });
      await buyAndConfirm(b);
      const c = await write({ isCall: true, size: BTC / 4n, strike: 90_000n * USD, premium: 1n, expiresIn: 9n * DAY });
      const d = await write({ isCall: true, size: BTC / 4n, strike: 90_000n * USD, premium: 1n, expiresIn: DAY });
      await f.options.write.cancelOffer([d], { account: writer.account });
      await networkHelpers.time.increase(2n * DAY);

      const ids = [a, b, c, d, 999n];
      const { result } = await f.options.simulate.settleExpired([ids], { account: outsider.account.address });
      assert.equal(result, 2n);
      await f.options.write.settleExpired([ids], { account: outsider.account });
      assert.equal((await f.options.read.getOption([a])).status, Status.Settled);
      assert.equal((await f.options.read.getOption([b])).status, Status.Settled);
      assert.equal((await f.options.read.getOption([c])).status, Status.Open);
      assert.equal((await f.options.read.getOption([d])).status, Status.Cancelled);
      assert.equal(await balance('BTC', writer.account.address), 2n * BTC - BTC / 4n); // c still locked
    });

    void it('fits a full UI batch under the BSC HCU caps (same writer, same holder, all bought)', async function () {
      const N = Number(SETTLE_BATCH);
      await fund(writer, 'BTC', 2n * BTC);
      await fund(buyer, 'USDC', 1_000n * USD);
      const ids: bigint[] = [];
      for (let i = 0; i < N; i++) {
        const id = await write({ isCall: true, size: BTC / 100n, strike: 90_000n * USD, premium: 1n, expiresIn: DAY });
        await buyAndConfirm(id);
        ids.push(id);
      }
      await networkHelpers.time.increase(2n * DAY);
      const hash = await f.options.write.settleExpired([ids], { account: outsider.account });
      const { globalHCU, maxHCUDepth } = await fhevm.computeTransactionHCU(hash);
      const { gasUsed } = await publicClient.getTransactionReceipt({ hash });
      console.log(
        `      settleExpired x${String(N)}: ${String(globalHCU)} HCU, depth ${String(maxHCUDepth)}, gas ${String(gasUsed)}`,
      );
      assert.ok(gasUsed <= 16_777_216n, `gas ${String(gasUsed)}`); // EIP-7825 per-transaction gas cap
      assert.ok(globalHCU <= 20_000_000, `HCU ${String(globalHCU)}`);
      assert.ok(maxHCUDepth <= 5_000_000, `depth ${String(maxHCUDepth)}`);
      for (const id of ids) assert.equal((await f.options.read.getOption([id])).status, Status.Settled);
    });
  });

  void describe('demo market maker', function () {
    async function deployDemo() {
      return viem.deployContract('DemoMaker', [f.options.address, f.mBTC.address, f.cBTC.address]);
    }

    void it('offers a funded call to anyone, which they can buy and exercise alone', async function () {
      const demo = await deployDemo();
      await fund(buyer, 'USDC', 2_000n * USD);
      await demo.write.requestOption({ account: buyer.account });
      const id = await f.options.read.optionCount();
      const opt = await f.options.read.getOption([id]);
      assert.equal(getAddress(opt.writer), getAddress(demo.address));
      assert.equal(getAddress(opt.taker), getAddress(buyer.account.address));
      const funded = await fhevm.helpers.decryptPublicBoolWithSignatures({ ebool: opt.funded });
      assert.equal(funded.clearValue, true);
      assert.equal(await decrypt64(opt.premium, buyer.account.address), 5n * USD);
      assert.equal(await decrypt64(opt.payQuote, buyer.account.address), 1_000n * USD);

      assert.equal(await buyAndConfirm(id), true);
      await f.options.write.exercise([id], { account: buyer.account });
      assert.equal(await balance('BTC', buyer.account.address), BTC / 100n);
      assert.equal(await balance('USDC', buyer.account.address), 2_000n * USD - 5n * USD - 1_000n * USD);

      await assert.rejects(demo.write.requestOption({ account: buyer.account }), /Cooldown/);
      await demo.write.requestAuction({ account: buyer.account }); // separate cooldown: both can be tried at once
      await assert.rejects(demo.write.requestAuction({ account: buyer.account }), /Cooldown/);
      await networkHelpers.time.increase(11n * 60n);
      await demo.write.requestOption({ account: buyer.account });
    });

    void it('runs one shared sealed-bid auction that several wallets can join', async function () {
      const demo = await deployDemo();
      await shield(buyer, 'USDC', 100n * USD);
      await shield(rfqTaker, 'USDC', 100n * USD);
      await demo.write.requestAuction({ account: buyer.account });
      const id = await demo.read.currentAuction();
      await demo.write.requestAuction({ account: rfqTaker.account });
      assert.equal(await demo.read.currentAuction(), id); // joined, not a new one
      assert.equal((await f.options.read.getOption([id])).status, Status.Auction);

      await sendAndCall(buyer, 'USDC', 9n * USD, 2, id);
      await sendAndCall(rfqTaker, 'USDC', 4n * USD, 2, id);
      await networkHelpers.time.increase(6n * 60n);
      assert.equal(await award(id), getAddress(buyer.account.address));
      assert.equal(await balance('USDC', buyer.account.address), 96n * USD); // pays the second price, 4
      await f.options.write.withdrawBid([id], { account: rfqTaker.account });
      assert.equal(await balance('USDC', rfqTaker.account.address), 100n * USD);

      // Bidding is over, so the next request starts a fresh auction.
      await networkHelpers.time.increase(11n * 60n);
      await demo.write.requestAuction({ account: rfqTaker.account });
      assert.notEqual(await demo.read.currentAuction(), id);
    });

    void it('stays within the HCU caps', async function () {
      const demo = await deployDemo();
      const h1 = await demo.write.requestOption({ account: buyer.account });
      const h2 = await demo.write.requestAuction({ account: rfqTaker.account });
      for (const [label, h] of [
        ['requestOption', h1],
        ['requestAuction', h2],
      ] as const) {
        const { globalHCU, maxHCUDepth } = await fhevm.computeTransactionHCU(h);
        console.log(`    ${label.padEnd(26)} ${String(globalHCU).padStart(10)} ${String(maxHCUDepth).padStart(10)}`);
        assert.ok(globalHCU <= 20_000_000 && maxHCUDepth <= 5_000_000);
      }
    });
  });
});
