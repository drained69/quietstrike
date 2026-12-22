import { useConfidentialIsOperator, useConfidentialSetOperator } from '@zama-fhe/react-sdk';
import { useAccount } from 'wagmi';
import { ADDR } from './deployment';
import { readUntil } from './poll';
import type { useTx } from './useTx';

const DAYS_30 = 30 * 86_400;

/**
 * Whether the options contract may move this wallet's cBTC and cUSDC, and one call that approves whichever is missing.
 * Writing and exercising need both: every option moves both tokens, one of them as an encrypted zero.
 */
export function useDeskApproval(tx: ReturnType<typeof useTx>) {
  const { address } = useAccount();
  const btc = useConfidentialIsOperator({ address: ADDR.cBTC, spender: ADDR.options, holder: address });
  const usdc = useConfidentialIsOperator({ address: ADDR.cUSDC, spender: ADDR.options, holder: address });
  const setBtc = useConfidentialSetOperator(ADDR.cBTC);
  const setUsdc = useConfidentialSetOperator(ADDR.cUSDC);

  const approve = async () => {
    const terms = () => ({ operator: ADDR.options, until: Math.floor(Date.now() / 1000) + DAYS_30 });
    const [b, u] = await Promise.all([btc.refetch(), usdc.refetch()]); // live: an approval can lapse or be revoked
    if (b.data && u.data) return;
    if (!b.data) await tx.run('Approve the desk on cBTC', () => setBtc.mutateAsync(terms()), { refresh: true });
    if (!u.data) await tx.run('Approve the desk on cUSDC', () => setUsdc.mutateAsync(terms()), { refresh: true });
    // Whatever comes next moves both tokens, so wait until the RPC node has seen the approvals.
    await readUntil(
      async () => (await btc.refetch()).data === true && (await usdc.refetch()).data === true,
      (ok) => ok,
    );
  };

  return {
    approved: btc.data === true && usdc.data === true,
    /** Known to be missing, as opposed to still loading. */
    missing: btc.data === false || usdc.data === false,
    isLoading: btc.isLoading || usdc.isLoading,
    approve,
  };
}
