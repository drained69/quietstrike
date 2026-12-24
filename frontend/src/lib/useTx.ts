import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useRef, useState } from 'react';
import type { Abi, Address, Hash } from 'viem';
import { useAccount, usePublicClient, useWriteContract } from 'wagmi';
import { errorMessage, revertError } from './format';
import { ensureAccess, isUnauthorized } from './walletAccess';

export type TxState = {
  status: 'idle' | 'pending' | 'done' | 'error';
  label?: string;
  /** What the person should do or expect while it is pending. */
  hint?: string;
  /** This step encrypts first, so it may have to wait for the encryption key to download. */
  encrypts?: boolean;
  hash?: Hash;
  error?: string;
};

const IN_WALLET = 'Confirm in your wallet';
const ENCRYPTING = 'Encrypting on your device, then your wallet will ask you to confirm';
const MAYBE_WALLET = 'Confirm in your wallet when it asks';
const RECONNECT = 'Your wallet needs to reconnect to this site. Approve it there';
const MINING = 'Waiting for the network, usually a few seconds';

/** Send a contract call, wait for the receipt, then refresh every query. */
export function useTx() {
  const { writeContractAsync } = useWriteContract();
  const client = usePublicClient();
  const { address, connector } = useAccount();
  const queryClient = useQueryClient();
  const [state, setState] = useState<TxState>({ status: 'idle' });
  // Set synchronously, so a second click cannot slip in before React disables the button.
  const inFlight = useRef(false);

  const send = useCallback(
    async (
      label: string,
      call: {
        address: Address;
        abi: Abi;
        functionName: string;
        args?: readonly unknown[];
      },
    ) => {
      if (inFlight.current) throw new Error('A transaction is already in progress.');
      inFlight.current = true;
      setState({ status: 'pending', label });
      try {
        // Dry-run first: a call that would revert says why, before the wallet opens and before any gas is spent.
        // A dry run that fails for another reason (a flaky RPC) never blocks the real transaction.
        try {
          await client!.simulateContract({ ...call, account: address } as never);
        } catch (e) {
          if (revertError(e)) throw e;
        }
        setState({ status: 'pending', label, hint: IN_WALLET });
        await ensureAccess(connector, address);
        let hash: Hash;
        try {
          hash = await writeContractAsync(call as never);
        } catch (e) {
          if (!isUnauthorized(e)) throw e;
          setState({ status: 'pending', label, hint: RECONNECT });
          await ensureAccess(connector, address, true);
          setState({ status: 'pending', label, hint: IN_WALLET });
          hash = await writeContractAsync(call as never);
        }
        setState({ status: 'pending', label, hash, hint: MINING });
        const receipt = await client!.waitForTransactionReceipt({ hash });
        if (receipt.status !== 'success') throw new Error('Transaction reverted');
        inFlight.current = false;
        setState({ status: 'done', label, hash });
        void queryClient.invalidateQueries(); // not awaited: decrypting fresh balances takes seconds
        return receipt;
      } catch (e) {
        inFlight.current = false;
        setState({ status: 'error', label, error: errorMessage(e) });
        throw e;
      }
    },
    [writeContractAsync, client, address, connector, queryClient],
  );

  /**
   * Run any async step (encryption, decryption, an SDK transaction) with the same status display.
   * Pass `refresh` for steps that change chain state: they open the wallet, and balances and the book refetch after.
   * Pass `wallet` for steps that only need a signature.
   */
  const run = useCallback(
    async <T>(
      label: string,
      fn: (say: (hint: string) => void) => Promise<T>,
      opts?: { refresh?: boolean; hint?: string; encrypts?: boolean; wallet?: boolean },
    ) => {
      if (inFlight.current) throw new Error('A transaction is already in progress.');
      inFlight.current = true;
      setState({
        status: 'pending',
        label,
        hint: opts?.hint ?? (opts?.encrypts ? ENCRYPTING : opts?.refresh ? MAYBE_WALLET : undefined),
        encrypts: opts?.encrypts,
      });
      try {
        if (opts?.refresh || opts?.wallet) await ensureAccess(connector, address);
        const out = await fn((hint) => setState((s) => ({ ...s, hint })));
        const hash = (out as { txHash?: Hash } | undefined)?.txHash;
        inFlight.current = false;
        setState({ status: 'done', label, hash });
        if (opts?.refresh) void queryClient.invalidateQueries();
        return out;
      } catch (e) {
        inFlight.current = false;
        setState({ status: 'error', label, error: errorMessage(e) });
        throw e;
      }
    },
    [address, connector, queryClient],
  );

  return { state, setState, send, run };
}
