// Copies deployed addresses and ABIs into the frontend.
// Usage: node scripts/export-frontend.mjs [chainId] [deploymentId]   (default 97 = BSC testnet, id chain-<chainId>)
//        node scripts/export-frontend.mjs --placeholder  (ABIs only, zero addresses)
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const arg = process.argv[2] ?? '97';
const placeholder = arg === '--placeholder';
const chainId = placeholder ? '97' : arg;
const zero = '0x0000000000000000000000000000000000000000';

const deploymentId = process.argv[3] ?? `chain-${chainId}`;
const file = join(root, `ignition/deployments/${deploymentId}/deployed_addresses.json`);
if (!placeholder && !existsSync(file)) throw new Error(`No deployment found at ${file}`);
const deployed = placeholder ? {} : JSON.parse(readFileSync(file, 'utf8'));
// OptionResale is an add-on with its own deployment record, `<deploymentId>-resale`.
const addOn = join(root, `ignition/deployments/${deploymentId}-resale/deployed_addresses.json`);
if (!placeholder && existsSync(addOn)) {
  const resale = Object.entries(JSON.parse(readFileSync(addOn, 'utf8'))).filter(([k]) => k.endsWith('#OptionResale'));
  Object.assign(deployed, Object.fromEntries(resale));
}
const OFFICIAL = {
  mUSDC: '0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC',
  cUSDC: '0xbD875FBC6048461f703691793049Da082CeF9e78',
};
const official = chainId === '97';
// Keys look like `<ModuleId>#<futureId>`; match on the future id so any module name works.
const addr = (id) =>
  Object.entries(deployed).find(([k]) => k.endsWith(`#${id}`))?.[1] ?? ((official && OFFICIAL[id]) || zero);
const abi = (name) => JSON.parse(readFileSync(join(root, `artifacts/contracts/${name}`), 'utf8')).abi;

const out = {
  chainId: Number(chainId),
  deployed: !placeholder,
  // On BSC testnet the quote token is Zama's registry-listed cUSDCMock; its USDCMock mints with mint(to, amount).
  officialQuote: official,
  faucet: { mBTC: 'faucet', mUSDC: official ? 'mint' : 'faucet' },
  registry: official ? '0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43' : zero,
  addresses: {
    options: addr('ConfidentialOptions'),
    mBTC: addr('mBTC'),
    mUSDC: addr('mUSDC'),
    cBTC: addr('cBTC'),
    cUSDC: addr('cUSDC'),
    demo: addr('DemoMaker'),
    resale: addr('OptionResale'), // zero until deployed: the app hides resale
  },
  abis: {
    options: abi('ConfidentialOptions.sol/ConfidentialOptions.json'),
    faucet: abi('mocks/FaucetToken.sol/FaucetToken.json'),
    demo: abi('DemoMaker.sol/DemoMaker.json'),
    resale: abi('OptionResale.sol/OptionResale.json'),
  },
};

const target = join(root, '../frontend/src/deployment.json');
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, JSON.stringify(out, null, 2) + '\n');
console.log(`Wrote ${target}`, out.addresses);
