import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useAccount, useConnect, useDisconnect, useSwitchChain } from 'wagmi';
import { APP_CHAIN, IS_LOCAL } from '../lib/config';
import { errorMessage, shortAddr } from '../lib/format';
import { repairNetwork } from '../lib/walletAccess';

export function Logo() {
  return (
    <a href="/" className="logo">
      <img src="/mark.svg" alt="" width={26} height={26} />
      <span>quietstrike</span>
    </a>
  );
}

/** A button that opens a small menu. Closes on a choice, a click elsewhere, or Escape. */
function Menu({ cls, label, children }: { cls: string; label: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', away);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', away);
    };
  }, [open]);
  return (
    <div className="menu" ref={ref}>
      <button className={cls} aria-expanded={open} onClick={() => setOpen(!open)}>
        {label}
      </button>
      {open && (
        <div className="menu-list" onClick={() => setOpen(false)}>
          {children}
        </div>
      )}
    </div>
  );
}

export function ConnectButton({ size }: { size?: 'lg' }) {
  const { address, chainId, connector, isConnected } = useAccount();
  const [repairError, setRepairError] = useState<unknown>();
  const { connect, connectors, isPending, error } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain, isPending: isSwitching, error: switchError } = useSwitchChain();
  const [copied, setCopied] = useState(false);
  const cls = `btn btn-dark${size === 'lg' ? ' btn-lg' : ''}`;
  const problem = (e: unknown) =>
    !!e && (
      <p className={`error small${size === 'lg' ? '' : ' header-note'}`} role="alert">
        {errorMessage(e)}
      </p>
    );

  if (!isConnected) {
    // Installed wallets announce themselves by name. The generic one is only a fallback for those that don't.
    const named = connectors.filter((c) => c.id !== 'injected');
    const hasWallet = named.length > 0 || !!(window as { ethereum?: unknown }).ethereum;
    if (!hasWallet) {
      // Phone browsers have no wallet extension: open this page inside the MetaMask app instead.
      if (/Android|iPhone|iPad/i.test(navigator.userAgent)) {
        return (
          <a className={cls} href={`https://metamask.app.link/dapp/${window.location.host}/app`}>
            Open in MetaMask
          </a>
        );
      }
      return (
        <a className={cls} href="https://metamask.io/download/" target="_blank" rel="noreferrer">
          Install MetaMask
        </a>
      );
    }
    if (named.length > 1 && !isPending) {
      return (
        <>
          <Menu cls={cls} label="Connect wallet">
            {named.map((c) => (
              <button key={c.uid} onClick={() => connect({ connector: c })}>
                {c.icon && <img src={c.icon} alt="" width={18} height={18} />} {c.name}
              </button>
            ))}
          </Menu>
          {problem(error)}
        </>
      );
    }
    return (
      <>
        <button className={cls} disabled={isPending} onClick={() => connect({ connector: named[0] ?? connectors[0] })}>
          {isPending ? 'Approve in your wallet…' : 'Connect wallet'}
        </button>
        {problem(error)}
      </>
    );
  }
  if (chainId !== APP_CHAIN.id) {
    return (
      <>
        <button className={cls} disabled={isSwitching} onClick={() => switchChain({ chainId: APP_CHAIN.id })}>
          {isSwitching ? 'Approve in your wallet…' : size === 'lg' ? `Switch to ${APP_CHAIN.name}` : 'Switch network'}
        </button>
        {problem(switchError)}
      </>
    );
  }
  const copy = async () => {
    await navigator.clipboard.writeText(address ?? '');
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const repair = () => {
    setRepairError(undefined);
    repairNetwork(connector!).catch(setRepairError);
  };
  return (
    <>
      <Menu
        cls="btn btn-outline"
        label={
          <>
            <span className="dot dot-green" /> {copied ? 'Address copied' : shortAddr(address)}
          </>
        }
      >
        <button onClick={copy}>Copy address</button>
        {!IS_LOCAL && (
          <a href={`https://testnet.bscscan.com/address/${address}`} target="_blank" rel="noreferrer">
            View on BscScan ↗
          </a>
        )}
        {!IS_LOCAL && (
          <button onClick={repair} title="Use this if your wallet says it can't connect to BNB Smart Chain Testnet">
            Fix wallet network
          </button>
        )}
        <button onClick={() => disconnect()}>Disconnect</button>
      </Menu>
      {problem(repairError)}
    </>
  );
}

export function Header({ page }: { page: 'home' | 'app' | 'docs' }) {
  return (
    <header className={`header header-${page}`}>
      <div className="header-inner">
        <Logo />
        {page !== 'app' && (
          <nav className="nav">
            <a href="/#features">Features</a>
            <a href="/#how">How it works</a>
            <a href="/#privacy">Privacy</a>
            <a href="/docs" className={page === 'docs' ? 'nav-docs on' : 'nav-docs'}>
              Docs
            </a>
          </nav>
        )}
        <div className="header-right">
          {page === 'app' ? (
            <>
              {/* A new tab: leaving the app mid-transaction would lose its status. */}
              <a href="/docs" className="app-docs" target="_blank" rel="noreferrer">
                Docs
              </a>
              <ConnectButton />
            </>
          ) : (
            <a className="btn btn-dark" href="/app">
              Launch app
            </a>
          )}
        </div>
      </div>
    </header>
  );
}
