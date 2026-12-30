import { buildModule } from '@nomicfoundation/hardhat-ignition/modules';

import QuietstrikeBscV2 from './QuietstrikeBscV2.js';

/**
 * Adds private resale to the live BSC testnet market. It reuses the ConfidentialOptions already deployed under the
 * deployment id `bsc-v2`, so nothing that is live changes and only OptionResale is deployed.
 *
 * Deploy with: npm run deploy:bsc:resale
 */
export default buildModule('OptionResaleBsc', (m) => {
  const { options } = m.useModule(QuietstrikeBscV2);
  const resale = m.contract('OptionResale', [options]);
  return { resale };
});
