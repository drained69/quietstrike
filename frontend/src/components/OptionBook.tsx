import {
  useConfidentialBalance,
  useConfidentialTransferAndCall,
  useDecryptPublicValues,
  useDecryptValues,
} from '@zama-fhe/react-sdk';
import { keepPreviousData } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { type Address, type Hex, encodeAbiParameters, getAddress, isAddress, zeroAddress } from 'viem';
import { useChainNow } from '../lib/useChainTime';
import { useAccount, usePublicClient, useReadContract, useReadContracts } from 'wagmi';
import { ACTION_BID, ACTION_BUY, ADDR, OPTIONS_ABI, RESALE, RESALE_ABI } from '../lib/deployment';
import {
  errorMessage,
  formatExpiry,
  formatUnits6,
  parseUnits6,
  shortAddr,
  isNotReady,
  whileNotReady,
} from '../lib/format';
import { readUntil } from '../lib/poll';
import { useDeskApproval } from '../lib/useDeskApproval';
import { useTx } from '../lib/useTx';
import { downloadReminder } from '../lib/calendar';
import { exerciseValue } from '../lib/profit';
import { useBtcPrice } from '../lib/useBtcPrice';
import { Countdown } from './Countdown';
import { usePermit } from './Desk';
import { AddressField, checkAddress } from './AddressField';
import { TxStatus } from './TxStatus';
import { Term } from './Term';
import { ProfitView } from './ProfitView';
import { InviteForm, type Listing, SellForm, saleStatus, useResale } from './ResalePanel';
import { type Role, STAGE_LABEL, STATUS, dealSentence, lifecycleStep, nowLine, saleLine } from '../lib/explain';

/** Bidding windows offered when the writer starts a sealed-bid auction. */
const WINDOWS = [
  { label: '10m', secs: 600 },
  { label: '1h', secs: 3_600 },
  { label: '1d', secs: 86_400 },
];

type AuctionView = { biddingEnd: bigint; bidders: number; settled: boolean; winner: Hex };

type OptionView = {
  writer: Address;
  holder: Address;
  pendingBuyer: Address;
  taker: Address;
  expiry: bigint;
  status: number;
  isCall: Hex; // ebool: call vs put is encrypted
  size: Hex;
  strike: Hex;
  premium: Hex;
  collateralBase: Hex;
  collateralQuote: Hex;
  payBase: Hex;
  payQuote: Hex;
  funded: Hex;
  purchaseOk: Hex;
  exercised: Hex;
};

type Row = {
  id: bigint;
  o: OptionView;
  approved: boolean;
  disclosed: boolean;
  consented: boolean;
  auction: AuctionView | undefined;
  hasBid: boolean;
  bidHandle: Hex | undefined;
  invited: boolean;
  premiumViewers: bigint;
  listing: Listing | undefined;
  /** Invited to buy this option from its current holder. */
  resaleInvited: boolean;
};

const callData = (action: number, id: bigint) =>
  encodeAbiParameters([{ type: 'uint8' }, { type: 'uint256' }], [action, id]);

const same = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

/** Relayer results come back as booleans, bigints or strings depending on the transport. */
const asBool = (x: unknown): boolean | undefined =>
  x === undefined ? undefined : x === true || x === 1n || x === 1 || x === 'true';

const READS = RESALE ? 11 : 9; // contract reads per option

/** From here on, an option that is worth something counts as urgent: unexercised, it is lost at expiry. */
const LAST_CALL = 86_400;

/** Options settled per transaction. Five measure 9.1M HCU and 8.4M gas, safely under BSC testnet's caps of 20M HCU and
 *  16.7M gas (contracts/test: "fits a full UI batch"). Larger batches would revert, so the button settles in chunks. */
const SETTLE_BATCH = 5;

/** Rows rendered at once. Each open row asks the relayer for its public funded bit, so older ones load on demand. */
const PAGE = 20;

/** Steps that hold up money or a deadline, counted on the tab. Exercising and finding a buyer can wait. */
const URGENT = [
  'buy',
  'bid',
  'confirm',
  'close bidding',
  'reveal winner',
  'settle',
  'withdraw bid',
  'cancel',
  'refund',
];

/** `onNeeds` reports whether an option is waiting for this wallet, so the tab can show how many are. */
type OnNeeds = (id: bigint, needed: boolean) => void;

