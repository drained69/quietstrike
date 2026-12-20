import { useAccount, useConnect, useDisconnect, useSwitchChain } from 'wagmi';
import { APP_CHAIN } from '../lib/config';
import { shortAddr } from '../lib/format';

export function Logo() {
  return (
    <a href="#top" className="logo">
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
        Switch to {APP_CHAIN.name}
      </button>
    );
  }
  return (
    <button className="btn btn-outline" onClick={() => disconnect()} title="Disconnect">
      <span className="dot dot-green" /> {shortAddr(address)}
    </button>
  );
}

export function Header() {
  return (
    <header className="header">
      <div className="header-inner">
        <Logo />
        <nav className="nav">
          <a href="#how">How it works</a>
          <a href="#desk">Desk</a>
          <a href="#privacy">Privacy model</a>
          <a href="https://docs.zama.org/protocol" target="_blank" rel="noreferrer">
            Zama docs
          </a>
        </nav>
        <div className="header-right">
          <ConnectButton />
        </div>
      </div>
    </header>
  );
}
