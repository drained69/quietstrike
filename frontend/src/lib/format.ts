/** Every confidential token here uses 6 decimals (ERC-7984 wrappers cap at 6). */
export const DECIMALS = 6;
const SCALE = 10n ** BigInt(DECIMALS);

export function parseUnits6(input: string): bigint {
  const s = input.trim().replace(/,/g, '');
  if (!/^\d*\.?\d*$/.test(s) || s === '' || s === '.') throw new Error(`Invalid amount: ${input}`);
  const [whole, frac = ''] = s.split('.');
  if (frac.length > DECIMALS) throw new Error(`At most ${DECIMALS} decimals`);
  return BigInt(whole || '0') * SCALE + BigInt(frac.padEnd(DECIMALS, '0') || '0');
}

export function formatUnits6(value: bigint | undefined, maxFrac = 4): string {
  if (value === undefined) return '—';
  const whole = value / SCALE;
  const frac = (value % SCALE).toString().padStart(DECIMALS, '0').slice(0, maxFrac).replace(/0+$/, '');
  return `${whole.toLocaleString('en-US')}${frac ? `.${frac}` : ''}`;
}

export function shortAddr(a?: string): string {
  return a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '—';
}

export function formatExpiry(ts: bigint): string {
  return new Date(Number(ts) * 1000).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function errorMessage(e: unknown): string {
  if (!e) return '';
  const err = e as { shortMessage?: string; message?: string };
  const msg = (err.shortMessage ?? err.message ?? String(e)).split('\n')[0];
  // Zama ACL refusals quote full handles and addresses; say what it means instead.
  if (/not entitled to decrypt|needs an on-chain ACL grant/i.test(msg)) {
    return 'This wallet has no ACL access to one of these values yet.';
  }
  if (/user rejected|denied transaction/i.test(msg)) return 'Rejected in the wallet.';
  if (/insufficient funds|exceeds the balance of the account/i.test(msg)) {
    return 'Not enough tBNB for gas. Get some from the BNB Chain testnet faucet.';
  }
  if (/Cooldown/.test(msg)) return 'The demo maker serves each wallet once every 10 minutes. Try again shortly.';
  if (/TermsAlreadyShared/.test(msg)) {
    return 'Someone can already read this premium, so it cannot be a secret auction reserve.';
  }
  if (/NotApprovedTaker/.test(msg)) return 'This wallet is not approved for this offer.';
  if (/fetch failed|failed to fetch|network ?error|timeout|took too long/i.test(msg)) {
    return 'Network hiccup reaching BSC testnet or the Zama relayer. Try again in a moment.';
  }
  return msg.length > 220 ? `${msg.slice(0, 220)}…` : msg;
}
