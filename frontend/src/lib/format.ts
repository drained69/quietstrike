import { BaseError, ContractFunctionRevertedError } from 'viem';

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

export function formatUnits6(value: bigint | undefined, maxFrac = DECIMALS): string {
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

/** What each contract error means for the person who hit it. */
const CONTRACT_ERRORS: Record<string, string> = {
  AlreadyBid: 'You already placed a bid in this auction. Each wallet gets one.',
  AuctionNotSettled: 'The auction is not finished yet. Bids can be withdrawn after the winner is revealed.',
  BiddingClosed: 'Bidding has already closed.',
  BiddingOpen: 'Bidding is still open. Wait for the window to end.',
  Expired: 'This option has expired.',
  InvalidAddress: "That address can't be used here: pick another wallet, not the writer or the contract.",
  InvalidExpiry: 'The end time must be in the future, and an auction must close before the option expires.',
  InvalidStatus: 'Someone already moved this option to its next stage. The book will refresh in a moment.',
  NoBid: 'This wallet has no bid to withdraw.',
  NotApprovedTaker: 'This wallet is not approved for this offer.',
  NotActive: 'This option is no longer live.',
  NotDeposited: 'This option is not up for sale yet. The seller still has to move it to the resale contract.',
  NotExpired: 'This option has not expired yet.',
  NotHolder: 'Only the current holder can do this.',
  NotInvited: 'The seller has not invited this wallet to buy.',
  NotParty: 'Only the writer or the holder can do this.',
  NotSeller: 'Only the seller can do this.',
  NotWriter: 'Only the writer can do this.',
  TermsAlreadyShared: 'Someone can already read this premium, so it cannot be a secret auction reserve.',
};

/** Errors raised by the ERC-7984 tokens, which the options ABI cannot decode. */
const TOKEN_ERRORS: Record<string, string> = {
  '0x79f2cb38': 'Trading is not approved for your tokens. Approve it on the Wallet tab.', // ERC7984UnauthorizedSpender
};

const waitText = (until: unknown) => {
  const mins = Math.ceil((Number(until) - Date.now() / 1000) / 60);
  return mins > 1 ? `Try again in about ${mins} minutes.` : 'Try again in about a minute.';
};

/** The decoded contract error behind a failed call, if there is one. */
export function revertError(e: unknown): ContractFunctionRevertedError | undefined {
  const found = e instanceof BaseError ? e.walk((x) => x instanceof ContractFunctionRevertedError) : null;
  return found instanceof ContractFunctionRevertedError ? found : undefined;
}

/** Zama has not processed a new encrypted value yet. Its testnet can run minutes behind; the value is not lost. */
export const isNotReady = (e: unknown) =>
  /readiness_check_timed_out|not ready for decryption/i.test((e as { message?: string } | undefined)?.message ?? '');

/** For queries on encrypted values: while Zama is behind, ask again every 15 seconds instead of giving up. */
export const whileNotReady = (query: { state: { error: unknown } }) =>
  isNotReady(query.state.error) ? 15_000 : (false as const);

export function errorMessage(e: unknown): string {
  if (!e) return '';
  const reverted = revertError(e);
  const revert = reverted?.data;
  if (revert) {
    if (revert.errorName === 'Cooldown') {
      return `The demo maker serves each wallet once every 10 minutes. ${waitText(revert.args?.[0])}`;
    }
    if (revert.errorName === 'FaucetCooldown') {
      return `This faucet serves each wallet once an hour. ${waitText(revert.args?.[0])}`;
    }
    const text = CONTRACT_ERRORS[revert.errorName];
    if (text) return text;
  }
  if (reverted?.signature) {
    return TOKEN_ERRORS[reverted.signature] ?? 'The contract refused this. Refresh the page and try again.';
  }
  const err = e as { shortMessage?: string; message?: string };
  const msg = (err.shortMessage ?? err.message ?? String(e)).split('\n')[0];
  // Zama ACL refusals quote full handles and addresses; say what it means instead.
  if (/^failed to decrypt/i.test(msg)) return "These values couldn't be decrypted just now.";
  if (/not entitled to decrypt|needs an on-chain ACL grant/i.test(msg)) {
    return 'This wallet has not been given access to one of these values.';
  }
  if (isNotReady(e)) {
    return "Zama's test network is running behind and hasn't processed this yet. Nothing is lost. Try again in a few minutes.";
  }
  if (/user rejected|denied transaction/i.test(msg)) return 'You declined this in your wallet. Try again when ready.';
  if (/not been authorized by the user/i.test(msg)) {
    return 'Your wallet has disconnected from this site. Unlock it, then open the menu at the top right, disconnect, and connect again.';
  }
  if (/already pending/i.test(msg)) return 'Your wallet already has a request open. Open the wallet to finish it.';
  if (/insufficient funds|exceeds the balance of the account/i.test(msg)) {
    return 'Not enough tBNB for gas. Get some from the BNB Chain testnet faucet.';
  }
  if (/fetch failed|failed to fetch|network ?error|timeout|took too long/i.test(msg)) {
    return 'Network hiccup reaching BSC testnet or the Zama relayer. Try again in a moment.';
  }
  return msg.length > 220 ? `${msg.slice(0, 220)}…` : msg;
}
