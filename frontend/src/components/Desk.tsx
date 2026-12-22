import { useQueryClient } from '@tanstack/react-query';
import { useGrantPermit, useHasPermit, useRevokePermits } from '@zama-fhe/react-sdk';
import { type ReactNode, createContext, useContext } from 'react';
import { useAccount } from 'wagmi';
import { APP_CHAIN } from '../lib/config';
import { DECRYPT_CONTRACTS, IS_DEPLOYED, HAS_DEMO } from '../lib/deployment';
import { AccessPanel } from './AccessPanel';
import { ConnectButton } from './Header';
import { Onboarding } from './Onboarding';
import { OptionBook } from './OptionBook';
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

export function Desk() {
  const { isConnected, address, chainId } = useAccount();

  return (
    <section className="section" id="desk">
      <span className="chip">Desk</span>
      <h2 className="h2">Write, sell and exercise in the dark.</h2>

      {!IS_DEPLOYED && (
        <div className="notice">
          <span className="dot dot-amber" /> Contracts are not deployed yet. Run <code>npm run deploy:bsc</code> and{' '}
          <code>npm run export:bsc</code> in <code>contracts/</code>, then reload.
        </div>
      )}

      {!isConnected ? (
        <div className="empty-state">
          <p>Connect a wallet on BSC testnet to get test tokens, write options and trade.</p>
          <ConnectButton size="lg" />
          <ol className="preview-steps small">
            <li>Get free tBNB for gas and test cBTC / cUSDC from the built-in faucets</li>
            <li>Shield tokens into confidential balances and approve the desk</li>
            <li>Write a call or put, or buy one offered to you. Terms stay encrypted end to end</li>
          </ol>
          {HAS_DEMO && (
            <p className="small solo-note">
              One wallet is enough: an on-chain demo market maker writes options for you to buy, and runs sealed-bid
              auctions you can win. About 3 minutes, start to finish.
            </p>
          )}
        </div>
      ) : chainId !== APP_CHAIN.id ? (
        <div className="empty-state">
          <p>Your wallet is on another network. Quietstrike runs on {APP_CHAIN.name}.</p>
          <ConnectButton size="lg" />
        </div>
      ) : (
        // Keyed by account: switching wallets resets every panel's typed inputs and transaction status.
        <PermitProvider key={address}>
          <div className="desk-body">
            <Onboarding />
            <div className="desk-grid">
              <Wallet />
              <WriteOption />
            </div>
            <OptionBook />
            <AccessPanel />
          </div>
        </PermitProvider>
      )}
    </section>
  );
}
