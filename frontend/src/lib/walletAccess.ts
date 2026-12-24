import { type Address, BaseError, numberToHex } from 'viem';
import type { Connector } from 'wagmi';
import { APP_CHAIN } from './config';

type Provider = { request(args: { method: string; params?: unknown }): Promise<unknown> };

const providerOf = (connector: Connector) => connector.getProvider() as Promise<Provider>;

/** EIP-1193 code 4100: the wallet does not (or no longer) let this site use the account. Nothing was sent. */
export function isUnauthorized(e: unknown): boolean {
  const is = (x: unknown) => (x as { code?: unknown } | undefined)?.code === 4100;
  return is(e) || (e instanceof BaseError && !!e.walk(is));
}

/**
 * The app remembers its connection, but the wallet may have dropped it meanwhile: locked, reset, or access removed.
 * Check with the wallet itself before asking it for anything, and ask to reconnect if needed. `again` asks even when
 * the wallet claims the account is connected, for when it has just refused it.
 */
export async function ensureAccess(connector: Connector | undefined, address: Address | undefined, again = false) {
  if (!connector || !address) return;
  const wallet = await providerOf(connector);
  const allowed = async (method: string) =>
    ((await wallet.request({ method })) as string[]).some((a) => a.toLowerCase() === address.toLowerCase());
  if (!again && (await allowed('eth_accounts'))) return;
  if (again) await wallet.request({ method: 'wallet_requestPermissions', params: [{ eth_accounts: {} }] });
  if (!(await allowed('eth_requestAccounts'))) {
    throw new Error(
      `Your wallet is not sharing ${address.slice(0, 6)}…${address.slice(-4)} with this site. Pick that account in your wallet, or disconnect here and connect the one you want.`,
    );
  }
}

/** Give the wallet a BSC testnet connection that works. Wallets often hold an old address that no longer answers. */
export async function repairNetwork(connector: Connector) {
  const wallet = await providerOf(connector);
  await wallet.request({
    method: 'wallet_addEthereumChain',
    params: [
      {
        chainId: numberToHex(APP_CHAIN.id),
        chainName: APP_CHAIN.name,
        nativeCurrency: APP_CHAIN.nativeCurrency,
        rpcUrls: [...APP_CHAIN.rpcUrls.default.http],
        blockExplorerUrls: APP_CHAIN.blockExplorers && [APP_CHAIN.blockExplorers.default.url],
      },
    ],
  });
}
