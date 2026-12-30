import { buildModule } from '@nomicfoundation/hardhat-ignition/modules';

/**
 * Deploys the demo market: two faucet ERC-20s, their ERC-7984 confidential wrappers (cBTC, cUSDC),
 * and the ConfidentialOptions contract on the cBTC/cUSDC pair.
 *
 * ConfidentialOptions works with any ERC-7984 pair, so on mainnet it can point at production wrappers
 * such as Zama's cUSDT instead of these mocks.
 */
export default buildModule('ConfidentialOptions', (m) => {
  const mBTC = m.contract('FaucetToken', ['Mock Bitcoin', 'mBTC', 8, 10n * 100_000_000n], { id: 'mBTC' });
  const mUSDC = m.contract('FaucetToken', ['Mock USD Coin', 'mUSDC', 6, 1_000_000n * 1_000_000n], { id: 'mUSDC' });

  const cBTC = m.contract('ConfidentialWrapper', [mBTC, 'Confidential Bitcoin', 'cBTC'], { id: 'cBTC' });
  const cUSDC = m.contract('ConfidentialWrapper', [mUSDC, 'Confidential USD Coin', 'cUSDC'], { id: 'cUSDC' });

  const options = m.contract('ConfidentialOptions', [cBTC, cUSDC]);
  const demo = m.contract('DemoMaker', [options, mBTC, cBTC]);

  const resale = m.contract('OptionResale', [options]);

  return { mBTC, mUSDC, cBTC, cUSDC, options, demo, resale };
});
