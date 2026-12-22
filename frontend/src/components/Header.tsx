import { useAccount, useConnect, useDisconnect, useSwitchChain } from 'wagmi';
import { APP_CHAIN } from '../lib/config';
import { shortAddr } from '../lib/format';

export function Logo() {
  return (
    <a href="/" className="logo">
      <img src="/mark.svg" alt="" width={26} height={26} />
      <span>quietstrike</span>
    </a>
  );
}

export function ConnectButton({ size }: { size?: 'lg' }) {
  const { address, chainId, isConnected } = useAccount();
  const { connect, connectors, isPending } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain } = useSwitchChain();
  const cls = `btn btn-dark${size === 'lg' ? ' btn-lg' : ''}`;

  if (!isConnected) {
    const injected = connectors[0];
    if (typeof window !== 'undefined' && !(window as { ethereum?: unknown }).ethereum) {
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
    return (
      <button className={cls} disabled={isPending || !injected} onClick={() => connect({ connector: injected })}>
        {isPending ? 'Connecting…' : 'Connect wallet'}
      </button>
    );
  }
  if (chainId !== APP_CHAIN.id) {
    return (
      <button className={cls} onClick={() => switchChain({ chainId: APP_CHAIN.id })}>
        {size === 'lg' ? `Switch to ${APP_CHAIN.name}` : 'Switch network'}
      </button>
    );
  }
  return (
    <button className="btn btn-outline" onClick={() => disconnect()} title="Disconnect">
      <span className="dot dot-green" /> {shortAddr(address)}
    </button>
  );
}

export function Header({ page }: { page: 'home' | 'app' | 'docs' }) {
  // Leaving the app mid-transaction would lose its status, so links out of it open a new tab.
  const out = page === 'app' ? { target: '_blank', rel: 'noreferrer' } : {};
  return (
    <header className={`header header-${page}`}>
      <div className="header-inner">
        <Logo />
        <nav className="nav">
          <a href="/#how" {...out}>
            How it works
          </a>
          <a href="/#privacy" {...out}>
            Privacy model
          </a>
          <a href="/docs" className={page === 'docs' ? 'nav-docs on' : 'nav-docs'} {...out}>
            Docs
          </a>
        </nav>
        <div className="header-right">
          {page === 'app' ? (
            <ConnectButton />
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
