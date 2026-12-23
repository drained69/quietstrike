import { useQuery } from '@tanstack/react-query';
import { useZamaSDK } from '@zama-fhe/react-sdk';

/** Put the SDK's encryption worker in the browser cache. If this fails, the SDK still loads it by itself. */
async function loadWorker() {
  // Added by vite.config.ts, in production builds only.
  const url = document.querySelector<HTMLMetaElement>('meta[name="encrypt-worker"]')?.content;
  if (!url) return;
  try {
    await (await fetch(url)).arrayBuffer();
  } catch {
    /* loaded on first use instead */
  }
}

/**
 * Encrypting needs Zama's public key (4.6 MB) and a worker (2.8 MB compressed), which the SDK otherwise fetches on the
 * first encryption, after the click. Asking for both as soon as the desk opens means they are usually there by the
 * time someone buys, bids or writes. The SDK and the browser keep them; this only tracks whether they have arrived.
 */
export function useEncryptionKey() {
  const sdk = useZamaSDK();
  const tools = useQuery({
    queryKey: ['fhe-encryption-key'],
    queryFn: async () => {
      await Promise.all([sdk.relayer.fetchFheEncryptionKeyBytes(), loadWorker()]);
      return true;
    },
    staleTime: 'static', // the refresh after each transaction must not fetch them again
    gcTime: Infinity,
  });
  return tools.data === true;
}
