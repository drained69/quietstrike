import { useConfidentialBalance, useEncrypt } from '@zama-fhe/react-sdk';
import { useState } from 'react';
import { type Address, type Hex, zeroAddress } from 'viem';
import { useAccount } from 'wagmi';
import { ADDR, OPTIONS_ABI } from '../lib/deployment';
import { expiryChoices } from '../lib/expiries';
import { errorMessage, formatExpiry, formatUnits6, parseUnits6, shortAddr } from '../lib/format';
import { breakEven } from '../lib/profit';
import { useBtcPrice } from '../lib/useBtcPrice';
import { useDeskApproval } from '../lib/useDeskApproval';
import { useTx } from '../lib/useTx';
import { usePermit } from './Desk';
import { AddressField, checkAddress } from './AddressField';
import { TxStatus } from './TxStatus';
import { Term } from './Term';

/** The contract's range (MAX_SIZE, MAX_STRIKE). Outside it an offer is written but can never be funded, silently. */
const MAX_SIZE = 1_000_000n * 1_000_000n;
const MAX_STRIKE = 10_000_000n * 1_000_000n;
const MAX_U64 = 2n ** 64n - 1n;

export function WriteOption() {
  const { address } = useAccount();
  const encrypt = useEncrypt();
  const tx = useTx();

  const [isCall, setIsCall] = useState(true);
  const [size, setSize] = useState('0.1');
  const btc = useBtcPrice();
  // Until someone types a strike, suggest one about 10% out of the money, to the nearest 1,000.
  const [typedStrike, setStrike] = useState<string>();
  const strike =
    typedStrike ?? (btc ? String(Math.round((Number(btc.price) / 1e9) * (isCall ? 1.1 : 0.9)) * 1_000) : '55000');
  const [premium, setPremium] = useState('150');
  const [expiry, setExpiry] = useState('friday-0');
  const [taker, setTaker] = useState('');
  const [formError, setFormError] = useState('');
  const [working, setWorking] = useState(false); // stays on between the parts, when no transaction is pending

  // Both legs are always escrowed (one is an encrypted zero), so the desk needs operator access on both tokens.
  const desk = useDeskApproval(tx);

  // ERC-7984 moves an encrypted zero instead of reverting on a short balance, and an unfunded option can never be
  // sold. Check the shielded balance here so the writer finds out before spending a transaction.
  const permit = usePermit();
  const balBase = useConfidentialBalance({ address: ADDR.cBTC, account: address }, { enabled: permit.hasPermit });
  const balQuote = useConfidentialBalance({ address: ADDR.cUSDC, account: address }, { enabled: permit.hasPermit });

  let notional: bigint | undefined;
  try {
    notional = (parseUnits6(size) * parseUnits6(strike)) / 1_000_000n;
  } catch {
    notional = undefined;
  }

  let escrow: bigint | undefined;
  try {
    escrow = isCall ? parseUnits6(size) : notional;
  } catch {
    escrow = undefined;
  }
  // Only trust a balance this wallet can read right now: after Lock, the cached value is stale.
  const available = permit.hasPermit ? (isCall ? balBase.data : balQuote.data) : undefined;
  const short = escrow !== undefined && available !== undefined && escrow > available;

  const buyer = checkAddress(taker, [[address, 'This is your own wallet. Leave it empty to choose a buyer later.']]);
  const written = tx.state.status === 'done' && !!tx.state.label?.startsWith('Write');

  const nowSecs = () => Math.floor(Date.now() / 1000);
  const choices = expiryChoices(nowSecs());
  const pick = (from = choices) => from.find((x) => x.key === expiry) ?? from[2];
  const picked = pick();
  const termText = picked.dated
    ? `before ${formatExpiry(BigInt(picked.ts))}`
    : `within ${picked.key === 'hour' ? '1 hour' : '1 day'}`;
  const fmt = (x: string) => {
    try {
      return formatUnits6(parseUnits6(x || '0'));
    } catch {
      return x;
    }
  };
  const plain =
    notional === undefined
      ? 'Enter a size, strike and premium to see the deal.'
      : (isCall
          ? `You lock ${fmt(size)} cBTC and earn ${fmt(premium)} cUSDC when someone buys. If they exercise ${termText}, they pay you ${formatUnits6(notional)} cUSDC for it, a sale at ${fmt(strike)} per BTC. If not, your cBTC comes back.`
          : `You lock ${formatUnits6(notional)} cUSDC and earn ${fmt(premium)} cUSDC when someone buys. If they exercise ${termText}, you buy ${fmt(size)} cBTC from them at ${fmt(strike)} per BTC. If not, your cUSDC comes back.`) +
        (buyer.address
          ? ` It is offered to ${shortAddr(buyer.address)}.`
          : ' Nobody can buy it until you pick a buyer or start an auction.');

  // Where the strike sits against the market. A guide only: the contract never reads a price.
  let market = '';
  if (btc && notional !== undefined) {
    try {
      const k = parseUnits6(strike);
      const tenths = ((k - btc.price) * 1_000n) / btc.price;
      const gap = `${(Math.abs(Number(tenths)) / 10).toFixed(1)}% ${tenths < 0n ? 'below' : 'above'}`;
      const even = breakEven({ isCall, size: parseUnits6(size), strike: k, cost: parseUnits6(premium) });
      market =
        `BTC is about ${formatUnits6(btc.price, 0)} now, so this strike is ${gap} the market.` +
        (even === undefined ? '' : ` The buyer breaks even at ${formatUnits6(even, 0)}.`) +
        ((isCall ? k < btc.price : k > btc.price)
          ? ' Exercising would already pay off, before counting the premium.'
          : '');
    } catch {
      /* an unfinished number: nothing to compare yet */
    }
  }

  const submit = async () => {
    setFormError('');
    let s: bigint, k: bigint, p: bigint;
    try {
      s = parseUnits6(size);
      k = parseUnits6(strike);
      p = parseUnits6(premium);
    } catch (e) {
      return setFormError(errorMessage(e));
    }
    if (s === 0n || s > MAX_SIZE) return setFormError('Size must be above 0 and at most 1,000,000 cBTC.');
    if (k === 0n || k > MAX_STRIKE) return setFormError('Strike must be above 0 and at most 10,000,000 cUSDC.');
    if ((s * k) / 1_000_000n === 0n) return setFormError('Size times strike is too small. Raise one of them.');
    if (p > MAX_U64) return setFormError('That premium is too large.');
    if (buyer.issue) return setFormError('Fix the buyer’s address, or leave it empty.');

    setWorking(true);
    try {
      await desk.approve(); // reads the live approval; asks the wallet only if one is missing
      // 1. Encrypt all four terms in the browser, bound to this contract and this wallet, with one proof.
      //    Call vs put is an encrypted bool too: the chain never learns which one this is.
      const enc = await tx.run(
        'Encrypting type, size, strike, premium (FHE)',
        () =>
          encrypt.mutateAsync({
            values: [
              { value: isCall, type: 'ebool' },
              { value: s, type: 'euint64' },
              { value: k, type: 'euint64' },
              { value: p, type: 'euint64' },
            ],
            contractAddress: ADDR.options,
            userAddress: address as Address,
          }),
        { encrypts: true },
      );
      // 2. Submit ciphertext handles + proof. The contract escrows both legs; one of them is zero.
      const expiryTs = BigInt(pick(expiryChoices(nowSecs())).ts);
      await tx.send('Write option and escrow collateral (both legs)', {
        address: ADDR.options,
        abi: OPTIONS_ABI,
        functionName: 'writeOption',
        args: [
          expiryTs,
          buyer.address ?? zeroAddress,
          enc.encryptedValues[0] as Hex,
          enc.encryptedValues[1] as Hex,
          enc.encryptedValues[2] as Hex,
          enc.encryptedValues[3] as Hex,
          enc.inputProof as Hex,
        ],
      });
    } catch {
      /* shown by TxStatus */
    } finally {
      setWorking(false);
    }
  };

  return (
    <div className="panel" id="write">
      <div className="panel-head">
        <h3 className="mono-title">Write an option</h3>
        <div className="seg">
          <button className={isCall ? 'on' : ''} onClick={() => setIsCall(true)}>
            Covered call
          </button>
          <button className={!isCall ? 'on' : ''} onClick={() => setIsCall(false)}>
            Cash-secured put
          </button>
        </div>
      </div>
      <p className="muted small">
        {isCall
          ? 'You lock cBTC. The holder may buy it at the strike, paying cUSDC.'
          : 'You lock cUSDC at the strike. The holder may sell you cBTC for it.'}{' '}
        Type, size, strike and premium are encrypted before they leave this page: the chain cannot tell a call from a
        put.
      </p>

      <div className="form-grid">
        <label>
          <span>
            <Term k="size">Size</Term>
          </span>
          <div className="input-wrap">
            <input className="input" value={size} onChange={(e) => setSize(e.target.value)} inputMode="decimal" />
            <em>cBTC</em>
          </div>
        </label>
        <label>
          <span>
            <Term k="strike" end>
              Strike
            </Term>
          </span>
          <div className="input-wrap">
            <input className="input" value={strike} onChange={(e) => setStrike(e.target.value)} inputMode="decimal" />
            <em>cUSDC / BTC</em>
          </div>
        </label>
        <label>
          <span>
            <Term k="premium">Premium</Term>
            {!taker && (
              <>
                {' · or '}
                <Term k="reserve">auction reserve</Term>
              </>
            )}
          </span>
          <div className="input-wrap">
            <input className="input" value={premium} onChange={(e) => setPremium(e.target.value)} inputMode="decimal" />
            <em>cUSDC</em>
          </div>
        </label>
        <div className="field" role="group" aria-label="Expires">
          <span>
            <Term k="expiry" end>
              Expires
            </Term>
          </span>
          <div className="seg seg-full">
            {choices.map((x) => (
              <button
                key={x.key}
                className={picked.key === x.key ? 'on' : ''}
                aria-pressed={picked.key === x.key}
                onClick={() => setExpiry(x.key)}
              >
                {x.label}
              </button>
            ))}
          </div>
        </div>
        <div className="field span-2">
          <span>Buyer&apos;s address (optional)</span>
          <AddressField label="Buyer's address, optional" value={taker} issue={buyer.issue} onChange={setTaker} />
          <p className="muted small">Leave empty to pick a buyer or run a sealed-bid auction after you write it.</p>
        </div>
      </div>

      <p className="muted small">
        {market} The dates are Fridays, 08:00 UTC. Expiry is public, so a common date keeps your option from standing
        out.
      </p>

      <p className="plain">
        <span className="deal-label">In plain words</span>
        {plain}
      </p>

      <div className="summary">
        <div>
          <span>You escrow</span>
          <strong>{isCall ? `${size || 0} cBTC` : `${formatUnits6(notional)} cUSDC`}</strong>
        </div>
        <div>
          <span>Exercise pays you</span>
          <strong>{isCall ? `${formatUnits6(notional)} cUSDC` : `${size || 0} cBTC`}</strong>
        </div>
        <div>
          <span>Visible on-chain</span>
          <strong>Not even the type</strong>
        </div>
      </div>

      <p className="muted small mono have">
        {!permit.hasPermit ? (
          <button
            className="btn-link"
            onClick={() =>
              void tx
                .run('Unlock your balance (free signature)', permit.grant, { hint: 'Sign the message in your wallet' })
                .catch(() => {})
            }
          >
            Unlock your balance to check you have enough
          </button>
        ) : available === undefined ? (
          'checking your shielded balance…'
        ) : (
          `you have ${formatUnits6(available)} ${isCall ? 'cBTC' : 'cUSDC'} shielded`
        )}
      </p>
      {short && (
        <p className="error small">
          Not enough shielded {isCall ? 'cBTC' : 'cUSDC'} for this escrow. <a href="#wallet">Shield more</a>, or lower
          the size{isCall ? '' : ' or strike'}. An unfunded option can never be sold.
        </p>
      )}
      {formError && <p className="error small">{formError}</p>}
      {desk.missing && (
        <p className="muted small">
          Your wallet will first ask you to let the options contract move your cBTC and cUSDC. Every option moves both
          tokens, one of them as an encrypted zero, so a call and a put look identical.
        </p>
      )}
      <TxStatus state={tx.state} />
      {written && (
        <a className="btn btn-dark btn-block" href="#book">
          {buyer.address ? 'See it in the option book →' : 'Next: pick a buyer or start an auction →'}
        </a>
      )}
      <button
        className={`btn btn-block ${written ? 'btn-outline' : 'btn-dark'}`}
        onClick={submit}
        disabled={working || tx.state.status === 'pending' || desk.isLoading || short}
      >
        {written ? 'Write another with these terms' : 'Encrypt & write option'}
      </button>
    </div>
  );
}
