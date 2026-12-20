import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import type { Abi, Address, Hash } from 'viem';
import { usePublicClient, useWriteContract } from 'wagmi';
import { errorMessage } from './format';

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
  const queryClient = useQueryClient();
  const [state, setState] = useState<TxState>({ status: 'idle' });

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
      setState({ status: 'pending', label });
      try {
        const hash = await writeContractAsync(call as never);
        setState({ status: 'pending', label, hash });
        const receipt = await client!.waitForTransactionReceipt({ hash });
        if (receipt.status !== 'success') throw new Error('Transaction reverted');
        setState({ status: 'done', label, hash });
        await queryClient.invalidateQueries();
        return receipt;
      } catch (e) {
        setState({ status: 'error', label, error: errorMessage(e) });
        throw e;
      }
    },
    [writeContractAsync, client, queryClient],
  );

  /**
   * Run any async step (encryption, decryption, an SDK transaction) with the same status display.
   * Pass `refresh` for steps that change chain state, so balances and the book refetch afterwards.
   */
  const run = useCallback(
    async <T>(label: string, fn: () => Promise<T>, opts?: { refresh?: boolean }) => {
      setState({ status: 'pending', label });
      try {
        const out = await fn();
        const hash = (out as { txHash?: Hash } | undefined)?.txHash;
        setState({ status: 'done', label, hash });
        if (opts?.refresh) await queryClient.invalidateQueries();
        return out;
      } catch (e) {
        setState({ status: 'error', label, error: errorMessage(e) });
        throw e;
      }
    },
    [queryClient],
  );

  return { state, setState, send, run };
}
