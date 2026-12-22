import { buildModule } from '@nomicfoundation/hardhat-ignition/modules';

import { OFFICIAL_CUSDC_MOCK, OFFICIAL_USDC_MOCK } from './ConfidentialOptionsBsc.js';

/** mBTC and cBTC from the first BSC testnet deployment (ignition/deployments/chain-97). Reusing them keeps every
 *  user's shielded balance and operator approval for cBTC. */
export const V1_MBTC = '0x6cD2C356fb51ACAc258652E379794F654631e74C';
export const V1_CBTC = '0xe750e811ccE4de68DEe2aC483EE7cAc8ED76875b';

/**
 * BSC testnet upgrade: the audited ConfidentialOptions (public funded bit, portfolio totals, batch settlement,
 * handle-based writes, reserve-secrecy fixes) plus the keyless DemoMaker counterparty, on the same token pair.
 *
 * Deploy with: npm run deploy:bsc   (deployment id `bsc-v2`)
 */
export default buildModule('QuietstrikeBscV2', (m) => {
  const mBTC = m.contractAt('FaucetToken', V1_MBTC, { id: 'mBTC' });
  const cBTC = m.contractAt('ConfidentialWrapper', V1_CBTC, { id: 'cBTC' });
  const mUSDC = m.contractAt('FaucetToken', OFFICIAL_USDC_MOCK, { id: 'mUSDC' });
  const cUSDC = m.contractAt('ConfidentialWrapper', OFFICIAL_CUSDC_MOCK, { id: 'cUSDC' });

  const options = m.contract('ConfidentialOptions', [cBTC, cUSDC]);
  const demo = m.contract('DemoMaker', [options, mBTC, cBTC]);

  return { mBTC, mUSDC, cBTC, cUSDC, options, demo };
});
