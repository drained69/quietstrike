import { formatExpiry, formatUnits6, shortAddr } from './format';

/** One-line definitions, shown as tooltips wherever the term appears. */
export const GLOSSARY = {
  option: 'A contract that gives its holder the right, not the obligation, to swap at a fixed price before a deadline.',
  call: 'The right to BUY cBTC at the strike. The writer locks cBTC; the holder may pay cUSDC for it.',
  put: 'The right to SELL cBTC at the strike. The writer locks cUSDC; the holder may deliver cBTC for it.',
  size: 'How much cBTC the option covers.',
  strike: 'The fixed price per BTC at which the swap happens if the holder exercises.',
  premium: 'What the buyer pays the writer up front for the option. The writer keeps it either way.',
  reserve: 'In a sealed-bid auction, your premium becomes the lowest bid you accept. Bidders never see it.',
  expiry: 'The deadline to exercise. After it, unexercised collateral goes back to the writer.',
  stage: 'Where the option is in its life: offered, bought, live, closed.',
  shield: 'Turn public tokens into confidential ERC-7984 tokens whose balances only you can read.',
  exercise: 'Use the option: do the swap at the strike before expiry. Only worth it when the strike beats the market.',
  collateral: 'What the writer locks so the swap is guaranteed. It comes back if the option is not exercised.',
  funded: "Whether the writer's collateral actually arrived. Anyone can check this one bit, with a KMS proof.",
} as const;

/** ConfidentialOptions.Status, in order. */
export const STATUS = ['None', 'Open', 'Pending', 'Active', 'Settled', 'Cancelled', 'Auction', 'Awarding'] as const;
/** Stage names shown to people. The contract's names stay in the tooltip and CSS classes. */
export const STAGE_LABEL: Record<string, string> = {
  Open: 'Offered',
  Pending: 'Confirming',
  Active: 'Live',
  Settled: 'Closed',
  Cancelled: 'Cancelled',
  Auction: 'Auction',
  Awarding: 'Revealing',
};

export type Role = 'writer' | 'holder' | 'buyer' | 'bidder' | 'viewer';

type Deal = {
  role: Role;
  isCall: boolean;
  size: bigint;
  strike: bigint;
  premium?: bigint;
  /** size × strike: what the holder pays (call) or receives (put) on exercise. */
  notional?: bigint;
  expiry: bigint;
  taken: boolean; // someone already bought it
  paid: boolean; // this buyer's premium is already in escrow
};

const btc = (x: bigint) => `${formatUnits6(x)} cBTC`;
const usd = (x: bigint | undefined) => (x === undefined ? 'the premium' : `${formatUnits6(x)} cUSDC`);

/** The option in one or two plain sentences, from the reader's side of the trade. */
export function dealSentence(d: Deal): string {
  const k = formatUnits6(d.strike);
  const total = d.notional === undefined ? '' : ` (${usd(d.notional)} in total)`;
  const until = formatExpiry(d.expiry);
  if (d.role === 'writer') {
    const earn = d.taken ? `You earned ${usd(d.premium)}.` : `You earn ${usd(d.premium)} when someone buys it.`;
    return d.isCall
      ? `You locked ${btc(d.size)}. ${earn} If the holder exercises before ${until}, they buy your cBTC at ${k} cUSDC per BTC${total}. If not, your cBTC comes back.`
      : `You locked ${usd(d.notional)}. ${earn} If the holder exercises before ${until}, you buy ${btc(d.size)} from them at ${k} cUSDC per BTC. If not, your cUSDC comes back.`;
  }
  const pay =
    d.role === 'holder'
      ? 'You hold'
      : d.role === 'bidder'
        ? 'Bid for'
        : d.paid
          ? `You paid ${usd(d.premium)} for`
          : `Pay ${usd(d.premium)} now for`;
  const spent = d.role === 'bidder' ? 'what you paid' : 'the premium';
  return d.isCall
    ? `${pay} the right to buy ${btc(d.size)} at ${k} cUSDC per BTC${total}, until ${until}. Worth using if BTC is above ${k}; otherwise let it expire and you only spent ${spent}.`
    : `${pay} the right to sell ${btc(d.size)} at ${k} cUSDC per BTC${total}, until ${until}. It protects you if BTC falls below ${k}; otherwise let it expire and you only spent ${spent}.`;
}

export type Who = 'you' | 'anyone' | 'waiting' | 'done';

type NowInput = {
  status: string;
  expired: boolean;
  role: Role;
  funded: boolean | undefined;
  hasTaker: boolean;
  taker: string;
  premiumShared: boolean;
  biddingOpen: boolean;
  biddingEnd?: bigint;
  hasBid: boolean;
  lostAuction: boolean;
  /** This offer's one auction already ran. */
  auctionOver: boolean;
  exercised: boolean | undefined;
  holder: string;
  pendingBuyer: string;
  expiry: bigint;
};

