import { ADDR, IS_DEPLOYED } from '../lib/deployment';
import { Logo } from './Header';

export function Footer() {
  const scan = (a: string) => `https://testnet.bscscan.com/address/${a}`;
  return (
    <footer className="footer">
      <div className="footer-inner">
        <div>
          <Logo />
          <p className="muted small">Built for the BNB Privacy Hackathon on the Zama Protocol.</p>
        </div>
        {IS_DEPLOYED && (
          <div className="footer-links mono small">
            <a href={scan(ADDR.options)} target="_blank" rel="noreferrer">
              ConfidentialOptions ↗
            </a>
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
