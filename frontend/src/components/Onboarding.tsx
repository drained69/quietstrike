import { useShield } from '@zama-fhe/react-sdk';
import { type ReactNode, useState } from 'react';
import { type Address, formatEther, parseUnits } from 'viem';
import { useAccount, useBalance, usePublicClient, useReadContract } from 'wagmi';
import { IS_LOCAL } from '../lib/config';
import {
  ADDR,
  DEMO_ABI,
  FAUCET_ABI,
  FAUCET_KIND,
  HANDLE_ABI,
  HAS_DEMO,
  MINT_ABI,
  OPTIONS_ABI,
  RESALE,
} from '../lib/deployment';
import { readUntil } from '../lib/poll';
import { useDeskApproval } from '../lib/useDeskApproval';
import { useTx } from '../lib/useTx';
import { usePermit } from './Desk';
import { TxStatus } from './TxStatus';

const FAUCET_URL = 'https://www.bnbchain.org/en/testnet-faucet';

/** What a first shield moves: enough to write a 0.1 cBTC call and pay a few premiums. */
const SHIELD_BTC = '1';
const SHIELD_USDC = '20000';

/** Joining an auction with less time than this left risks missing it: encrypting and sending a bid takes a while. */
const MIN_BID_SECS = 90;

const AUCTION_STATUS = 6; // ConfidentialOptions.Status.Auction
const isSet = (h: unknown) => !!h && !/^0x0+$/.test(h as string);

const min = (a: bigint, b: bigint) => (a < b ? a : b);

/**
 * The guided path through the desk. Before setup: get gas, then one button that runs the other four steps in
 * order. After setup: the three things a user can do next. `compact` is a one-line reminder for the other tabs,
 * shown only while setup is unfinished. `waiting` is how many options need this wallet to act.
 */