export function OptionBook({ onNeeds }: { onNeeds: OnNeeds }) {
  const { address } = useAccount();
  const [filter, setFilter] = useState<'mine' | 'all'>('mine');
  const [shown, setShown] = useState(PAGE);
  const now = useChainNow();
  const settleTx = useTx();
  const btc = useBtcPrice();

  const count = useReadContract({
    address: ADDR.options,
    abi: OPTIONS_ABI,
    functionName: 'optionCount',
    // Someone else's new offer or auction only shows up here. The reads below refresh options already counted.
    query: { refetchInterval: 12_000 },
  });
  const n = Number((count.data as bigint | undefined) ?? 0n);
  const ids = Array.from({ length: n }, (_, i) => BigInt(n - i)); // newest first

  const reads = useReadContracts({
    contracts: ids.flatMap((id) => [
      {
        address: ADDR.options,
        abi: OPTIONS_ABI,
        functionName: 'getOption',
        args: [id],
      },
      {
        address: ADDR.options,
        abi: OPTIONS_ABI,
        functionName: 'isApprovedTaker',
        args: [id, address],
      },
      {
        address: ADDR.options,
        abi: OPTIONS_ABI,
        functionName: 'isDisclosed',
        args: [id],
      },
      {
        address: ADDR.options,
        abi: OPTIONS_ABI,
        functionName: 'disclosureConsent',
        args: [id, address],
      },
      { address: ADDR.options, abi: OPTIONS_ABI, functionName: 'getAuction', args: [id] },
      { address: ADDR.options, abi: OPTIONS_ABI, functionName: 'hasBid', args: [id, address] },
      { address: ADDR.options, abi: OPTIONS_ABI, functionName: 'bidOf', args: [id, address] },
      { address: ADDR.options, abi: OPTIONS_ABI, functionName: 'isInvitedBidder', args: [id, address] },
      { address: ADDR.options, abi: OPTIONS_ABI, functionName: 'premiumViewers', args: [id] },
      ...(RESALE
        ? [
            { address: RESALE, abi: RESALE_ABI, functionName: 'getListing', args: [id] },
            { address: RESALE, abi: RESALE_ABI, functionName: 'isInvited', args: [id, address] },
          ]
        : []),
    ]),
    batchSize: 16_384, // calldata bytes per multicall: about 25 options per RPC request instead of 2
    // A new option anywhere changes this list. Keep showing the current rows until the longer list arrives: unmounting
    // them would drop half-typed addresses and the progress of a transaction in flight.
    query: { enabled: n > 0 && !!address, refetchInterval: 12_000, placeholderData: keepPreviousData },
  });
  // Numbered from the data itself, which can be one option behind the count while the longer list loads.
  const loaded = (reads.data?.length ?? 0) / READS;
  const loadedIds = Array.from({ length: loaded }, (_, i) => BigInt(loaded - i));

  const rows = loadedIds
    .map((id, i) => {
      const at = (k: number) => reads.data?.[i * READS + k]?.result;
      return {
        id,
        o: at(0) as OptionView | undefined,
        approved: (at(1) as boolean | undefined) ?? false,
        disclosed: (at(2) as boolean | undefined) ?? false,
        consented: (at(3) as boolean | undefined) ?? false,
        auction: at(4) as AuctionView | undefined,
        hasBid: (at(5) as boolean | undefined) ?? false,
        bidHandle: at(6) as Hex | undefined,
        invited: (at(7) as boolean | undefined) ?? false,
        premiumViewers: (at(8) as bigint | undefined) ?? 0n,
        listing: RESALE ? (at(9) as Listing | undefined) : undefined,
        resaleInvited: RESALE ? ((at(10) as boolean | undefined) ?? false) : false,
      };
    })
    .filter((r): r is Row => !!r.o)
    .filter(
      (r) =>
        filter === 'all' ||
        same(r.o.writer, address) ||
        same(r.o.holder, address) ||
        same(r.o.pendingBuyer, address) ||
        r.approved ||
        r.invited ||
        (same(r.o.holder, RESALE) && (r.resaleInvited || same(r.listing?.seller, address))),
    );

  // Expired options whose collateral is still in escrow, across the whole book. Anyone may settle them.
  const settleable = loadedIds.filter((_, i) => {
    const o = reads.data?.[i * READS]?.result as OptionView | undefined;
    return !!o && (STATUS[o.status] === 'Active' || STATUS[o.status] === 'Open') && now >= Number(o.expiry);
  });
  const settleNow = settleable.slice(-SETTLE_BATCH); // oldest first
  const settleLabel =
    settleable.length > SETTLE_BATCH
      ? `Settle ${settleNow.length} of ${settleable.length} expired`
      : `Settle ${settleable.length} expired`;

  // The node can drop single reads inside a request that succeeds. An option that did not load is not an empty book.
  const missing = loadedIds.filter((_, i) => !reads.data?.[i * READS]?.result).length;
  const failed = (count.isError && !count.data) || (reads.isError && !reads.data) || (loaded > 0 && missing === loaded);
  const loading = !failed && (count.data === undefined || (n > 0 && !reads.data));

  return (
    <div className="book" id="book">
      <div className="book-head">
        <div className="book-title">
          <h2 className="mono-title">Option book</h2>
          {btc && (
            <span
              className="ticker"
              title="Chainlink's BTC price on BSC testnet. A guide only: no contract here reads it."
            >
              BTC price <b>{formatUnits6(btc.price, 0)}</b>
            </span>
          )}
        </div>
        {filter === 'all' && settleable.length > 0 && (
          <button
            className="btn btn-outline btn-sm"
            title={`Return expired collateral to its writers, up to ${SETTLE_BATCH} options per transaction. Anyone may do this.`}
            disabled={settleTx.state.status === 'pending'}
            onClick={() =>
              settleTx
                .send(settleLabel, {
                  address: ADDR.options,
                  abi: OPTIONS_ABI,
                  functionName: 'settleExpired',
                  args: [settleNow],
                })
                .catch(() => {})
            }
          >
            {settleLabel}
          </button>
        )}
        <div className="seg">
          <button className={filter === 'mine' ? 'on' : ''} onClick={() => setFilter('mine')}>
            My options
          </button>
          <button className={filter === 'all' ? 'on' : ''} onClick={() => setFilter('all')}>
            Everyone's
          </button>
        </div>
      </div>
      <div className="book-cols mono small muted">
        <div>#</div>
        <div>
          <Term k="option">Type</Term>
        </div>
        <div>
          <Term k="size">Size</Term>
        </div>
        <div>
          <Term k="strike">Strike</Term>
        </div>
        <div>
          <Term k="premium">Premium</Term>
        </div>
        <div>
          <Term k="expiry" end>
            Expiry
          </Term>
        </div>
        <div>
          <Term k="stage" end>
            Stage
          </Term>
        </div>
        <div />
      </div>
      {rows.length === 0 && (
        <div className="book-empty muted">
          {loading ? (
            'Loading options…'
          ) : failed ? (
            <>
              Couldn't reach BSC testnet.{' '}
              <button className="btn-link" onClick={() => void (count.isError ? count.refetch() : reads.refetch())}>
                Try again
              </button>
            </>
          ) : n === 0 ? (
            'No options written yet. Write the first one in the Write tab.'
          ) : (
            <>
              Nothing for this wallet yet. <a href="#start">Get a demo call</a>, <a href="#write">write an option</a>,
              or send your address to a writer so they can offer you one.{' '}
              <button className="btn-link" onClick={() => setFilter('all')}>
                See everyone's options
              </button>
            </>
          )}
        </div>
      )}
      {rows.slice(0, shown).map((r, i) => (
        // The newest of your own options starts open, so its next button is on screen.
        <OptionRow key={r.id.toString()} {...r} startOpen={i === 0 && filter === 'mine'} onNeeds={onNeeds} />
      ))}
      {rows.length > shown && (
        <div className="book-more">
          <button className="btn btn-outline btn-sm" onClick={() => setShown(shown + PAGE)}>
            Show {Math.min(PAGE, rows.length - shown)} older of {rows.length - shown}
          </button>
        </div>
      )}
      {!failed && missing > 0 && (
        <p className="book-empty muted small">
          {missing} option{missing === 1 ? '' : 's'} couldn't be loaded.{' '}
          <button className="btn-link" onClick={() => void reads.refetch()}>
            Try again
          </button>
        </p>
      )}
      <TxStatus state={settleTx.state} />
    </div>
  );
}

/** Zama's relayer gives up on a value after about 90 seconds, so this waits up to six minutes. */
const PROOF_TRIES = 4;
const PROOF_SLOW =
  "Zama's test network is running behind. Still trying. Nothing is lost: you can leave, and finish this from the option book later";

