import { useQuery } from '@tanstack/react-query';
import { createPublicClient, http, parseAbi } from 'viem';
import { bscTestnet } from 'viem/chains';

/**
 * Chainlink's BTC / USD feed on BSC testnet, for display only: no contract here reads it, and settlement stays
 * oracle-free. It comes from the same public RPC node as everything else, so no price service learns who is looking.
 */
const FEED = '0x5741306c21795FdCBb9b265Ea0255F499DFe515C';
const FEED_ABI = parseAbi([
  'function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)',
]);
/** Testnet feeds can stall. Past this age a price would mislead, so show none. */
const MAX_AGE = 6 * 3_600;

const client = createPublicClient({
  chain: bscTestnet,
  transport: http(import.meta.env.VITE_BSC_TESTNET_RPC_URL || 'https://bsc-testnet-rpc.publicnode.com'),
});

export type BtcPrice = { price: bigint; updatedAt: number };

/** The BTC price in 6-decimal USD, or undefined while it is loading, unreachable or too old. */
export function useBtcPrice(): BtcPrice | undefined {
  const { data } = useQuery({
    queryKey: ['btc-price'],
    queryFn: async (): Promise<BtcPrice> => {
      const [, answer, , updatedAt] = await client.readContract({
        address: FEED,
        abi: FEED_ABI,
        functionName: 'latestRoundData',
      });
      return { price: answer / 100n, updatedAt: Number(updatedAt) }; // the feed has 8 decimals
    },
    refetchInterval: 60_000,
    staleTime: 30_000,
  });
  return data && data.price > 0n && Date.now() / 1000 - data.updatedAt < MAX_AGE ? data : undefined;
}
