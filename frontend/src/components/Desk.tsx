import { useGrantPermit, useHasPermit } from '@zama-fhe/react-sdk';
import { useAccount } from 'wagmi';
import { DECRYPT_CONTRACTS, IS_DEPLOYED } from '../lib/deployment';
import { AccessPanel } from './AccessPanel';
import { ConnectButton } from './Header';
import { OptionBook } from './OptionBook';
import { Wallet } from './Wallet';
import { WriteOption } from './WriteOption';

/** One decryption permit covers the options contract and both tokens, so later reads never prompt. */
export function usePermit() {
  const { data: hasPermit, isLoading } = useHasPermit({
    contractAddresses: DECRYPT_CONTRACTS,
  });
  const grant = useGrantPermit();
  return {
    hasPermit: !!hasPermit,
    isLoading,
    grant: () => grant.mutateAsync(DECRYPT_CONTRACTS),
    isGranting: grant.isPending,
    error: grant.error,
  };
}

export function Desk() {
  const { isConnected, address } = useAccount();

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
        </div>
      ) : (
        // Keyed by account: switching wallets resets every panel's typed inputs and transaction status.
        <div key={address} className="desk-body">
          <div className="desk-grid">
            <Wallet />
            <WriteOption />
          </div>
          <OptionBook />
          <AccessPanel />
        </div>
      )}
    </section>
  );
}
