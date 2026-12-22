import {
  useConfidentialBalance,
  useConfidentialIsOperator,
  useConfidentialSetOperator,
  useShield,
} from '@zama-fhe/react-sdk';
import { type ReactNode, useState } from 'react';
import { type Address, formatEther, parseUnits } from 'viem';
import { useAccount, useBalance, useReadContract } from 'wagmi';
import { IS_LOCAL } from '../lib/config';
import { ADDR, DEMO_ABI, FAUCET_ABI, FAUCET_KIND, HAS_DEMO, MINT_ABI } from '../lib/deployment';
import { useTx } from '../lib/useTx';
import { usePermit } from './Desk';
import { TxStatus } from './TxStatus';

const FAUCET_URL = 'https://www.bnbchain.org/en/testnet-faucet';
const DISMISS_KEY = 'quietstrike:ready-dismissed';

/** What a first shield moves: enough to write a 0.1 cBTC call and pay a few premiums. */
const SHIELD_BTC = '1';
const SHIELD_USDC = '20000';

const min = (a: bigint, b: bigint) => (a < b ? a : b);

/**
 * The guided path through the desk. Before setup: five steps, each with its own button, in the order they must
 * happen. After setup: the three things a user can do next.
 */
export function Onboarding() {
  const { address } = useAccount();
  const permit = usePermit();
  const tx = useTx();
  const [copied, setCopied] = useState(false);
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(DISMISS_KEY) === '1');

  const gas = useBalance({ address, query: { refetchInterval: 15_000 } });
  const read = { abi: FAUCET_ABI, functionName: 'balanceOf', args: [address as Address] } as const;
  const btc = useReadContract({ ...read, address: ADDR.mBTC });
  const usdc = useReadContract({ ...read, address: ADDR.mUSDC });
  const cBtc = useConfidentialBalance({ address: ADDR.cBTC, account: address }, { enabled: permit.hasPermit });
  const cUsdc = useConfidentialBalance({ address: ADDR.cUSDC, account: address }, { enabled: permit.hasPermit });
  const opBtc = useConfidentialIsOperator({ address: ADDR.cBTC, spender: ADDR.options, holder: address });
  const opUsdc = useConfidentialIsOperator({ address: ADDR.cUSDC, spender: ADDR.options, holder: address });
  const shieldBtc = useShield({ address: ADDR.cBTC });
  const shieldUsdc = useShield({ address: ADDR.cUSDC });
  const setOpBtc = useConfidentialSetOperator(ADDR.cBTC);
  const setOpUsdc = useConfidentialSetOperator(ADDR.cUSDC);

  const pubBtc = (btc.data as bigint | undefined) ?? 0n;
  const pubUsdc = (usdc.data as bigint | undefined) ?? 0n;
  const shielded = (cBtc.data ?? 0n) > 0n || (cUsdc.data ?? 0n) > 0n;

  const hasGas = (gas.data?.value ?? 0n) > 0n;
  const hasTokens = pubBtc > 0n || pubUsdc > 0n || shielded;
  const approved = !!opBtc.data && !!opUsdc.data;
  const busy = tx.state.status === 'pending';

  const copy = async () => {
    await navigator.clipboard.writeText(address ?? '');
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const faucet = (erc20: Address, kind: 'faucet' | 'mint', decimals: number, label: string) =>
    kind === 'mint'
      ? tx.send(`Mint 100,000 ${label}`, {
          address: erc20,
          abi: MINT_ABI,
          functionName: 'mint',
          args: [address, 100_000n * 10n ** BigInt(decimals)],
        })
      : tx.send(`Faucet ${label}`, { address: erc20, abi: FAUCET_ABI, functionName: 'faucet' });

  const getTokens = async () => {
    try {
      await faucet(ADDR.mBTC, FAUCET_KIND.mBTC, 8, 'mBTC');
      await faucet(ADDR.mUSDC, FAUCET_KIND.mUSDC, 6, 'USDC');
    } catch {
      /* shown by TxStatus */
    }
  };

  const shield = async () => {
    try {
      const b = min(pubBtc, parseUnits(SHIELD_BTC, 8));
      const u = min(pubUsdc, parseUnits(SHIELD_USDC, 6));
      if (b > 0n) await tx.run('Shield mBTC → cBTC', () => shieldBtc.mutateAsync({ amount: b }), { refresh: true });
      if (u > 0n) await tx.run('Shield USDC → cUSDC', () => shieldUsdc.mutateAsync({ amount: u }), { refresh: true });
      await Promise.all([btc.refetch(), usdc.refetch()]);
    } catch {
      /* shown by TxStatus */
    }
  };

  const approve = async () => {
    const until = Math.floor(Date.now() / 1000) + 30 * 86_400;
    try {
      if (!opBtc.data)
        await tx.run('Approve the desk on cBTC', () => setOpBtc.mutateAsync({ operator: ADDR.options, until }), {
          refresh: true,
        });
      if (!opUsdc.data)
        await tx.run('Approve the desk on cUSDC', () => setOpUsdc.mutateAsync({ operator: ADDR.options, until }), {
          refresh: true,
        });
    } catch {
      /* shown by TxStatus */
    }
  };

  /** Ask the on-chain demo maker for an option or an auction invite, then jump to the book. */
  const demo = (fn: 'requestOption' | 'requestAuction') => async () => {
    try {
      await tx.send(fn === 'requestOption' ? 'Demo maker writes you a call' : 'Join the demo sealed-bid auction', {
        address: ADDR.demo!,
        abi: DEMO_ABI,
        functionName: fn,
      });
      document.getElementById('book')?.scrollIntoView({ behavior: 'smooth' });
    } catch {
      /* shown by TxStatus */
    }
  };

  const steps: { done: boolean; title: string; body: ReactNode; action?: ReactNode }[] = [
    {
      done: hasGas,
      title: 'Get gas',
      body: hasGas
        ? `${Number(formatEther(gas.data!.value)).toFixed(4)} tBNB`
        : IS_LOCAL
          ? 'Fund this account on the local node.'
          : 'Free tBNB pays for every transaction on BSC testnet.',
      action: !IS_LOCAL && (
        <span className="step-actions">
          <a className="btn btn-dark btn-sm" href={FAUCET_URL} target="_blank" rel="noreferrer">
            Open faucet ↗
          </a>
          <button className="btn btn-outline btn-sm" onClick={copy}>
            {copied ? 'Copied ✓' : 'Copy my address'}
          </button>
        </span>
      ),
    },
    {
      done: hasTokens,
      title: 'Get test tokens',
      body: 'Public test mBTC and USDC from the built-in faucets.',
      action: (
        <button className="btn btn-dark btn-sm" disabled={busy || !hasGas} onClick={getTokens}>
          Get test tokens
        </button>
      ),
    },
    {
      done: permit.hasPermit,
      title: 'Unlock your view',
      body: 'One free signature lets you read your encrypted balances and option terms. No gas.',
      action: (
        <button className="btn btn-dark btn-sm" disabled={permit.isGranting} onClick={() => permit.grant()}>
          {permit.isGranting ? 'Sign in wallet…' : 'Sign permit'}
        </button>
      ),
    },
    {
      done: shielded,
      title: 'Shield tokens',
      body: `Turn public tokens into confidential cBTC and cUSDC (up to ${SHIELD_BTC} mBTC and ${Number(SHIELD_USDC).toLocaleString('en-US')} USDC).`,
      action: (
        <button
          className="btn btn-dark btn-sm"
          disabled={busy || !permit.hasPermit || (pubBtc === 0n && pubUsdc === 0n)}
          onClick={shield}
        >
          Shield
        </button>
      ),
    },
    {
      done: approved,
      title: 'Approve the desk',
      body: 'Lets the contract escrow collateral and settle swaps. Needed on both tokens.',
      action: (
        <button className="btn btn-dark btn-sm" disabled={busy || !hasGas} onClick={approve}>
          Approve both
        </button>
      ),
    },
  ];

  const loading = gas.isLoading || opBtc.isLoading || opUsdc.isLoading || permit.isLoading;
  if (loading) return null;
  const doneCount = steps.filter((s) => s.done).length;
  const next = steps.findIndex((s) => !s.done);

  if (next === -1) {
    if (dismissed) return null;
    return (
      <div className="onboarding ready">
        <div className="onboarding-head">
          <h3 className="mono-title">You're set. What next?</h3>
          <button
            className="btn-link small muted"
            onClick={() => {
              localStorage.setItem(DISMISS_KEY, '1');
              setDismissed(true);
            }}
          >
            Hide
          </button>
        </div>
        {HAS_DEMO && (
          <div className="demo-strip">
            <div>
              <strong>Try it solo</strong>
              <span className="small">
                A demo market maker on-chain writes options for you, so you can trade without a second wallet. Demo
                terms are public; yours never are.
              </span>
            </div>
            <span className="step-actions">
              <button className="btn btn-dark btn-sm" disabled={busy} onClick={demo('requestOption')}>
                Get a demo call
              </button>
              <button className="btn btn-outline btn-sm" disabled={busy} onClick={demo('requestAuction')}>
                Join a demo auction
              </button>
            </span>
          </div>
        )}
        <div className="paths">
          <a className="path" href="#write">
            <strong>Write an option →</strong>
            <span className="small">
              Lock cBTC (call) or cUSDC (put) and set an encrypted strike and premium. Name a buyer, or leave it open
              for an RFQ or a sealed-bid auction.
            </span>
          </a>
          <div className="path">
            <strong>Trade with someone</strong>
            <span className="small">
              Options are offered to an address. Send yours to a writer; their offer then shows in the option book with
              a Buy or Bid button.
            </span>
            <button className="btn btn-outline btn-sm" onClick={copy}>
              {copied ? 'Copied ✓' : 'Copy my address'}
            </button>
          </div>
          <a className="path" href="#book">
            <strong>Manage positions →</strong>
            <span className="small">
              Each row in the book flags what it needs from you: buy, bid, confirm, exercise, settle, or withdraw a bid.
            </span>
          </a>
        </div>
        <TxStatus state={tx.state} />
      </div>
    );
  }

  return (
    <div className="onboarding">
      <div className="onboarding-head">
        <h3 className="mono-title">Get set up</h3>
        <span className="muted small">
          {doneCount} of {steps.length} done · about 2 minutes
        </span>
      </div>
      <div className="progress">
        <span style={{ width: `${(doneCount / steps.length) * 100}%` }} />
      </div>
      <ol className="steps">
        {steps.map((s, i) => (
          <li key={s.title} className={s.done ? 'step done' : i === next ? 'step current' : 'step'}>
            <span className="step-mark">{s.done ? '✓' : i + 1}</span>
            <div className="step-main">
              <div className="step-title">{s.title}</div>
              <div className="step-body small">{s.body}</div>
            </div>
            <div className="step-cta">{i === next && s.action}</div>
          </li>
        ))}
      </ol>
      <TxStatus state={tx.state} />
    </div>
  );
}
