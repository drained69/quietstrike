import { ADDR, IS_DEPLOYED, RESALE } from '../lib/deployment';
import { Logo } from './Header';

export function Footer() {
  const scan = (a: string) => `https://testnet.bscscan.com/address/${a}`;
  return (
    <footer className="footer">
      <div className="footer-inner">
        <div>
          <Logo />
          <p className="muted small">
            Built for the BNB Privacy Hackathon on the Zama Protocol. Runs on BSC testnet with test tokens.
          </p>
        </div>
        <div className="footer-links small">
          <a href="/app">App</a>
          <a href="/docs">Docs</a>
          <a href="https://github.com/drained69/quietstrike" target="_blank" rel="noreferrer">
            GitHub ↗
          </a>
        </div>
        {IS_DEPLOYED && (
          <div className="footer-links mono small">
            <a href={scan(ADDR.options)} target="_blank" rel="noreferrer">
              ConfidentialOptions ↗
            </a>
            {RESALE && (
              <a href={scan(RESALE)} target="_blank" rel="noreferrer">
                OptionResale ↗
              </a>
            )}
            <a href={scan(ADDR.cBTC)} target="_blank" rel="noreferrer">
              cBTC ↗
            </a>
            <a href={scan(ADDR.cUSDC)} target="_blank" rel="noreferrer">
              cUSDC ↗
            </a>
          </div>
        )}
      </div>
    </footer>
  );
}