export function Onboarding({ compact, waiting }: { compact: boolean; waiting: number }) {
  const { address } = useAccount();
  const permit = usePermit();
  const tx = useTx();
  const client = usePublicClient();
  const [copied, setCopied] = useState(false);

  const gas = useBalance({ address, query: { refetchInterval: 15_000 } });
  const read = { abi: FAUCET_ABI, functionName: 'balanceOf', args: [address as Address] } as const;
  const btc = useReadContract({ ...read, address: ADDR.mBTC });
  const usdc = useReadContract({ ...read, address: ADDR.mUSDC });
  // Whether each token was ever shielded. Read from the ciphertext handle, so it needs no permit and stays true
  // after the balance is spent.
  const handle = { abi: HANDLE_ABI, functionName: 'confidentialBalanceOf', args: [address as Address] } as const;
  const cBtc = useReadContract({ ...handle, address: ADDR.cBTC });
  const cUsdc = useReadContract({ ...handle, address: ADDR.cUSDC });
  const desk = useDeskApproval(tx);
  const shieldBtc = useShield({ address: ADDR.cBTC });
  const shieldUsdc = useShield({ address: ADDR.cUSDC });

  const pubBtc = (btc.data as bigint | undefined) ?? 0n;
  const pubUsdc = (usdc.data as bigint | undefined) ?? 0n;
  const hasBtc = isSet(cBtc.data);
  const hasUsdc = isSet(cUsdc.data);
  const shielded = hasBtc && hasUsdc;

  const hasGas = (gas.data?.value ?? 0n) > 0n;
  const hasTokens = (pubBtc > 0n || hasBtc) && (pubUsdc > 0n || hasUsdc);
  const [settingUp, setSettingUp] = useState(false);
  const pending = tx.state.status === 'pending';
  const busy = pending || settingUp;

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

  const balances = async () => {
    const at = (address: Address) => client!.readContract({ ...read, address }) as Promise<bigint>;
    const [b, u] = await Promise.all([at(ADDR.mBTC), at(ADDR.mUSDC)]);
    return { b, u };
  };

  /** Everything after gas, in order, from one click. Each part does only what is missing, so after a declined prompt
   *  or an error the same button carries on from there. */
  const setUp = async () => {
    setSettingUp(true);
    try {
      let { b, u } = await balances();
      if (b === 0n && !hasBtc) await faucet(ADDR.mBTC, FAUCET_KIND.mBTC, 8, 'mBTC');
      if (u === 0n && !hasUsdc) await faucet(ADDR.mUSDC, FAUCET_KIND.mUSDC, 6, 'USDC');
      if (!permit.hasPermit) {
        await tx.run('Unlock your view (free signature)', permit.grant, {
          hint: 'Sign the message in your wallet',
          wallet: true,
        });
      }
      ({ b, u } = await readUntil(balances, (x) => (hasBtc || x.b > 0n) && (hasUsdc || x.u > 0n)));
      const wrap = (label: string, token: typeof shieldBtc, amount: bigint) =>
        tx.run(label, () => token.mutateAsync({ amount }), { refresh: true });
      if (!hasBtc) await wrap('Shield mBTC → cBTC', shieldBtc, min(b, parseUnits(SHIELD_BTC, 8)));
      if (!hasUsdc) await wrap('Shield USDC → cUSDC', shieldUsdc, min(u, parseUnits(SHIELD_USDC, 6)));
      await desk.approve();
    } catch {
      /* shown by TxStatus */
    } finally {
      setSettingUp(false);
    }
  };

  /** The demo maker adds you to its open auction. If that one is about to close, wait for it to end, so the request
   *  starts a fresh one instead of spending your 10-minute cooldown on an auction you cannot bid in. */
  const waitOutClosingAuction = async () => {
    const id = (await client!.readContract({
      address: ADDR.demo!,
      abi: DEMO_ABI,
      functionName: 'currentAuction',
    })) as bigint;
    if (id === 0n) return;
    const read = { address: ADDR.options, abi: OPTIONS_ABI, args: [id] } as const;
    const [o, a, block] = await Promise.all([
      client!.readContract({ ...read, functionName: 'getOption' }) as Promise<{ status: number }>,
      client!.readContract({ ...read, functionName: 'getAuction' }) as Promise<{ biddingEnd: bigint }>,
      client!.getBlock(),
    ]);
    const left = Number(a.biddingEnd - block.timestamp);
    if (o.status !== AUCTION_STATUS || left <= 0 || left >= MIN_BID_SECS) return;
    await tx.run(`An auction is closing. Yours starts in about ${left} seconds`, async () => {
      while ((await client!.getBlock()).timestamp < a.biddingEnd) await new Promise((r) => setTimeout(r, 2_000));
    });
  };

  /** Ask the on-chain demo maker for an option or an auction invite, then jump to the book. */
  const demo = (fn: 'requestOption' | 'requestAuction') => async () => {
    try {
      if (fn === 'requestAuction') await waitOutClosingAuction();
      await tx.send(fn === 'requestOption' ? 'Demo maker writes you a call' : 'Join the demo sealed-bid auction', {
        address: ADDR.demo!,
        abi: DEMO_ABI,
        functionName: fn,
      });
      window.location.hash = 'book';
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
    },
    {
      done: permit.hasPermit,
      title: 'Unlock your view',
      body: 'One free signature lets you read your encrypted balances and option terms. No gas.',
    },
    {
      done: shielded,
      title: 'Shield tokens',
      body: `Turn public tokens into confidential cBTC and cUSDC (up to ${SHIELD_BTC} mBTC and ${Number(SHIELD_USDC).toLocaleString('en-US')} USDC).`,
    },
    {
      done: desk.approved,
      title: 'Approve trading',
      body: 'Lets the contract escrow collateral and settle swaps. Needed on both tokens.',
    },
  ];

  const loading =
    gas.isLoading ||
    btc.isLoading ||
    usdc.isLoading ||
    cBtc.isLoading ||
    cUsdc.isLoading ||
    desk.isLoading ||
    permit.isLoading;
  if (loading) return compact ? null : <div className="onboarding muted small">Checking your wallet…</div>;
  const doneCount = steps.filter((s) => s.done).length;
  const next = steps.findIndex((s) => !s.done);

  if (compact) {
    if (next === -1) return null;
    return (
      <a className="setup-strip" href="#start">
        <span>
          <b>
            Setup {doneCount} of {steps.length}
          </b>{' '}
          · next: {steps[next].title.toLowerCase()}
        </span>
        <span>Continue →</span>
      </a>
    );
  }

  if (next === -1) {
    return (
      <div className="onboarding ready">
        <div className="onboarding-head">
          <h2 className="mono-title">You're set. What next?</h2>
          <a className="btn-link docs-link" href="/docs" target="_blank" rel="noreferrer">
            Read the docs
          </a>
        </div>
        {waiting > 0 && (
          <a className="setup-strip" href="#book">
            <span>
              <b>
                {waiting} option{waiting === 1 ? '' : 's'}
              </b>{' '}
              waiting for you
            </span>
            <span>Open →</span>
          </a>
        )}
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
              <button className="btn btn-dark btn-sm" disabled={pending} onClick={demo('requestOption')}>
                Get a demo call
              </button>
              <button className="btn btn-outline btn-sm" disabled={pending} onClick={demo('requestAuction')}>
                Join a demo auction
              </button>
            </span>
          </div>
        )}
        <div className="paths">
          <a className="path" href="#write">
            <strong>Write an option →</strong>
            <span className="small">
              Lock cBTC (call) or cUSDC (put) and set an encrypted strike and premium. Then offer it to a buyer you
              choose, or run a sealed-bid auction.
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
              {RESALE
                ? 'Follow your profit, exercise, or sell before expiry. Each row says what it needs from you.'
                : 'Follow your profit and exercise in time. Each row says what it needs from you.'}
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
        <h2 className="mono-title">Get set up</h2>
        <span className="muted small">
          {doneCount} of {steps.length} done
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
      {hasGas && (
        <div className="setup-go">
          <button className="btn btn-dark" disabled={busy} onClick={setUp}>
            {settingUp ? 'Setting up…' : doneCount > 1 ? 'Continue setup' : 'Set up everything'}
          </button>
          <span className="muted small">
            {settingUp
              ? 'Keep this page open and confirm each prompt in your wallet.'
              : 'One click runs the remaining steps. Your wallet asks you to confirm each one.'}
          </span>
        </div>
      )}
      <TxStatus state={tx.state} />
    </div>
  );
}
