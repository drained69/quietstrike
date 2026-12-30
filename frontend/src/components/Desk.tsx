import { useQueryClient } from '@tanstack/react-query';
import { useGrantPermit, useHasPermit, useRevokePermits } from '@zama-fhe/react-sdk';
import {
  type ReactNode,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from 'react';
import { useAccount } from 'wagmi';
import { APP_CHAIN } from '../lib/config';
import { DECRYPT_CONTRACTS, IS_DEPLOYED, HAS_DEMO } from '../lib/deployment';
import { formatUnits6 } from '../lib/format';
import { useBtcPrice } from '../lib/useBtcPrice';
import { useEncryptionKey } from '../lib/useEncryptionKey';
import { AccessPanel } from './AccessPanel';
import { ConnectButton } from './Header';
import { Onboarding } from './Onboarding';
import { OptionBook } from './OptionBook';
import { PublicBook } from './PublicBook';
import { Wallet } from './Wallet';
import { WriteOption } from './WriteOption';

/** One decryption permit covers the options contract and both tokens, so later reads never prompt. */
function usePermitState() {
  const { data: hasPermit, isLoading } = useHasPermit({
    contractAddresses: DECRYPT_CONTRACTS,
  });
  const grant = useGrantPermit();
  const revoke = useRevokePermits();
  const queryClient = useQueryClient();
  return {
    hasPermit: !!hasPermit,
    isLoading,
    // Refresh every permit-dependent view (checklist, balances, the book), not only the panel that asked.
    grant: () => grant.mutateAsync(DECRYPT_CONTRACTS).then(() => queryClient.invalidateQueries()),
    isGranting: grant.isPending,
    lock: () => revoke.mutateAsync().then(() => queryClient.invalidateQueries()),
    isLocking: revoke.isPending,
    error: grant.error,
  };
}

type Permit = ReturnType<typeof usePermitState>;
const PermitContext = createContext<Permit | null>(null);

/** Read once per desk and shared, so the checklist, wallet and every book row always agree. */
function PermitProvider({ children }: { children: ReactNode }) {
  return <PermitContext.Provider value={usePermitState()}>{children}</PermitContext.Provider>;
}

export function usePermit(): Permit {
  const permit = useContext(PermitContext);
  if (!permit) throw new Error('usePermit must be used inside the desk');
  return permit;
}

const TABS = [
  ['start', 'Start'],
  ['write', 'Write'],
  ['book', 'Option book'],
  ['wallet', 'Wallet'],
  ['access', 'Access'],
] as const;

const onHash = (cb: () => void) => {
  window.addEventListener('hashchange', cb);
  return () => window.removeEventListener('hashchange', cb);
};

/** The open tab lives in the URL (/app#book), so links, reload and the back button all work. */
function useTab() {
  const hash = useSyncExternalStore(onHash, () => window.location.hash.slice(1));
  return TABS.find(([id]) => id === hash)?.[0] ?? 'start';
}

function Ticker() {
  const btc = useBtcPrice();
  if (!btc) return null;
  return (
    <span className="ticker" title="Chainlink's BTC price on BSC testnet. A guide only: no contract here reads it.">
      BTC <b>{formatUnits6(btc.price, 0)}</b>
    </span>
  );
}

function Tabs() {
  const tab = useTab();
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' }); // not returned: newer browsers give back a promise
  }, [tab]);
  // Options waiting for this wallet, counted on the book's tab.
  const [needs, setNeeds] = useState<ReadonlySet<bigint>>(new Set());
  const onNeeds = useCallback((id: bigint, needed: boolean) => {
    setNeeds((prev) => {
      if (prev.has(id) === needed) return prev;
      const next = new Set(prev);
      if (needed) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);
  // Every panel stays mounted: switching tabs never loses typed values or a running transaction.
  return (
    <>
      <h1 className="sr-only">Quietstrike app</h1>
      <nav className="tabs" aria-label="App sections">
        {TABS.map(([id, label]) => (
          <a key={id} href={`#${id}`} className={id === tab ? 'on' : ''} aria-current={id === tab ? 'page' : undefined}>
            {label}
            {id === 'book' && needs.size > 0 && (
              <span className="tab-count" title="Options waiting for you">
                {needs.size}
              </span>
            )}
          </a>
        ))}
        <Ticker />
      </nav>
      <div data-tab="start">
        <Onboarding compact={tab !== 'start'} waiting={needs.size} />
      </div>
      <div className="tab-narrow" data-tab="write" hidden={tab !== 'write'}>
        <WriteOption />
      </div>
      <div data-tab="book" hidden={tab !== 'book'}>
        <OptionBook onNeeds={onNeeds} />
      </div>
      <div className="tab-narrow" data-tab="wallet" hidden={tab !== 'wallet'}>
        <Wallet />
      </div>
      <div data-tab="access" hidden={tab !== 'access'}>
        <AccessPanel />
      </div>
    </>
  );
}

export function Desk() {
  useEncryptionKey(); // start the download now, not when someone clicks Buy
  const { isConnected, address, chainId } = useAccount();

  return (
    <section className="app">
      {!IS_DEPLOYED && (
        <div className="notice">
          <span className="dot dot-amber" /> Contracts are not deployed yet. Run <code>npm run deploy:bsc</code> and{' '}
          <code>npm run export:bsc</code> in <code>contracts/</code>, then reload.
        </div>
      )}

      {!isConnected ? (
        <>
          <div className="empty-state">
            <h1 className="h2">Trade confidential options</h1>
            <p>Connect a wallet on BSC testnet to begin. Everything here is free.</p>
            <ConnectButton size="lg" />
            <ol className="preview-steps small">
              <li>Get free gas, then one click sets up everything else</li>
              {HAS_DEMO && <li>Get a demo call from the on-chain market maker. No second wallet needed</li>}
              <li>Buy it, exercise it, or write your own option</li>
            </ol>
            <p className="small gate-docs">
              New here? Read the <a href="/docs#quick-start">quick start</a>.
            </p>
          </div>
          {IS_DEPLOYED && <PublicBook />}
        </>
      ) : chainId !== APP_CHAIN.id ? (
        <div className="empty-state">
          <h1 className="h2">One more click</h1>
          <p>Your wallet is on another network. Quietstrike runs on {APP_CHAIN.name}.</p>
          <ConnectButton size="lg" />
        </div>
      ) : (
        // Keyed by account: switching wallets resets every panel's typed inputs and transaction status.
        <PermitProvider key={address}>
          <Tabs />
        </PermitProvider>
      )}
    </section>
  );
}
