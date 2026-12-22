import {
  useDelegateDecryption,
  useDelegatedDecryptValues,
  useDelegationStatus,
  useRevokeDelegation,
} from '@zama-fhe/react-sdk';
import { useState } from 'react';
import { type Address, type Hex, getAddress, isAddress, zeroAddress } from 'viem';
import { useAccount, useReadContract, useReadContracts } from 'wagmi';
import { ADDR, OBSERVER_ABI, OPTIONS_ABI } from '../lib/deployment';
import { errorMessage, formatUnits6, shortAddr } from '../lib/format';
import { useTx } from '../lib/useTx';
import { TxStatus } from './TxStatus';

const DAY = 86_400_000;

/**
 * Institutional access controls, all enforced by Zama's ACL rather than by this app:
 * - User-decryption delegation: let a risk or compliance officer decrypt everything you can, in the context
 *   of the options desk and both tokens, until a date you choose. Revocable.
 * - Delegate view: if someone delegated to you, read their book.
 * - Observer (ERC7984ObserverAccess on cBTC): name an auditor who sees your cBTC balance and every transfer.
 */
export function AccessPanel() {
  return (
    <div className="panel access">
      <div className="panel-head">
        <h3 className="mono-title">Access & audit</h3>
        <span className="tag">Zama ACL</span>
      </div>
      <p className="muted small">
        Share read access without making anything public. Grants live in Zama's on-chain ACL and expire or can be
        revoked.
      </p>
      <div className="access-grid">
        <Delegate />
        <DelegateView />
        <Observer />
      </div>
    </div>
  );
}

/** The three contracts whose values a delegate needs to see a full book: terms, and both balances. */
const SCOPES: { label: string; address: Address }[] = [
  { label: 'option terms', address: ADDR.options },
  { label: 'cBTC balance', address: ADDR.cBTC },
  { label: 'cUSDC balance', address: ADDR.cUSDC },
];

function Delegate() {
  const { address } = useAccount();
  const tx = useTx();
  const [to, setTo] = useState('');
  const [days, setDays] = useState(30);
  const delegate = isAddress(to) ? getAddress(to) : undefined;

  const d0 = useDelegateDecryption(SCOPES[0].address);
  const d1 = useDelegateDecryption(SCOPES[1].address);
  const d2 = useDelegateDecryption(SCOPES[2].address);
  const r0 = useRevokeDelegation(SCOPES[0].address);
  const r1 = useRevokeDelegation(SCOPES[1].address);
  const r2 = useRevokeDelegation(SCOPES[2].address);
  const status = useDelegationStatus({
    contractAddress: delegate ? ADDR.options : undefined,
    delegatorAddress: address,
    delegateAddress: delegate,
  });

  const grant = () =>
    tx
      .run(
        `Delegate decryption to ${shortAddr(delegate)} for ${days} days (3 ACL transactions)`,
        async () => {
          const expirationDate = new Date(Date.now() + days * DAY);
          for (const m of [d0, d1, d2]) await m.mutateAsync({ delegateAddress: delegate!, expirationDate });
          await status.refetch();
        },
        { refresh: true },
      )
      .catch(() => {});

  const revoke = () =>
    tx
      .run(
        `Revoke ${shortAddr(delegate)}`,
        async () => {
          for (const m of [r0, r1, r2]) await m.mutateAsync({ delegateAddress: delegate! });
          await status.refetch();
        },
        { refresh: true },
      )
      .catch(() => {});

  const active = status.data?.isActive;
  return (
    <div className="access-item">
      <div className="access-title">Delegate view access</div>
      <p className="muted small">
        A risk officer or auditor can decrypt your option terms and balances, through Zama's ACL, until expiry.
      </p>
      <input
        className="input mono"
        placeholder="0x… delegate"
        value={to}
        onChange={(e) => setTo(e.target.value.trim())}
      />
      <fieldset className="access-row" disabled={tx.state.status === 'pending'}>
        <div className="seg">
          {[7, 30, 90].map((n) => (
            <button key={n} className={days === n ? 'on' : ''} onClick={() => setDays(n)}>
              {n}d
            </button>
          ))}
        </div>
        <button className="btn btn-dark btn-sm" disabled={!delegate || delegate === address} onClick={grant}>
          Delegate
        </button>
        {active && (
          <button className="btn btn-outline btn-sm" onClick={revoke}>
            Revoke
          </button>
        )}
      </fieldset>
      {delegate && status.data && (
        <div className="mono small muted">
          {active
            ? `active until ${new Date(Number(status.data.expiryTimestamp) * 1000).toLocaleDateString()}`
            : 'no active delegation'}
        </div>
      )}
      <TxStatus state={tx.state} />
    </div>
  );
}

