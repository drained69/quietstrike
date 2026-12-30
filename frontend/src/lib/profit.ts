/** Profit arithmetic, in 6-decimal units throughout. It runs in the browser: decrypted terms never leave the page. */

const UNIT = 1_000_000n;

export type Terms = {
  isCall: boolean;
  size: bigint;
  strike: bigint;
  /** What the holder paid for the option. Unknown to auction bidders. */
  cost?: bigint;
};

/** What the holder gains by exercising at `price`, before the cost of the option. Never negative: they can decline. */
export function exerciseValue({ isCall, size, strike }: Terms, price: bigint): bigint {
  const edge = isCall ? price - strike : strike - price;
  return edge > 0n ? (edge * size) / UNIT : 0n;
}

/** The BTC price at which exercising exactly pays back the cost. Undefined if a put cost more than it can ever pay. */
export function breakEven({ isCall, size, strike, cost }: Terms): bigint | undefined {
  if (cost === undefined || size === 0n) return undefined;
  const perBtc = (cost * UNIT) / size;
  if (isCall) return strike + perBtc;
  return perBtc <= strike ? strike - perBtc : undefined;
}

/** The most a holder can make: unlimited for a call (undefined), the strike value less the cost for a put. */
export function maxGain({ isCall, size, strike, cost }: Terms): bigint | undefined {
  return isCall ? undefined : (size * strike) / UNIT - (cost ?? 0n);
}