/** What is happening right now and whose move it is, in plain words. */
export function nowLine(p: NowInput): { who: Who; text: string } {
  const w = p.role === 'writer';
  const until = formatExpiry(p.expiry);
  if (p.lostAuction)
    return { who: 'you', text: 'The auction is over and another bid won. Withdraw your bid to get it back in full.' };
  switch (p.status) {
    case 'Open':
      if (p.expired)
        return w
          ? { who: 'you', text: 'Expired without a buyer. Settle to get your collateral back.' }
          : { who: 'anyone', text: 'Expired without a buyer. Anyone can settle it to return the collateral.' };
      if (p.funded === false)
        return w
          ? {
              who: 'you',
              text: "Your collateral didn't arrive in full (not enough shielded tokens), so nobody can buy this. Cancel it to get back what moved.",
            }
          : { who: 'done', text: "The writer's collateral never arrived, so this offer can't be bought." };
      if (w) {
        if (p.hasTaker)
          return {
            who: 'waiting',
            text: `Offered to ${shortAddr(p.taker)}. Waiting for them to buy. You can cancel until they do.`,
          };
        if (p.premiumShared)
          return {
            who: 'waiting',
            text: 'Shared with chosen buyers. The first to pay the premium gets it. You can cancel until then.',
          };
        if (p.auctionOver)
          return {
            who: 'you',
            text: 'The auction ended without a winner. Pick a buyer, or cancel to get your collateral back.',
          };
        return {
          who: 'you',
          text: 'Not offered to anyone yet. Pick a buyer, or start a sealed-bid auction.',
        };
      }
      if (p.role === 'buyer')
        return {
          who: 'you',
          text: 'Offered to you. Buy it by paying the premium; it becomes yours once the payment is confirmed.',
        };
      return { who: 'waiting', text: 'An open offer between other wallets.' };
    case 'Auction':
      if (!p.biddingOpen)
        return { who: 'anyone', text: 'Bidding has ended. Anyone can close it to start revealing the winner.' };
      if (w)
        return {
          who: 'waiting',
          text: `Taking sealed bids until ${formatExpiry(p.biddingEnd ?? 0n)}. Invite more bidders below.`,
        };
      if (p.hasBid)
        return {
          who: 'waiting',
          text: `Your sealed bid is in. After ${formatExpiry(p.biddingEnd ?? 0n)}, anyone can close bidding and reveal the winner.`,
        };
      if (p.role === 'bidder')
        return {
          who: 'you',
          text: `Place a sealed bid before ${formatExpiry(p.biddingEnd ?? 0n)}. Nobody, the writer included, can see it. The winner pays the second-highest bid.`,
        };
      return { who: 'waiting', text: 'A sealed-bid auction between other wallets.' };
    case 'Awarding':
      return {
        who: 'anyone',
        text: 'Bidding is closed. Anyone can reveal the winner; the app fetches the decrypted winner with a signed proof.',
      };
    case 'Pending':
      if (p.role === 'buyer')
        return {
          who: 'you',
          text: "Your premium is in escrow. Confirm to finish: the app checks a signed proof that both sides paid. If either didn't, you're refunded.",
        };
      if (w)
        return {
          who: 'anyone',
          text: `${shortAddr(p.pendingBuyer)} paid the premium. Confirm to activate it (anyone can).`,
        };
      return { who: 'anyone', text: 'A purchase is waiting for confirmation. Anyone can confirm it.' };
    case 'Active':
      if (p.exercised === true) return { who: 'done', text: 'Exercised: the swap is done.' };
      if (p.expired)
        return { who: 'anyone', text: 'Expired. Anyone can settle it to return unexercised collateral to the writer.' };
      if (p.role === 'holder')
        return {
          who: 'you',
          text: `It's yours until ${until}. Exercise if the deal is worth it, or do nothing and let it expire.`,
        };
      if (w)
        return {
          who: 'waiting',
          text: `Sold to ${shortAddr(p.holder)}. They may exercise until ${until}; if not, your collateral comes back.`,
        };
      return { who: 'waiting', text: `Live until ${until}.` };
    case 'Settled':
      return { who: 'done', text: 'Closed. Unexercised collateral went back to the writer.' };
    case 'Cancelled':
      return { who: 'done', text: 'Cancelled by the writer. The collateral went back.' };
    default:
      return { who: 'done', text: '' };
  }
}

type SaleInput = { sale: string; isSeller: boolean; isBuyer: boolean; saleOffered: boolean; expired: boolean };

/** The same for an option its holder is reselling. Undefined when it is not for sale. */
export function saleLine(p: SaleInput): { who: Who; text: string } | undefined {
  const involved = p.isSeller || p.isBuyer;
  if (p.sale === 'Pending') {
    if (p.expired)
      return {
        who: involved ? 'you' : 'anyone',
        text: 'The option expired before the sale finished. Anyone can send the buyer their payment back.',
      };
    return {
      who: involved ? 'you' : 'anyone',
      text: 'A buyer paid. Finish the sale: the app checks a signed proof of the payment, then swaps the option and the money. A wrong payment was already returned.',
    };
  }
  if (p.sale !== 'Listed' || p.expired) return undefined;
  if (p.isSeller)
    return { who: 'waiting', text: 'Up for sale to the wallets you invited. You can take it back until someone pays.' };
  if (p.saleOffered)
    return { who: 'you', text: 'Its holder is selling this to you. Pay the asking price and it becomes yours.' };
  return { who: 'waiting', text: 'Its holder is selling it to wallets they chose.' };
}

/** Lifecycle step for the progress strip: 0 offered, 1 bought, 2 live, 3 closed. */
export function lifecycleStep(status: string): number {
  return status === 'Pending' ? 1 : status === 'Active' ? 2 : status === 'Settled' || status === 'Cancelled' ? 3 : 0;
}
