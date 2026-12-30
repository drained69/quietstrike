import { UnshieldAlreadyFinalizedError } from '@zama-fhe/sdk';
import {
  useDecryptValues,
  useConfidentialBalance,
  useConfidentialIsOperator,
  useConfidentialSetOperator,
  useIsConfidentialTokenValid,
  usePendingUnshield,
  useResumeUnshield,
  useShield,
  useUnshield,
} from '@zama-fhe/react-sdk';
import { useState } from 'react';
import { type Address, formatUnits } from 'viem';
import { useAccount, useReadContract } from 'wagmi';
import { ADDR, FAUCET_ABI, FAUCET_KIND, MINT_ABI, OPTIONS_ABI } from '../lib/deployment';
import { type Hex } from 'viem';
import { errorMessage, formatUnits6, parseUnits6, isNotReady, whileNotReady } from '../lib/format';
import { useTx } from '../lib/useTx';
import { usePermit } from './Desk';
import { TxStatus } from './TxStatus';

const TOKENS = [
  {
    key: 'BTC',
    symbol: 'cBTC',
    underlying: 'mBTC',
    erc20: ADDR.mBTC,
    wrapper: ADDR.cBTC,
    decimals: 8,
    faucet: FAUCET_KIND.mBTC,
  },
  {
    key: 'USDC',
    symbol: 'cUSDC',
    underlying: 'USDC',
    erc20: ADDR.mUSDC,
    wrapper: ADDR.cUSDC,
    decimals: 6,
    faucet: FAUCET_KIND.mUSDC,
  },
] as const;

export function Wallet() {
  const permit = usePermit();
  return (
    <div className="panel">
      <div className="panel-head">
        <h2 className="mono-title">Confidential wallet</h2>
        {permit.hasPermit ? (
          <span className="head-actions">
            <span className="tag tag-green">unlocked</span>
            <button
              className="btn btn-outline btn-sm"
              title="Hide your balances: removes this browser's decryption key"
              disabled={permit.isLocking}
              onClick={() => void permit.lock().catch(() => {})}
            >
              Lock
            </button>
          </span>
        ) : (
          <button
            className="btn btn-dark btn-sm"
            disabled={permit.isGranting}
            onClick={() => void permit.grant().catch(() => {})}
          >
            {permit.isGranting ? 'Sign in wallet…' : 'Unlock balances'}
          </button>
        )}
      </div>
      <p className="muted small">
        Your balances are encrypted on-chain. A free signature unlocks them in this browser, for you only.
      </p>
      {permit.error && <p className="error small">{errorMessage(permit.error)}</p>}
      {TOKENS.map((t) => (
        <TokenRow key={t.key} token={t} hasPermit={permit.hasPermit} />
      ))}
      <Portfolio hasPermit={permit.hasPermit} />
    </div>
  );
}

const ZERO_HANDLE = /^0x0+$/;

/** Encrypted running totals the options contract keeps per address: collateral locked in options you wrote and
 *  collateral you can claim from options you hold. Only you (or a delegate) can decrypt them. */
function Portfolio({ hasPermit }: { hasPermit: boolean }) {
  const { address } = useAccount();
  const totals = useReadContract({
    address: ADDR.options,
    abi: OPTIONS_ABI,
    functionName: 'portfolioOf',
    args: [address as Address],
    query: { enabled: !!address, refetchInterval: 12_000 },
  });
  const handles = (totals.data as readonly Hex[] | undefined) ?? [];
  const live = handles.filter((h) => !ZERO_HANDLE.test(h));
  const clear = useDecryptValues(
    live.map((h) => ({ encryptedValue: h, contractAddress: ADDR.options })),
    { enabled: hasPermit && live.length > 0 },
  );
  const show = (i: number, unit: string) => {
    const h = handles[i];
    if (!h || ZERO_HANDLE.test(h)) return `0 ${unit}`;
    const x = clear.data?.[h] as bigint | undefined;
    return x === undefined ? '••••' : `${formatUnits6(x)} ${unit}`;
  };
  return (
    <div className="portfolio">
      <div className="portfolio-head">
        <span className="mono small">Positions</span>
        <span className="muted small">encrypted totals, for you and anyone you give access</span>
      </div>
      <div className="portfolio-grid">
        <div>
          <span className="muted small">Locked as writer</span>
          <strong>{show(0, 'cBTC')}</strong>
          <strong>{show(1, 'cUSDC')}</strong>
        </div>
        <div>
          <span className="muted small">Claimable as holder</span>
          <strong>{show(2, 'cBTC')}</strong>
          <strong>{show(3, 'cUSDC')}</strong>
        </div>
      </div>
    </div>
  );
}

