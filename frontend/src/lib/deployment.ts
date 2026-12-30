import { type Abi, type Address, parseAbi } from 'viem';
import raw from '../deployment.json';

export const deployment = raw as {
  chainId: number;
  deployed: boolean;
  /** On BSC testnet the quote token is Zama's registry-listed cUSDCMock. */
  officialQuote?: boolean;
  /** How each underlying ERC-20 hands out test tokens. */
  faucet?: { mBTC: 'faucet' | 'mint'; mUSDC: 'faucet' | 'mint' };
  registry?: Address;
  addresses: {
    options: Address;
    mBTC: Address;
    mUSDC: Address;
    cBTC: Address;
    cUSDC: Address;
    /** Keyless on-chain counterparty that writes demo options and runs demo auctions. */
    demo?: Address;
    /** Private resale of held options. */
    resale?: Address;
  };
  abis: { options: Abi; faucet: Abi; demo?: Abi; resale?: Abi };
};

export const ADDR = deployment.addresses;
export const OPTIONS_ABI = deployment.abis.options;
export const FAUCET_ABI = deployment.abis.faucet;
export const DEMO_ABI = deployment.abis.demo ?? [];
export const HAS_DEMO = !!ADDR.demo && !/^0x0+$/.test(ADDR.demo) && DEMO_ABI.length > 0;
export const RESALE_ABI = deployment.abis.resale ?? [];
/** The resale contract, or undefined while it is not deployed, which hides every resale control. */
export const RESALE: Address | undefined =
  ADDR.resale && !/^0x0+$/.test(ADDR.resale) && RESALE_ABI.length > 0 ? ADDR.resale : undefined;
export const IS_DEPLOYED = deployment.deployed;
export const OFFICIAL_QUOTE = !!deployment.officialQuote;
export const FAUCET_KIND = deployment.faucet ?? {
  mBTC: 'faucet',
  mUSDC: 'faucet',
};
/** Every contract whose encrypted values this app decrypts: one permit signature covers them all. */
export const DECRYPT_CONTRACTS: Address[] = [ADDR.options, ADDR.cBTC, ADDR.cUSDC, ...(RESALE ? [RESALE] : [])];

/** Actions for confidentialTransferAndCall into ConfidentialOptions: data = abi.encode(uint8 action, uint256 id). */
export const ACTION_BUY = 1;
export const ACTION_BID = 2;

export const MINT_ABI = parseAbi(['function mint(address to, uint256 amount)']);
/** The raw balance ciphertext: zero until the account first receives the token, readable without a permit. */
export const HANDLE_ABI = parseAbi(['function confidentialBalanceOf(address account) view returns (bytes32)']);
/** ERC7984ObserverAccess, on our cBTC wrapper. */
export const OBSERVER_ABI = parseAbi([
  'function observer(address account) view returns (address)',
  'function setObserver(address account, address newObserver)',
]);