type Terms = {
  size: Hex;
  strike: Hex;
  premium: Hex;
  writer: Address;
  holder: Address;
  isCall: Hex; // ebool
};

function DelegateView() {
  const [from, setFrom] = useState('');
  const delegator = isAddress(from) ? getAddress(from) : undefined;
  const decrypt = useDelegatedDecryptValues();

  const count = useReadContract({
    address: ADDR.options,
    abi: OPTIONS_ABI,
    functionName: 'optionCount',
  });
  const n = Number((count.data as bigint | undefined) ?? 0n);
  const ids = Array.from({ length: n }, (_, i) => BigInt(i + 1));
  const reads = useReadContracts({
    contracts: ids.map((id) => ({
      address: ADDR.options,
      abi: OPTIONS_ABI,
      functionName: 'getOption',
      args: [id],
    })),
    batchSize: 16_384,
    query: { enabled: !!delegator && n > 0 },
  });
  const book = ids
    .map((id, i) => ({ id, o: reads.data?.[i]?.result as Terms | undefined }))
    .filter((r): r is { id: bigint; o: Terms } => !!r.o && !!delegator)
    .filter((r) => r.o.writer === delegator || r.o.holder === delegator);

  const run = () =>
    decrypt.mutate({
      delegatorAddress: delegator!,
      encryptedInputs: book.flatMap(({ o }) =>
        [o.isCall, o.size, o.strike, o.premium].map((h) => ({
          encryptedValue: h,
          contractAddress: ADDR.options,
        })),
      ),
    });

  const val = (h: Hex) => decrypt.data?.[h] as bigint | undefined;
  const kind = (h: Hex) => {
    const x = decrypt.data?.[h] as unknown;
    if (x === undefined) return '••••'; // not decrypted yet, e.g. right after another address was typed
    return x === true || x === 1n || x === 'true' ? 'CALL' : 'PUT';
  };
  return (
    <div className="access-item">
      <div className="access-title">Read a book delegated to you</div>
      <p className="muted small">Decrypts another wallet's option terms with your own key, if they delegated to you.</p>
      <input
        className="input mono"
        placeholder="0x… delegator"
        value={from}
        onChange={(e) => {
          setFrom(e.target.value.trim());
          decrypt.reset(); // never show one wallet's result under another
        }}
      />
      <div className="access-row">
        <button
          className="btn btn-dark btn-sm"
          disabled={!delegator || book.length === 0 || decrypt.isPending}
          onClick={run}
        >
          {decrypt.isPending
            ? 'Decrypting…'
            : book.length
              ? `Decrypt ${book.length} position${book.length === 1 ? '' : 's'}`
              : 'Decrypt positions'}
        </button>
      </div>
      {decrypt.error && <div className="error small">{errorMessage(decrypt.error)}</div>}
      {decrypt.data && (
        <div className="mini-book mono small">
          {book.map(({ id, o }) => (
            <div key={id.toString()}>
              #{id.toString()} {kind(o.isCall)} {o.writer === delegator ? 'written' : 'held'} · size{' '}
              {formatUnits6(val(o.size))} · strike {formatUnits6(val(o.strike))} · premium{' '}
              {formatUnits6(val(o.premium))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Observer() {
  const { address } = useAccount();
  const tx = useTx();
  const [to, setTo] = useState('');
  const current = useReadContract({
    address: ADDR.cBTC,
    abi: OBSERVER_ABI,
    functionName: 'observer',
    args: [address as Address],
    query: { enabled: !!address },
  });
  const set = (who: Address) =>
    tx
      .send(who === zeroAddress ? 'Remove cBTC observer' : `Set cBTC observer ${shortAddr(who)}`, {
        address: ADDR.cBTC,
        abi: OBSERVER_ABI,
        functionName: 'setObserver',
        args: [address, who],
      })
      .catch(() => {});
  const obs = current.data as Address | undefined;
  return (
    <div className="access-item">
      <div className="access-title">cBTC observer</div>
      <p className="muted small">
        ERC-7984 observer access: one auditor sees your cBTC balance and every transfer in or out of it.
      </p>
      <input
        className="input mono"
        placeholder="0x… observer"
        value={to}
        onChange={(e) => setTo(e.target.value.trim())}
      />
      <fieldset className="access-row" disabled={tx.state.status === 'pending'}>
        <button className="btn btn-dark btn-sm" disabled={!isAddress(to)} onClick={() => set(getAddress(to))}>
          Set observer
        </button>
        {obs && obs !== zeroAddress && (
          <button className="btn btn-outline btn-sm" onClick={() => set(zeroAddress)}>
            Remove {shortAddr(obs)}
          </button>
        )}
      </fieldset>
      <TxStatus state={tx.state} />
    </div>
  );
}
