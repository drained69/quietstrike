import { useQuery } from '@tanstack/react-query';
import { useZamaSDK } from '@zama-fhe/react-sdk';

/**
 * Zama's public encryption key is a 4.6 MB download the SDK otherwise starts on the first encryption, after the click.
 * Asking for it as soon as the desk opens means it is usually there by the time someone buys, bids or writes.
 * The SDK keeps the bytes; this only tracks whether they have arrived.
 */
export function useEncryptionKey() {
  const sdk = useZamaSDK();
  const key = useQuery({
    queryKey: ['fhe-encryption-key'],
    queryFn: () => sdk.relayer.fetchFheEncryptionKeyBytes().then(() => true),
    staleTime: 'static', // the refresh after each transaction must not fetch it again
    gcTime: Infinity,
  });
  return key.data === true;
}
