import { buildModule } from '@nomicfoundation/hardhat-ignition/modules';

/** The live ConfidentialOptions (ignition/deployments/bsc-v2). */
export const V2_OPTIONS = '0xb07186381BE80Efda7B25022f428079c9913Ce9a';

/**
 * Adds private resale to the live BSC testnet market. It points at the ConfidentialOptions that is already deployed and
 * keeps its own deployment record, so nothing live changes and any wallet can deploy it (OptionResale has no owner).
 *
 * Deploy with: npm run deploy:bsc:resale   (deployment id `bsc-v2-resale`)
 */
export default buildModule('OptionResaleBsc', (m) => {
  const options = m.contractAt('ConfidentialOptions', V2_OPTIONS);
  const resale = m.contract('OptionResale', [options]);
  return { resale };
});