function TokenRow({ token, hasPermit }: { token: (typeof TOKENS)[number]; hasPermit: boolean }) {
  const { address } = useAccount();
  const tx = useTx();
  const scale = 10n ** BigInt(token.decimals - 6);
  const [amount, setAmount] = useState('');
  const [mode, setMode] = useState<'shield' | 'unshield'>('shield');

  const balance = useConfidentialBalance(
    { address: token.wrapper, account: address },
    { enabled: hasPermit, refetchInterval: whileNotReady },
  );
  const publicBal = useReadContract({
    address: token.erc20,
    abi: FAUCET_ABI,
    functionName: 'balanceOf',
    args: [address as Address],
    query: { enabled: !!address },
  });
  const isOperator = useConfidentialIsOperator({
    address: token.wrapper,
    spender: ADDR.options,
    holder: address,
  });
  const setOperator = useConfidentialSetOperator(token.wrapper);
  const shield = useShield({ address: token.wrapper });
  const unshield = useUnshield(token.wrapper);
  const pendingUnshield = usePendingUnshield(token.wrapper);
  const resume = useResumeUnshield(token.wrapper);
  const listed = useIsConfidentialTokenValid({
    confidentialTokenAddress: token.wrapper,
  });

  const faucet = () =>
    (token.faucet === 'mint'
      ? tx.send(`Mint 100,000 ${token.underlying}`, {
          address: token.erc20,
          abi: MINT_ABI,
          functionName: 'mint',
          args: [address, 100_000n * 10n ** BigInt(token.decimals)],
        })
      : tx.send(`Faucet ${token.underlying}`, {
          address: token.erc20,
          abi: FAUCET_ABI,
          functionName: 'faucet',
        })
    ).catch(() => {});

  /** Zama's own service may finish the unshield before we do. The tokens are delivered either way: not an error. */
  const orDelivered = async (step: Promise<unknown>) => {
    try {
      await step;
    } catch (e) {
      if (!(e instanceof UnshieldAlreadyFinalizedError)) throw e;
    }
  };

  /** An unshield is two transactions with a public decryption in between; finish one that was interrupted. */
  const doResume = () =>
    tx
      .run(
        `Finish interrupted unshield of ${token.symbol}`,
        () => orDelivered(resume.mutateAsync({ unwrapTxHash: pendingUnshield.data! })),
        { refresh: true },
      )
      .catch(() => {});

  const doShield = () =>
    tx
      .run(
        `Shield ${amount} ${token.underlying} → ${token.symbol}`,
        async () => {
          await shield.mutateAsync({
            amount: parseUnits6(amount) * scale,
          });
          setAmount('');
          await publicBal.refetch();
        },
        { refresh: true },
      )
      .catch(() => {});

  const doUnshield = () =>
    tx
      .run(
        `Unshield ${amount} ${token.symbol} (decrypt + finalize)`,
        async () => {
          await orDelivered(unshield.mutateAsync({ amount: parseUnits6(amount) }));
          setAmount('');
          await publicBal.refetch();
        },
        { refresh: true, encrypts: true },
      )
      .catch(() => {});

  const approve = () =>
    tx
      .run(
        `Approve options contract on ${token.symbol}`,
        () =>
          setOperator.mutateAsync({
            operator: ADDR.options,
            until: Math.floor(Date.now() / 1000) + 30 * 86_400,
          }),
        { refresh: true },
      )
      .catch(() => {});

  const pub = publicBal.data as bigint | undefined;
  // Confidential tokens keep 6 decimals, so that is the most either direction can move.
  const have = mode === 'shield' ? (pub === undefined ? undefined : pub / scale) : hasPermit ? balance.data : undefined;
  const from = mode === 'shield' ? token.underlying : token.symbol;
  let units: bigint | undefined;
  let issue = '';
  if (amount) {
    try {
      units = parseUnits6(amount);
      if (units === 0n) issue = 'Enter an amount above zero.';
      else if (have !== undefined && units > have) issue = `You have ${formatUnits6(have)} ${from}.`;
    } catch (e) {
      issue = errorMessage(e);
    }
  }

  return (
    <div className="token-row">
      <div className="token-head">
        <div>
          <div className="token-symbol">
            {token.symbol}
            {listed.data ? (
              <span className="tag tag-green" title="Listed in Zama's ConfidentialTokenWrappersRegistry">
                Zama registry ✓
              </span>
            ) : (
              <span className="tag" title="Not in Zama's wrapper registry: a demo wrapper deployed with this app">
                demo wrapper
              </span>
            )}
            {isOperator.data && (
              <span
                className="tag"
                title="The options contract can move this token when you write or exercise an option"
              >
                trading approved ✓
              </span>
            )}
          </div>
          <div
            className="muted small mono"
            title="Plain ERC-20 balance, visible to everyone. Shield it to make it confidential."
          >
            wallet {pub === undefined ? '—' : Number(formatUnits(pub, token.decimals)).toLocaleString('en-US')}{' '}
            {token.underlying} · public
          </div>
        </div>
        <div className="token-balance">
          {!hasPermit ? (
            <span className="cipher" title="Encrypted. Sign the decryption permit to read it.">
              ••••••
            </span>
          ) : balance.isLoading ? (
            <span className="muted">decrypting…</span>
          ) : isNotReady(balance.error) ? (
            <span className="muted small" title={errorMessage(balance.error)}>
              updating…
            </span>
          ) : balance.error ? (
            <span className="small balance-error">
              <span className="error">{errorMessage(balance.error)}</span>{' '}
              <button className="btn-link" disabled={balance.isFetching} onClick={() => void balance.refetch()}>
                {balance.isFetching ? 'Trying…' : 'Try again'}
              </button>
            </span>
          ) : (
            <>
              {formatUnits6(balance.data)}
              <span className="token-unit">{token.symbol}</span>
            </>
          )}
        </div>
      </div>
      <fieldset className="token-actions" disabled={tx.state.status === 'pending'}>
        <div className="seg seg-sm">
          <button className={mode === 'shield' ? 'on' : ''} onClick={() => setMode('shield')}>
            Shield
          </button>
          <button className={mode === 'unshield' ? 'on' : ''} onClick={() => setMode('unshield')}>
            Unshield
          </button>
        </div>
        <div className="input-wrap amount">
          <input
            className="input input-sm"
            placeholder={`${from} amount`}
            aria-label={`${from} amount to ${mode}`}
            aria-invalid={!!issue}
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          {have !== undefined && have > 0n && (
            <button className="max" onClick={() => setAmount(formatUnits6(have).replace(/,/g, ''))}>
              Max
            </button>
          )}
        </div>
        <button
          className="btn btn-dark btn-sm"
          disabled={!units || !!issue}
          onClick={mode === 'shield' ? doShield : doUnshield}
        >
          {mode === 'shield' ? `Shield ${token.underlying}` : `Unshield ${token.symbol}`}
        </button>
        <button className="btn btn-outline btn-sm" onClick={faucet}>
          Get test {token.underlying}
        </button>
        {pendingUnshield.data && (
          <button className="btn btn-dark btn-sm" onClick={doResume}>
            Finish unshield
          </button>
        )}
        {!isOperator.data && (
          <button
            className="btn btn-outline btn-sm"
            onClick={approve}
            title="Needed on both tokens to write and to exercise: every option moves cBTC and cUSDC (one leg is an encrypted zero) so a call and a put look the same. Buying needs no approval."
          >
            Approve trading
          </button>
        )}
      </fieldset>
      <p className={`small ${issue ? 'error' : 'muted'}`}>
        {issue ||
          (mode === 'shield'
            ? `Turns public ${token.underlying} into ${token.symbol}, which only you can see.`
            : `Turns ${token.symbol} back into public ${token.underlying}. The amount becomes visible.`)}
      </p>
      <TxStatus state={tx.state} />
    </div>
  );
}
