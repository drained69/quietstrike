import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useRef, useState } from 'react';
import type { Abi, Address, Hash } from 'viem';
import { useAccount, usePublicClient, useWriteContract } from 'wagmi';
import { errorMessage, revertError } from './format';

export type TxState = {
  status: 'idle' | 'pending' | 'done' | 'error';
  label?: string;
  hash?: Hash;
  error?: string;
};

/** Send a contract call, wait for the receipt, then refresh every query. */
export function useTx() {
  const { writeContractAsync } = useWriteContract();
  const client = usePublicClient();
  const { address } = useAccount();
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
        const hash = await writeContractAsync(call as never);
        setState({ status: 'pending', label, hash });
        const receipt = await client!.waitForTransactionReceipt({ hash });
        if (receipt.status !== 'success') throw new Error('Transaction reverted');
        inFlight.current = false; // before the refetch below, which can take seconds
        setState({ status: 'done', label, hash });
        await queryClient.invalidateQueries();
        return receipt;
      } catch (e) {
        inFlight.current = false;
        setState({ status: 'error', label, error: errorMessage(e) });
        throw e;
      }
    },
    [writeContractAsync, client, address, queryClient],
  );

  /**
   * Run any async step (encryption, decryption, an SDK transaction) with the same status display.
   * Pass `refresh` for steps that change chain state, so balances and the book refetch afterwards.
   */
  const run = useCallback(
    async <T>(label: string, fn: () => Promise<T>, opts?: { refresh?: boolean }) => {
      if (inFlight.current) throw new Error('A transaction is already in progress.');
      inFlight.current = true;
      setState({ status: 'pending', label });
      try {
        const out = await fn();
        const hash = (out as { txHash?: Hash } | undefined)?.txHash;
        inFlight.current = false; // before the refetch below, which can take seconds
        setState({ status: 'done', label, hash });
        if (opts?.refresh) await queryClient.invalidateQueries();
        return out;
      } catch (e) {
        inFlight.current = false;
        setState({ status: 'error', label, error: errorMessage(e) });
        throw e;
      }
    },
    [queryClient],
  );

  return { state, setState, send, run };
}
