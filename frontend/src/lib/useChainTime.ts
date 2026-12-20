import { useBlock } from 'wagmi';

/** Seconds since epoch according to the latest block, so expiry checks match what the contract will see. */
export function useChainNow(): number {
  const { data } = useBlock({ query: { refetchInterval: 12_000 } });
  return data ? Number(data.timestamp) : Math.floor(Date.now() / 1000);
}