function OptionRow({
  id,
  o,
  approved,
  disclosed,
  consented,
  auction,
  hasBid,
  bidHandle,
  invited,
  premiumViewers,
  listing,
  resaleInvited,
  startOpen,
  onNeeds,
}: Row & { startOpen: boolean; onNeeds: OnNeeds }) {
  const { address } = useAccount();
  const permit = usePermit();
  const tx = useTx();
  const client = usePublicClient();
  // Two-part actions stay locked between their parts, when no transaction is pending.
  const [chained, setChained] = useState(false);
  const busy = tx.state.status === 'pending' || chained;
  const publicDecrypt = useDecryptPublicValues();
  const disclosedTerms = useDecryptPublicValues();
  const sendQuote = useConfidentialTransferAndCall({ address: ADDR.cUSDC });
  const desk = useDeskApproval(tx);
  const [open, setOpen] = useState(startOpen);
  const [reveal, setReveal] = useState(false);
  const [revealError, setRevealError] = useState<unknown>();
  const [shareTo, setShareTo] = useState('');
  const [bidAmount, setBidAmount] = useState('');
  const [windowSecs, setWindowSecs] = useState(WINDOWS[1].secs);
  // An action that can't be undone, waiting for a second click.
  const [asking, setAsking] = useState<{ text: string; yes: string; go: () => void }>();

  const isWriter = same(o.writer, address);
  const isHolder = same(o.holder, address);
  const isParty = isWriter || isHolder;
  // Resale: while an option is for sale, the resale contract is its holder.
  const forSale = same(o.holder, RESALE);
  const sale = forSale ? saleStatus(listing) : 'None';
  const isSeller = forSale && sale !== 'None' && same(listing?.seller, address);
  const isSaleBuyer = sale === 'Pending' && same(listing?.buyer, address);
  const saleOffered = forSale && resaleInvited && (sale === 'Listed' || isSaleBuyer);
  /** This holder bought it from another holder, so what it cost them is the resale price, not the premium. */
  const boughtResale = isHolder && saleStatus(listing) === 'Sold' && same(listing?.buyer, address);
  // Invited bidders read the contract terms but not the premium (the auction's secret reserve).
  const canSeeTerms = isParty || approved || invited || isSeller || (forSale && resaleInvited);
  const now = useChainNow();
  const expired = now >= Number(o.expiry);
  const status = STATUS[o.status] ?? 'None';

  // Sealed-bid RFQ. Invited bidders get the contract terms but never the premium, which is the secret reserve.
  const auctioned = !!auction && auction.biddingEnd > 0n;
  const biddingOpen = status === 'Auction' && auction !== undefined && now < Number(auction.biddingEnd);
  const ownBid = hasBid && bidHandle && !/^0x0+$/.test(bidHandle) ? bidHandle : undefined;
  const seesPremium = isParty || approved || isSeller;

  const termHandles = [o.isCall, o.size, o.strike, ...(seesPremium ? [o.premium] : []), o.payBase, o.payQuote];
  const partyHandles = isParty
    ? [o.collateralBase, o.collateralQuote, o.exercised]
    : isSeller || saleOffered
      ? [o.exercised]
      : [];
  const priceHandle = isSeller || saleOffered || boughtResale ? listing?.price : undefined;
  const inputs = [
    ...[...termHandles, ...partyHandles, ...(ownBid ? [ownBid] : [])].map((h) => ({
      encryptedValue: h,
      contractAddress: ADDR.options,
    })),
    ...(priceHandle ? [{ encryptedValue: priceHandle, contractAddress: RESALE! }] : []),
  ];
  const clear = useDecryptValues(inputs, {
    enabled: reveal && permit.hasPermit && canSeeTerms,
    // A new handle (a bid, a settlement) changes the query key: keep showing what is already decrypted meanwhile.
    placeholderData: keepPreviousData,
    refetchInterval: whileNotReady,
  });
  // Say so when the terms take unusually long, well before the relayer gives up on them.
  const [termsSlow, setTermsSlow] = useState(false);
  const waitingForTerms = clear.isFetching && clear.data?.[o.size] === undefined;
  useEffect(() => {
    if (!waitingForTerms) return setTermsSlow(false);
    const t = setTimeout(() => setTermsSlow(true), 15_000);
    return () => clearTimeout(t);
  }, [waitingForTerms]);
  const termsBehind = termsSlow || isNotReady(clear.error);
  const v = (h: Hex) => clear.data?.[h] as bigint | boolean | undefined;

  // Disclosed terms are public: anyone fetches them from the relayer, no permit or ACL needed.
  useEffect(() => {
    if (disclosed && !disclosedTerms.data && !disclosedTerms.isPending) {
      disclosedTerms.mutate([o.isCall, o.size, o.strike, o.premium]);
    }
  }, [disclosed]); // eslint-disable-line react-hooks/exhaustive-deps
  const pub = (h: Hex) => disclosedTerms.data?.clearValues[h] as bigint | undefined;

  // Whether the writer's collateral moved in full is public for every offer, so buyers skip unfunded ones.
  const fundedCheck = useDecryptPublicValues();
  const sellable = (status === 'Open' || status === 'Auction' || status === 'Awarding') && !expired;
  useEffect(() => {
    if (sellable && !fundedCheck.data && !fundedCheck.isPending && !fundedCheck.isError) {
      fundedCheck.mutate([o.funded]);
    }
  }, [sellable]); // eslint-disable-line react-hooks/exhaustive-deps
  // Zama can take a while over a brand-new offer: ask again by itself until it answers.
  useEffect(() => {
    if (!sellable || !isNotReady(fundedCheck.error)) return;
    const t = setTimeout(() => fundedCheck.mutate([o.funded]), 15_000);
    return () => clearTimeout(t);
  }, [sellable, fundedCheck.error]); // eslint-disable-line react-hooks/exhaustive-deps
  const funded = asBool(fundedCheck.data?.clearValues[o.funded]);
  const retryFunded = () => fundedCheck.mutate([o.funded]);
  /** Call vs put, once this wallet decrypted it or both parties disclosed it. */
  const isCall = asBool(reveal ? v(o.isCall) : undefined) ?? asBool(disclosedTerms.data?.clearValues[o.isCall]);

  const enc = (h: Hex, unit: string) => {
    const x = v(h) ?? pub(h);
    if ((reveal || pub(h) !== undefined) && x !== undefined) return `${formatUnits6(x as bigint)} ${unit}`;
    if (reveal && clear.isFetching) return <span className="muted">decrypting…</span>;
    return (
      <span className="cipher" title={h}>
        {h.slice(0, 6)}…{h.slice(-4)}
      </span>
    );
  };

  // With a permit signed, every row this wallet may read decrypts on its own. Rows it has no ACL for keep showing
  // ciphertext handles, which is the point.
  useEffect(() => {
    if (permit.hasPermit && canSeeTerms && !reveal) setReveal(true);
  }, [permit.hasPermit, canSeeTerms, reveal]);

  /** On a button that needs the terms while they are not readable yet. */
  const unlocking = clear.error && !clear.isFetching && !termsBehind ? 'terms not decrypted' : 'decrypting…';
  const doReveal = async () => {
    setRevealError(undefined);
    try {
      if (!permit.hasPermit) await permit.grant();
    } catch (e) {
      return setRevealError(e);
    }
    setReveal(true);
    setOpen(true);
  };

  const send = (label: string, functionName: string, args: readonly unknown[]) =>
    tx.send(label, { address: ADDR.options, abi: OPTIONS_ABI, functionName, args });
  const call = (label: string, functionName: string, args: readonly unknown[]) =>
    send(label, functionName, args).catch(() => {});

  /** Run the parts of one action back to back. If one fails or is declined, the row offers the remaining part. */
  const chain = async (parts: () => Promise<unknown>) => {
    setChained(true);
    try {
      await parts();
    } catch {
      /* shown by TxStatus */
    } finally {
      setChained(false);
    }
  };
  const read = (functionName: string) =>
    client!.readContract({ address: ADDR.options, abi: OPTIONS_ABI, functionName, args: [id] });
  const readOption = () => read('getOption') as Promise<OptionView>;

  /**
   * A public value with its KMS signatures. Usually seconds, but Zama's testnet can fall minutes behind on new values,
   * so keep asking and say so, rather than failing a step whose money is already safe in the contract.
   */
  const signedProof = (label: string, handle: Hex) =>
    tx.run(
      label,
      async (say) => {
        const slow = setTimeout(() => say(PROOF_SLOW), 15_000);
        try {
          for (let left = PROOF_TRIES; ; left--) {
            try {
              return await publicDecrypt.mutateAsync([handle]);
            } catch (e) {
              if (left <= 1 || !isNotReady(e)) throw e;
            }
          }
        } finally {
          clearTimeout(slow);
        }
      },
      { hint: 'Fetching a signed proof, usually a few seconds' },
    );

  /** Fetch the KMS-signed public decryption of `purchaseOk` and verify it on-chain. */
  const confirmPart = async (purchaseOk: Hex) => {
    const res = await signedProof('Checking that both sides paid', purchaseOk);
    const ok = asBool(res.clearValues[purchaseOk]) === true;
    await send(ok ? 'Confirm purchase (funded)' : 'Settle failed purchase (refund)', 'confirmPurchase', [
      id,
      ok,
      res.decryptionProof,
    ]);
  };
  const confirm = () => chain(() => confirmPart(o.purchaseOk));

  /** Buy in one transaction: send the encrypted premium with confidentialTransferAndCall. The contract's ERC-7984
   *  receiver returns an encrypted "ok", and the token refunds automatically if the amount is wrong. */
  const payTo = (label: string, to: Address, amount: bigint, data: Hex) =>
    tx.run(label, () => sendQuote.mutateAsync({ to, amount, data }), { refresh: true, encrypts: true });
  const payAndCall = (label: string, amount: bigint, action: number) =>
    payTo(label, ADDR.options, amount, callData(action, id));
  const resale = useResale({
    id,
    tx,
    chain,
    pay: payTo,
    proof: async (label, handle) => {
      const res = await signedProof(label, handle);
      return { value: asBool(res.clearValues[handle]) === true, decryptionProof: res.decryptionProof };
    },
  });
  const salePrice = priceHandle ? (v(priceHandle) as bigint | undefined) : undefined;
  /** Pay, then confirm. The purchase handle only exists once the payment is mined, so read it back first. */
  const buy = (amount: bigint) =>
    chain(async () => {
      await payAndCall('Buy: pay the premium (1 of 2)', amount, ACTION_BUY);
      const paid = await readUntil(readOption, (x) => STATUS[x.status] === 'Pending');
      if (STATUS[paid.status] === 'Pending' && same(paid.pendingBuyer, address)) await confirmPart(paid.purchaseOk);
    });
  const premium = v(o.premium) as bigint | undefined;
  const myBid = ownBid ? (v(ownBid) as bigint | undefined) : undefined;

  // ERC-7984 pays an encrypted zero rather than reverting on a short balance. Check the shielded balance first,
  // so a buyer, bidder or holder learns what is missing instead of sending a payment that silently bounces.
  const balQuote = useConfidentialBalance({ address: ADDR.cUSDC, account: address }, { enabled: permit.hasPermit });
  const balBase = useConfidentialBalance({ address: ADDR.cBTC, account: address }, { enabled: permit.hasPermit });
  const lacks = (need: bigint | undefined, have: bigint | undefined) =>
    permit.hasPermit && need !== undefined && have !== undefined && have < need;
  const shortPremium = lacks(premium, balQuote.data);
  const shortSale = saleOffered && lacks(salePrice, balQuote.data);

  /** Sealed bid: the encrypted amount goes to the contract with confidentialTransferAndCall. A bid under the
   *  secret reserve comes straight back from the token, and nobody, the writer included, can read it. */
  let bid: bigint | undefined;
  let bidIssue = '';
  if (bidAmount) {
    try {
      bid = parseUnits6(bidAmount);
      if (bid === 0n) bidIssue = 'Enter a bid above zero.';
    } catch (e) {
      bidIssue = errorMessage(e);
    }
  }
  const shortBid = lacks(bid, balQuote.data);
  const placeBid = () => {
    payAndCall('Place sealed bid (encrypted)', bid!, ACTION_BID).catch(() => {});
  };

  /** Fetch the KMS-signed winner address and let the contract verify it. */
  const revealPart = async (handle: Hex) => {
    const res = await signedProof('Revealing the winner', handle);
    const raw = String(res.clearValues[handle] ?? zeroAddress);
    const winner = isAddress(raw) ? getAddress(raw) : zeroAddress;
    await send(
      winner === zeroAddress ? 'Close auction: no winning bid' : `Award to ${shortAddr(winner)}`,
      'settleAuction',
      [id, winner, res.decryptionProof],
    );
  };
  const settleAuction = () => chain(() => revealPart(auction!.winner));
  /** Close bidding, then reveal. The winner's handle is only decryptable once bidding is closed. */
  const closeAndReveal = () =>
    chain(async () => {
      await send('Close bidding (1 of 2)', 'closeAuction', [id]);
      const closed = await readUntil(readOption, (x) => STATUS[x.status] === 'Awarding');
      if (STATUS[closed.status] === 'Awarding') await revealPart(((await read('getAuction')) as AuctionView).winner);
    });
  const exercise = () =>
    chain(async () => {
      await desk.approve(); // reads the live approval; asks the wallet only if one is missing
      await send('Exercise: swap both legs (type stays hidden)', 'exercise', [id]);
    });
  // What the holder delivers to exercise: QUOTE for a call, BASE for a put. The other leg is an encrypted zero.
  const exerciseCost = isCall === undefined ? undefined : (v(isCall ? o.payQuote : o.payBase) as bigint | undefined);
  const payUnit = isCall ? 'cUSDC' : 'cBTC';
  const shortExercise = lacks(exerciseCost, isCall ? balQuote.data : balBase.data);
  const typeTag =
    isCall === undefined ? (
      <span className="tag tag-cipher" title="Call or put is encrypted">
        ••••
      </span>
    ) : (
      <span className={`tag ${isCall ? '' : 'tag-ink'}`}>{isCall ? 'CALL' : 'PUT'}</span>
    );

  const exercised = v(o.exercised);
  const isPendingBuyer = same(o.pendingBuyer, address);
  /** What this row needs from the connected wallet, shown on the collapsed row so nobody has to open each one. */
  const saleAction =
    sale === 'Pending' && (isSeller || isSaleBuyer)
      ? expired
        ? 'refund'
        : 'confirm'
      : sale === 'Listed' && saleOffered && !expired && exercised === false
        ? 'buy'
        : undefined;
  const nextAction =
    saleAction ??
    (status === 'Open' && isWriter && !expired && funded === false
      ? 'cancel'
      : status === 'Open' && approved && !isWriter && !expired && funded !== false
        ? 'buy'
        : biddingOpen && invited && !isWriter && !hasBid && funded !== false
          ? 'bid'
          : status === 'Pending' && (isWriter || isPendingBuyer)
            ? 'confirm'
            : status === 'Active' && isHolder && !expired && (exercised === false || !permit.hasPermit)
              ? 'exercise'
              : status === 'Auction' && !biddingOpen && (isWriter || hasBid)
                ? 'close bidding'
                : status === 'Awarding' && (isWriter || hasBid)
                  ? 'reveal winner'
                  : auction?.settled && hasBid
                    ? 'withdraw bid'
                    : (status === 'Active' || status === 'Open') && expired && isWriter && exercised !== true
                      ? 'settle'
                      : status === 'Open' && isWriter && !expired && o.taker === zeroAddress && !auctioned && funded
                        ? 'find a buyer'
                        : undefined);
  const btc = useBtcPrice();
  const sizeClear = (v(o.size) ?? pub(o.size)) as bigint | undefined;
  const strikeClear = (v(o.strike) ?? pub(o.strike)) as bigint | undefined;
  const premiumClear = (v(o.premium) ?? pub(o.premium)) as bigint | undefined;
  const cost = boughtResale || saleOffered ? salePrice : seesPremium ? premiumClear : undefined;
  const terms =
    isCall !== undefined && sizeClear !== undefined && strikeClear !== undefined
      ? { isCall, size: sizeClear, strike: strikeClear, cost }
      : undefined;
  /** What exercising would make right now. */
  const worth = terms && btc ? exerciseValue(terms, btc.price) : undefined;
  const live = status === 'Active' && !expired && exercised !== true;
  /** Profit or loss if it were exercised now, for the wallet that holds, sells or wrote it. */
  const net =
    live && worth !== undefined && cost !== undefined && (isWriter || isHolder || isSeller)
      ? isWriter
        ? cost - worth
        : worth - cost
      : undefined;
  const netTag = net !== undefined && (
    <span className={`row-net ${net < 0n ? 'error' : 'ok-text'}`} title="Profit or loss if exercised now, before gas">
      {net < 0n ? '−' : '+'}
      {formatUnits6(net < 0n ? -net : net, 2)} now
    </span>
  );
  const lastCall = live && (isHolder || isSeller) && Number(o.expiry) - now < LAST_CALL;
  const losing = lastCall && worth !== undefined && worth > 0n;
  const urgent = losing || (!!nextAction && URGENT.includes(nextAction));
  useEffect(() => {
    onNeeds(id, urgent);
    return () => onNeeds(id, false);
  }, [id, urgent, onNeeds]);
  const roleTag = isWriter
    ? 'writer'
    : isHolder
      ? 'holder'
      : isSeller
        ? 'seller'
        : saleOffered
          ? 'for sale to you'
          : same(o.pendingBuyer, address)
            ? 'buyer'
            : approved
              ? 'offered to you'
              : hasBid
                ? 'bidder'
                : invited && !auction?.settled
                  ? 'invited to bid'
                  : null;

  // Plain-language guidance: where the option is, whose move it is, and the deal from this wallet's side.
  const role: Role = isWriter
    ? 'writer'
    : isHolder || isSeller
      ? 'holder'
      : isPendingBuyer || approved || saleOffered
        ? 'buyer'
        : invited
          ? 'bidder'
          : 'viewer';
  const lostAuction = !!auction?.settled && hasBid && !isHolder;
  const saleText =
    status === 'Active' && exercised !== true
      ? saleLine({ sale, isSeller, isBuyer: isSaleBuyer, saleOffered, expired })
      : undefined;
  const now_ =
    saleText ??
    nowLine({
      status,
      expired,
      role,
      funded,
      hasTaker: o.taker !== zeroAddress,
      taker: o.taker,
      premiumShared: premiumViewers > 0n,
      biddingOpen,
      biddingEnd: auction?.biddingEnd,
      hasBid,
      lostAuction,
      auctionOver: !!auction?.settled,
      exercised: exercised as boolean | undefined,
      holder: o.holder,
      pendingBuyer: o.pendingBuyer,
      expiry: o.expiry,
    });
  // The deal is an offer to anyone but the two parties, so it stops being true once the option is sold or the auction ends.
  const offerOver =
    !isWriter &&
    !isHolder &&
    !isSeller &&
    !saleOffered &&
    (o.holder !== zeroAddress || (role === 'bidder' && !!auction?.settled));
  const deal =
    status !== 'Cancelled' && !offerOver && isCall !== undefined && sizeClear !== undefined && strikeClear !== undefined
      ? dealSentence({
          role,
          isCall,
          size: sizeClear,
          strike: strikeClear,
          premium: role === 'bidder' ? undefined : saleOffered ? salePrice : premiumClear,
          notional: (sizeClear * strikeClear) / 1_000_000n,
          expiry: o.expiry,
          taken: o.holder !== zeroAddress,
          paid: isPendingBuyer || isSaleBuyer,
        })
      : undefined;
  // Selling: a buyer the writer picks, or an auction. Showing anyone the premium rules the auction out for good,
  // because its reserve would no longer be secret.
  const selling = status === 'Open' && isWriter && !expired && funded !== false;
  const canAuction = selling && o.taker === zeroAddress && !auctioned && premiumViewers === 0n;
  const windows = WINDOWS.filter((w) => now + w.secs < Number(o.expiry));
  const windowPick = windows.find((w) => w.secs === windowSecs) ?? windows[windows.length - 1];
  const target = checkAddress(shareTo, [
    [address, 'This is your own wallet. Enter someone else’s.'],
    [isHolder ? o.writer : undefined, 'The writer can’t hold their own option. Pick another wallet.'],
    [ADDR.options, 'This is the options contract, not a wallet.'],
    // Sent there without a listing, an option has no seller on record and could never come back.
    [RESALE, 'This is the resale contract. Use “Sell this option” instead.'],
  ]);
  /** Send to the typed address, and clear the field once it worked. */
  const callTarget = (label: string, functionName: string) =>
    send(label, functionName, [id, target.address!])
      .then(() => setShareTo(''))
      .catch(() => {});
  const shieldMore = <a href="#wallet">Shield more in Wallet →</a>;
  const step = exercised === true ? 3 : lifecycleStep(status);
  const STEPS = [
    auctioned ? 'Auction' : 'Offered',
    'Paid',
    'Live',
    exercised === true ? 'Exercised' : status === 'Cancelled' ? 'Cancelled' : 'Closed',
  ];

  return (
    <div className={`book-row${open ? ' open' : ''}`}>
      <div className="book-cols" onClick={() => setOpen(!open)}>
        <div className="mono">{id.toString()}</div>
        <div>{typeTag}</div>
        <div>{enc(o.size, 'cBTC')}</div>
        <div>{enc(o.strike, 'cUSDC')}</div>
        <div>
          {seesPremium || pub(o.premium) !== undefined || !auctioned ? (
            <>
              {enc(o.premium, 'cUSDC')}
              {isWriter && (status === 'Auction' || status === 'Awarding') && (
                <span className="muted small"> reserve</span>
              )}
            </>
          ) : (
            <span className="muted">sealed bids</span>
          )}
          {netTag}
        </div>
        <div className="small">
          <span className="phone-only">{netTag}</span>
          {formatExpiry(o.expiry)}
          {expired && <span className="muted"> · expired</span>}
          {lastCall && <span className="last-call">expires within a day</span>}
        </div>
        <div className="stage-cell">
          <span
            className={`stage stage-${exercised === true ? 'settled' : status.toLowerCase()}`}
            title={`Contract status: ${status}`}
          >
            {exercised === true ? 'Exercised' : live && sale !== 'None' ? 'For sale' : (STAGE_LABEL[status] ?? status)}
          </span>
          {roleTag && <span className="role">{roleTag}</span>}
          {sellable && funded === false && (
            <span
              className="funded-tag bad"
              title="The writer's collateral did not move in full: this offer can never activate"
            >
              unfunded
            </span>
          )}
          {nextAction && <span className="next-action">→ {nextAction}</span>}
        </div>
        <button className="row-toggle" aria-expanded={open} aria-label={`Details of option ${id}`}>
          {open ? '−' : '+'}
        </button>
      </div>

      {open && (
        <div className="book-detail">
          <ol className="lifecycle" aria-label="Option lifecycle">
            {STEPS.map((label, i) => (
              <li key={label} className={i < step ? 'done' : i === step ? 'current' : ''}>
                {label}
              </li>
            ))}
          </ol>
          <div className="detail-main">
            {now_.text && (
              <p className={`now now-${now_.who}`}>
                <span className="now-who">
                  {now_.who === 'you'
                    ? 'Your move'
                    : now_.who === 'anyone'
                      ? 'Anyone can act'
                      : now_.who === 'waiting'
                        ? 'Waiting'
                        : 'Done'}
                </span>
                {now_.text}
              </p>
            )}
            {deal ? (
              <p className="deal">
                <span className="deal-label">The deal</span>
                {deal}
              </p>
            ) : (
              !canSeeTerms &&
              !disclosed && (
                <p className="deal muted">
                  <span className="deal-label">The deal</span>
                  Encrypted. Only the writer, the buyer and wallets they chose can read these terms.
                </p>
              )
            )}
            {losing && (
              <p className="now now-you">
                <span className="now-who">Last day</span>
                {isHolder
                  ? `Exercising now would make about ${formatUnits6(worth, 2)} cUSDC. If you do nothing before ${formatExpiry(o.expiry)}, that is lost.`
                  : `This is worth about ${formatUnits6(worth, 2)} cUSDC if exercised. If nobody buys it before ${formatExpiry(o.expiry)}, that is lost. Take it back to exercise it yourself.`}
              </p>
            )}
            {asking && (
              <div className="ask" role="alertdialog" aria-label="Please confirm">
                <p>{asking.text}</p>
                <button
                  className="btn btn-dark btn-sm"
                  autoFocus
                  onClick={() => {
                    setAsking(undefined);
                    asking.go();
                  }}
                >
                  {asking.yes}
                </button>
                <button className="btn btn-outline btn-sm" onClick={() => setAsking(undefined)}>
                  Go back
                </button>
              </div>
            )}
            <fieldset className="detail-actions" disabled={busy} hidden={!!asking}>
              {canSeeTerms && (!reveal || !permit.hasPermit) && (
                <button className="btn btn-outline btn-sm" onClick={doReveal} disabled={permit.isGranting}>
                  {permit.isGranting ? 'Sign in your wallet…' : 'Decrypt terms'}
                </button>
              )}
              {!!revealError && !permit.hasPermit && <span className="error small">{errorMessage(revealError)}</span>}
              {termsBehind ? (
                <span className="muted small">
                  Zama's test network is running behind, so the terms can't be read yet. Still trying; they appear here
                  by themselves.
                </span>
              ) : (
                // Without a permit nothing was tried for this wallet: an error here is left over from before a switch.
                reveal &&
                permit.hasPermit &&
                clear.error && (
                  <span className="small">
                    <span className="error">{errorMessage(clear.error)}</span>{' '}
                    <button className="btn-link" disabled={clear.isFetching} onClick={() => void clear.refetch()}>
                      {clear.isFetching ? 'Trying…' : 'Try again'}
                    </button>
                  </span>
                )
              )}

              {selling && (
                <div className={canAuction ? 'sell sell-two' : 'sell'}>
                  <div className="sell-card">
                    <strong>
                      {premiumViewers > 0n || o.taker !== zeroAddress ? 'Offer to another buyer' : 'Pick a buyer'}
                    </strong>
                    <p className="small">
                      They can read the terms and buy at{' '}
                      {premium === undefined ? 'your premium' : `${formatUnits6(premium)} cUSDC`}. First to pay gets it.
                    </p>
                    <AddressField label="Buyer's address" value={shareTo} issue={target.issue} onChange={setShareTo} />
                    <button
                      className="btn btn-dark btn-sm"
                      disabled={!target.address}
                      onClick={() =>
                        setAsking({
                          text: `${shortAddr(target.address)} will be able to read this offer's terms for good.${canAuction ? ' You also won’t be able to auction it afterwards.' : ''}`,
                          yes: 'Yes, offer it',
                          go: () => void callTarget(`Offer to ${shortAddr(target.address)}`, 'shareTerms'),
                        })
                      }
                    >
                      Offer to this buyer
                    </button>
                  </div>
                  {canAuction && (
                    <div className="sell-card">
                      <strong>Or run a sealed-bid auction</strong>
                      <p className="small">
                        Buyers you invite bid in secret. Your premium becomes the hidden minimum. You invite them after
                        it starts.
                      </p>
                      {windowPick ? (
                        <>
                          <div className="sell-window small">
                            Bidding stays open for
                            <div className="seg seg-sm">
                              {windows.map((w) => (
                                <button
                                  key={w.label}
                                  className={windowPick.secs === w.secs ? 'on' : ''}
                                  aria-pressed={windowPick.secs === w.secs}
                                  onClick={() => setWindowSecs(w.secs)}
                                >
                                  {w.label}
                                </button>
                              ))}
                            </div>
                          </div>
                          <button
                            className="btn btn-outline btn-sm"
                            onClick={() =>
                              call('Start sealed-bid auction', 'startAuction', [
                                id,
                                BigInt(Math.floor(now) + windowPick.secs),
                              ])
                            }
                          >
                            Start auction
                          </button>
                        </>
                      ) : (
                        <p className="small muted">This option expires too soon to auction.</p>
                      )}
                    </div>
                  )}
                </div>
              )}
              {biddingOpen && isWriter && (
                <div className="sell">
                  <div className="sell-card">
                    <strong>Invite bidders</strong>
                    <p className="small">They can read the option's terms, but not your minimum or anyone's bid.</p>
                    <AddressField label="Bidder's address" value={shareTo} issue={target.issue} onChange={setShareTo} />
                    <button
                      className="btn btn-dark btn-sm"
                      disabled={!target.address}
                      onClick={() => callTarget(`Invite ${shortAddr(target.address)} to bid`, 'shareTerms')}
                    >
                      Invite
                    </button>
                  </div>
                </div>
              )}
              {status === 'Open' && isWriter && !expired && (
                <button
                  className={`btn btn-sm ${funded === false ? 'btn-dark' : 'btn-outline'}`}
                  onClick={() =>
                    setAsking({
                      text: 'Cancel this offer? Your collateral comes back, and nobody can buy it any more.',
                      yes: 'Yes, cancel the offer',
                      go: () => void call('Cancel offer', 'cancelOffer', [id]),
                    })
                  }
                >
                  Cancel offer
                </button>
              )}
              {status === 'Auction' && auction && (
                <span className="tag">
                  {auction.bidders} sealed bid{auction.bidders === 1 ? '' : 's'} ·{' '}
                  {biddingOpen ? <Countdown until={auction.biddingEnd} /> : 'bidding closed'}
                </span>
              )}
              {biddingOpen && invited && !isWriter && !hasBid && funded !== false && (
                <>
                  <div className="input-wrap input-wrap-sm">
                    <input
                      className="input input-sm"
                      placeholder="your bid"
                      aria-label="Your bid in cUSDC"
                      inputMode="decimal"
                      value={bidAmount}
                      onChange={(e) => setBidAmount(e.target.value)}
                    />
                    <em>cUSDC</em>
                  </div>
                  <button
                    className="btn btn-dark btn-sm"
                    disabled={bid === undefined || !!bidIssue || shortBid}
                    onClick={placeBid}
                  >
                    Place sealed bid
                  </button>
                  {bidIssue && <span className="error small">{bidIssue}</span>}
                  {shortBid && (
                    <span className="error small">
                      You have {formatUnits6(balQuote.data)} cUSDC shielded. {shieldMore}
                    </span>
                  )}
                </>
              )}
              {hasBid && (status === 'Auction' || status === 'Awarding') && (
                <span className="tag">
                  your bid: {reveal && myBid !== undefined ? `${formatUnits6(myBid)} cUSDC` : 'sealed'}
                </span>
              )}
              {status === 'Auction' && !biddingOpen && (
                <button className="btn btn-dark btn-sm" onClick={closeAndReveal}>
                  Close bidding & reveal winner
                </button>
              )}
              {status === 'Awarding' && (
                <button className="btn btn-dark btn-sm" onClick={settleAuction}>
                  Reveal winner & settle
                </button>
              )}
              {auction?.settled && hasBid && (
                <button
                  className="btn btn-outline btn-sm"
                  onClick={() => call('Withdraw losing bid', 'withdrawBid', [id])}
                >
                  Withdraw bid
                </button>
              )}
              {status === 'Open' && approved && !isWriter && !expired && funded !== false && (
                <button
                  className="btn btn-dark btn-sm"
                  disabled={premium === undefined || shortPremium}
                  title={premium === undefined ? 'Decrypt the terms first' : undefined}
                  onClick={() => premium !== undefined && buy(premium)}
                >
                  Buy ·{' '}
                  {premium === undefined
                    ? permit.hasPermit
                      ? unlocking
                      : 'decrypt first'
                    : `${formatUnits6(premium)} cUSDC`}
                </button>
              )}
              {status === 'Open' && approved && !isWriter && !expired && shortPremium && (
                <span className="error small">
                  You have {formatUnits6(balQuote.data)} cUSDC shielded and need {formatUnits6(premium)}. {shieldMore}
                </span>
              )}
              {status === 'Pending' && (
                <button className="btn btn-dark btn-sm" onClick={confirm}>
                  Confirm purchase
                </button>
              )}
              {status === 'Active' && isHolder && exercised === true && (
                <span className="tag tag-green">exercised</span>
              )}
              {status === 'Active' && isHolder && !expired && exercised !== true && (
                <>
                  <button
                    className="btn btn-dark btn-sm"
                    disabled={exerciseCost === undefined || desk.isLoading || shortExercise}
                    title={exerciseCost === undefined ? 'Decrypt the terms first' : undefined}
                    onClick={exercise}
                  >
                    Exercise ·{' '}
                    {exerciseCost === undefined
                      ? permit.hasPermit
                        ? unlocking
                        : 'decrypt first'
                      : `${isCall ? 'pay' : 'deliver'} ${formatUnits6(exerciseCost)} ${payUnit}`}
                  </button>
                  {shortExercise && (
                    <span className="error small">
                      You have {formatUnits6(isCall ? balQuote.data : balBase.data)} {payUnit} shielded and need{' '}
                      {formatUnits6(exerciseCost)}. {shieldMore}
                    </span>
                  )}
                  {RESALE && (
                    <details className="why more-actions">
                      <summary>Sell this option before it expires</summary>
                      <div className="more-row">
                        <SellForm
                          writer={o.writer}
                          value={worth}
                          onSell={(price, buyer) =>
                            setAsking({
                              text: `Offer option #${id} to ${shortAddr(buyer)} for ${formatUnits6(price)} cUSDC? They will be able to read its terms for good. You can’t exercise it while it is for sale, but you can take it back until someone pays.`,
                              yes: 'Yes, offer it for sale',
                              go: () => void resale.sell(price, buyer),
                            })
                          }
                        />
                      </div>
                    </details>
                  )}
                  <details className="why more-actions">
                    <summary>Give this option to another wallet</summary>
                    <div className="more-row">
                      <AddressField
                        label="New holder's address"
                        value={shareTo}
                        issue={target.issue}
                        onChange={setShareTo}
                      />
                      <button
                        className="btn btn-outline btn-sm"
                        disabled={!target.address}
                        onClick={() =>
                          setAsking({
                            text: `Give option #${id} to ${target.address}? You get nothing in return and can’t undo it.`,
                            yes: 'Yes, transfer it',
                            go: () => void callTarget(`Transfer to ${shortAddr(target.address)}`, 'transferPosition'),
                          })
                        }
                      >
                        Transfer
                      </button>
                    </div>
                  </details>
                </>
              )}
              {sale === 'Listed' && isSeller && !expired && (
                <InviteForm writer={o.writer} onInvite={resale.invite} onWithdraw={resale.withdraw} />
              )}
              {sale === 'Listed' && saleOffered && !expired && exercised !== true && (
                <>
                  <button
                    className="btn btn-dark btn-sm"
                    disabled={salePrice === undefined || exercised === undefined || shortSale}
                    title={salePrice === undefined ? 'Decrypt the terms first' : undefined}
                    onClick={() => salePrice !== undefined && void resale.buy(salePrice)}
                  >
                    Buy ·{' '}
                    {salePrice === undefined
                      ? permit.hasPermit
                        ? unlocking
                        : 'decrypt first'
                      : `${formatUnits6(salePrice)} cUSDC`}
                  </button>
                  {shortSale && (
                    <span className="error small">
                      You have {formatUnits6(balQuote.data)} cUSDC shielded and need {formatUnits6(salePrice)}.{' '}
                      {shieldMore}
                    </span>
                  )}
                </>
              )}
              {sale === 'Listed' && saleOffered && exercised === true && (
                <span className="error small">This option was already exercised. It is worth nothing.</span>
              )}
              {sale === 'Pending' && listing && (
                <button
                  className="btn btn-dark btn-sm"
                  onClick={() => void (expired ? resale.refund() : resale.settle(listing))}
                >
                  {expired ? 'Refund the buyer' : 'Finish the sale'}
                </button>
              )}
              {live && (isHolder || isSeller) && (
                <button
                  className="btn btn-outline btn-sm"
                  title="A calendar file with alerts one day and one hour before. It does not mention the terms."
                  onClick={() => downloadReminder(id, o.expiry)}
                >
                  Remind me before it expires
                </button>
              )}
              {(status === 'Settled' || status === 'Cancelled') &&
                isParty &&
                !disclosed &&
                (consented ? (
                  <span className="tag">you agreed to publish · waiting for the other side</span>
                ) : (
                  <button
                    className="btn btn-outline btn-sm"
                    onClick={() =>
                      setAsking({
                        text: `Publish the type, size, strike and premium? ${o.holder === zeroAddress ? 'Everyone' : 'Once both sides agree, everyone'} can read them, for good.`,
                        yes: 'Yes, I agree',
                        go: () => void call('Agree to publish the terms', 'discloseTerms', [id]),
                      })
                    }
                  >
                    Make terms public
                  </button>
                ))}
              {disclosed && <span className="tag tag-green">terms are public</span>}
              {(status === 'Active' || status === 'Open') && expired && (
                <button
                  className="btn btn-outline btn-sm"
                  onClick={() => call('Settle: return collateral', 'settle', [id])}
                >
                  {exercised === true ? 'Close on-chain (optional)' : 'Settle & return collateral'}
                </button>
              )}
            </fieldset>
            {(status === 'Auction' ||
              status === 'Awarding' ||
              status === 'Pending' ||
              (status === 'Active' && isHolder) ||
              ((status === 'Settled' || status === 'Cancelled') && isParty && !disclosed) ||
              (status === 'Open' && isWriter && !expired && o.taker === zeroAddress && !auctioned)) && (
              <details className="why">
                <summary>How this step works, and what stays private</summary>
                {status === 'Open' && isWriter && !expired && o.taker === zeroAddress && !auctioned && (
                  <p className="muted small">
                    {premiumViewers === 0n
                      ? 'Pick a buyer and they see your premium, so it can no longer be a secret minimum. That is why an auction has to start before anyone is invited.'
                      : 'Someone can already read your premium, so this offer can no longer be auctioned: its minimum would not be secret. Offer it to more buyers, or cancel.'}
                  </p>
                )}
                {(status === 'Auction' || status === 'Awarding') && (
                  <p className="muted small">
                    Sealed-bid auction. Each bid is an encrypted transfer; the contract keeps the best bid, the
                    second-best bid and the leading bidder as ciphertexts, so nobody, the writer included, sees a bid.
                    The winner pays the second-highest bid, never below the writer's secret reserve. Only the winner's
                    address is ever decrypted. Losing bids are withdrawn after settlement.
                  </p>
                )}
                {status === 'Pending' && (
                  <p className="muted small">
                    The buyer's premium is in escrow. Confirming fetches one publicly decrypted bit (were premium and
                    collateral both funded?) with KMS signatures, which the contract verifies before activating or
                    refunding.
                  </p>
                )}
                {status === 'Active' && isHolder && (
                  <p className="muted small">
                    Exercise pulls both tokens from you, one of them an encrypted zero, so a call and a put look
                    identical on-chain. If you can't pay in full, everything is refunded in the same transaction, and
                    nobody watching can tell whether it succeeded.
                  </p>
                )}
                {(status === 'Settled' || status === 'Cancelled') && isParty && !disclosed && (
                  <p className="muted small">
                    Optional: once both sides agree, the type, size, strike and premium become publicly decryptable,
                    with a KMS proof anyone can verify. Useful for reporting or a public track record.
                  </p>
                )}
              </details>
            )}
            <TxStatus state={tx.state} />
          </div>
          <div className="detail-side">
            {terms &&
              !offerOver &&
              !expired &&
              exercised !== true &&
              status !== 'Settled' &&
              status !== 'Cancelled' && <ProfitView terms={terms} btc={btc} writer={isWriter} />}
            <div className="detail-meta mono small">
              <div>
                <span>writer</span> {shortAddr(o.writer)}
              </div>
              <div>
                <span>holder</span>{' '}
                {o.holder === zeroAddress
                  ? '—'
                  : sale !== 'None'
                    ? `${shortAddr(listing?.seller)} (selling)`
                    : shortAddr(o.holder)}
              </div>
              {o.holder === zeroAddress && (
                <div>
                  <span>buyer</span>{' '}
                  {o.pendingBuyer !== zeroAddress
                    ? shortAddr(o.pendingBuyer)
                    : o.taker === zeroAddress
                      ? 'not chosen yet'
                      : shortAddr(o.taker)}
                </div>
              )}
              {sellable && (
                <div>
                  <span>collateral</span>{' '}
                  {funded === undefined ? (
                    fundedCheck.isError ? (
                      <>
                        <span className={isNotReady(fundedCheck.error) ? 'muted' : 'error'}>
                          {isNotReady(fundedCheck.error) ? 'waiting for Zama’s network' : 'check failed'}
                        </span>{' '}
                        <button className="btn-link" onClick={retryFunded}>
                          retry
                        </button>
                      </>
                    ) : (
                      <span className="muted">checking…</span>
                    )
                  ) : funded ? (
                    <span className="ok-text" title="Public, and checked with a signed proof from Zama's key network">
                      locked in full ✓
                    </span>
                  ) : (
                    <span className="error">never arrived</span>
                  )}
                </div>
              )}
              {priceHandle && (
                <div>
                  <span>{boughtResale ? 'you paid' : 'asking price'}</span> {enc(priceHandle, 'cUSDC')}
                </div>
              )}
              <div>
                <span>exercise cost</span>{' '}
                {isCall === undefined ? enc(o.payQuote, '') : enc(isCall ? o.payQuote : o.payBase, payUnit)}
              </div>
              {isParty && (
                <>
                  <div>
                    <span>collateral left</span>{' '}
                    {isCall === undefined
                      ? enc(o.collateralBase, '')
                      : enc(isCall ? o.collateralBase : o.collateralQuote, isCall ? 'cBTC' : 'cUSDC')}
                  </div>
                  {o.holder !== zeroAddress && (
                    <div>
                      <span>exercised</span>{' '}
                      {reveal && exercised !== undefined ? (
                        exercised ? (
                          'yes'
                        ) : (
                          'no'
                        )
                      ) : (
                        <span className="muted">encrypted</span>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
