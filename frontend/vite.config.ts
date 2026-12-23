import react from '@vitejs/plugin-react';
import { type Plugin, defineConfig } from 'vite';

// Cross-origin isolation lets the Zama SDK run its FHE WASM multithreaded.
// `credentialless` keeps wallet and relayer requests working without CORP headers.
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'credentialless',
};

// The SDK loads its encryption worker (about 5 MB) on the first encryption. Its file name is only known after bundling,
// so put it in the page for `useEncryptionKey` to fetch ahead of time.
const announceEncryptWorker: Plugin = {
  name: 'announce-encrypt-worker',
  apply: 'build',
  transformIndexHtml: {
    order: 'post',
    handler(_html, { bundle }) {
      const file = Object.keys(bundle ?? {}).find((f) => /encrypt\.worker-.*\.js$/.test(f));
      if (!file) throw new Error('The Zama encryption worker is missing from the build.');
      return [{ tag: 'meta', attrs: { name: 'encrypt-worker', content: `/${file}` }, injectTo: 'head' }];
    },
  },
};

export default defineConfig({
  plugins: [react(), announceEncryptWorker],
  server: { headers: isolation },
  preview: { headers: isolation },
  optimizeDeps: { exclude: ['@zama-fhe/sdk'] },
  worker: { format: 'es' },
  build: { target: 'es2022' },
});
