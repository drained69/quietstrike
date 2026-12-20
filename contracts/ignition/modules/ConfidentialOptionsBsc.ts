import { buildModule } from '@nomicfoundation/hardhat-ignition/modules';

/** Zama's official confidential USDC on BSC testnet, listed in the ConfidentialTokenWrappersRegistry
 *  (0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43). Its underlying USDCMock has an open `mint`. */
export const OFFICIAL_CUSDC_MOCK = '0xbD875FBC6048461f703691793049Da082CeF9e78';
export const OFFICIAL_USDC_MOCK = '0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC';

/**
 * BSC testnet deployment. The QUOTE side settles in Zama's own registry-listed cUSDCMock, so premiums and
 * strikes are paid in the same confidential USDC every other Zama app on this chain uses. The BASE side is a
 * faucet mBTC wrapped into cBTC (with observer access), since the registry has no confidential BTC yet.
 */
export default buildModule('ConfidentialOptions', (m) => {
  const mBTC = m.contract('FaucetToken', ['Mock Bitcoin', 'mBTC', 8, 10n * 100_000_000n], { id: 'mBTC' });
  const cBTC = m.contract('ConfidentialWrapper', [mBTC, 'Confidential Bitcoin', 'cBTC'], { id: 'cBTC' });

  const mUSDC = m.contractAt('FaucetToken', OFFICIAL_USDC_MOCK, { id: 'mUSDC' });
  const cUSDC = m.contractAt('ConfidentialWrapper', OFFICIAL_CUSDC_MOCK, { id: 'cUSDC' });

  const options = m.contract('ConfidentialOptions', [cBTC, cUSDC]);

  return { mBTC, mUSDC, cBTC, cUSDC, options };
});
