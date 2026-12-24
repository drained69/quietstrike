import { QueryClient } from '@tanstack/react-query';
import { createConfig as createZamaConfig } from '@zama-fhe/react-sdk/wagmi';
import { cleartext } from '@zama-fhe/sdk';
import { bscTestnet as fheBscTestnet, hardhat as fheHardhat } from '@zama-fhe/sdk/chains';
import { web } from '@zama-fhe/sdk/web';
import { http, createConfig } from 'wagmi';
import { bscTestnet as bscTestnetDefaults, hardhat } from 'wagmi/chains';
import { injected } from 'wagmi/connectors';
import { deployment } from './deployment';

/** Local development: `npm run export:localhost` points the app at a Hardhat FHEVM node (chain 31337). */
export const IS_LOCAL = deployment.chainId === hardhat.id;
/** Wallets that don't know this chain are given its address from here. The stock one uses port 8545, often blocked. */
const bscTestnet = {
  ...bscTestnetDefaults,
  rpcUrls: { default: { http: ['https://bsc-testnet-rpc.publicnode.com'] } },
} as const;
export const APP_CHAIN = IS_LOCAL ? hardhat : bscTestnet;

const rpcUrl = IS_LOCAL
  ? 'http://127.0.0.1:8545'
  : import.meta.env.VITE_BSC_TESTNET_RPC_URL || 'https://bsc-testnet-rpc.publicnode.com';

export const wagmiConfig = createConfig({
  chains: [APP_CHAIN],
  connectors: [injected()],
  transports: { [hardhat.id]: http(rpcUrl), [bscTestnet.id]: http(rpcUrl) },
});

// @fhevm/hardhat-plugin-v3 0.14 deploys the cleartext KMS / input verifiers with EIP-712 domains that differ
// from the SDK's `hardhat` preset (read from each verifier's eip712Domain()). Without this, decryption permits and
// input proofs are signed over the wrong domain and the local node rejects them.
const LOCAL_FHEVM_DOMAINS = {
  gatewayChainId: 100733346448153,
  verifyingContractAddressDecryption: '0xEaaA2FC6BC259dF015Aa7Dc8e59e0B67df622721',
  verifyingContractAddressInputVerification: '0x6189F6c0c3E40B4a3c72ec86262295D78d845297',
} as const;

// BSC testnet: Zama's public relayer (no API key), called straight from the browser.
// Local: the SDK's cleartext transport against the Hardhat node's FHEVM mock.
export const zamaConfig = IS_LOCAL
  ? createZamaConfig({
      wagmiConfig,
      chains: [{ ...fheHardhat, ...LOCAL_FHEVM_DOMAINS, network: rpcUrl }],
      relayers: { [fheHardhat.id]: cleartext({ batchRpcCalls: true }) },
    })
  : createZamaConfig({
      wagmiConfig,
      chains: [{ ...fheBscTestnet, network: rpcUrl }],
      relayers: { [fheBscTestnet.id]: web() },
    });

export const queryClient = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: false, retry: 1 } },
});
