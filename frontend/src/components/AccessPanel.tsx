import {
  useDelegateDecryption,
  useDelegatedDecryptValues,
  useDelegationStatus,
  useRevokeDelegation,
} from '@zama-fhe/react-sdk';
import { useState } from 'react';
import { type Address, type Hex, isAddress, zeroAddress } from 'viem';
import { useAccount, useReadContract, useReadContracts } from 'wagmi';
import { ADDR, OBSERVER_ABI, OPTIONS_ABI } from '../lib/deployment';
import { errorMessage, formatUnits6, shortAddr } from '../lib/format';
import { useTx } from '../lib/useTx';
import { AddressField, checkAddress } from './AddressField';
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
        Let someone read your positions without making anything public. Access is enforced on-chain by Zama and can be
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

/** Wallets given access from this browser, so revoking never depends on having kept the address somewhere. */
function useSavedDelegates(owner?: Address) {
  const key = `quietstrike:delegates:${owner}`;
  const [saved, setSaved] = useState<Address[]>(() => {
    try {
      const list: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
      return Array.isArray(list) ? list.filter((x): x is Address => typeof x === 'string' && isAddress(x)) : [];
    } catch {
      return [];
    }
  });
  const save = (next: Address[]) => {
    setSaved(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      /* private browsing: remembered until the page closes */
    }
  };
  return {
    saved,
    add: (who: Address) => save([who, ...saved.filter((x) => x !== who)]),
    remove: (who: Address) => save(saved.filter((x) => x !== who)),
  };
}

function Delegate() {
  const { address } = useAccount();
  const tx = useTx();
  const [to, setTo] = useState('');
  const [days, setDays] = useState(30);
  const { address: delegate, issue } = checkAddress(to, [
    [address, 'This is your own wallet. You can already read everything.'],
  ]);
  const { saved, add, remove } = useSavedDelegates(address);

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
        `Give ${shortAddr(delegate)} access for ${days} days (3 confirmations)`,
        async () => {
          add(delegate!); // before the first transaction: a half-finished grant must stay easy to revoke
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
        `Revoke ${shortAddr(delegate)} (3 confirmations)`,
        async () => {
          for (const m of [r0, r1, r2]) await m.mutateAsync({ delegateAddress: delegate! });
          remove(delegate!);
          await status.refetch();
        },
        { refresh: true },
      )
      .catch(() => {});

  const active = status.data?.isActive;
  return (
    <div className="access-item">
      <div className="access-title">Give view access</div>
      <p className="muted small">
        Let an auditor or risk officer read your option terms and balances until a date you choose. They can't move
        funds.
      </p>
      <AddressField label="Auditor's address" value={to} issue={issue} onChange={setTo} />
      <fieldset className="access-row" disabled={tx.state.status === 'pending'}>
        <div className="seg">
          {[7, 30, 90].map((n) => (
            <button key={n} className={days === n ? 'on' : ''} onClick={() => setDays(n)}>
              {n}d
            </button>
          ))}
        </div>
        <button className="btn btn-dark btn-sm" disabled={!delegate} onClick={grant}>
          {active ? 'Extend access' : 'Give access'}
        </button>
        {active && (
          <button className="btn btn-outline btn-sm" onClick={revoke}>
            Revoke
          </button>
        )}
      </fieldset>
      {saved.length > 0 && (
        <div className="small muted">
          Given from this browser:{' '}
          {saved.map((who) => (
            <button key={who} className="btn-link mono saved" onClick={() => setTo(who)}>
              {shortAddr(who)}
            </button>
          ))}
        </div>
      )}
      {delegate && status.data && (
        <div className="mono small muted">
          {active
            ? `has access until ${new Date(Number(status.data.expiryTimestamp) * 1000).toLocaleDateString()}`
            : 'no access right now'}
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
  const { address: delegator, issue } = checkAddress(from);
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
      <div className="access-title">Read a book shared with you</div>
      <p className="muted small">If another wallet gave you access, enter its address to read its options here.</p>
      <AddressField
        label="Address of the wallet that gave you access"
        value={from}
        issue={issue}
        onChange={(v) => {
          setFrom(v);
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
              : delegator && reads.data
                ? 'No positions found'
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
  const { address: target, issue } = checkAddress(to);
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
        Name one wallet that can see your cBTC balance and every transfer in or out of it. Remove it any time.
      </p>
      <AddressField label="Observer's address" value={to} issue={issue} onChange={setTo} />
      <fieldset className="access-row" disabled={tx.state.status === 'pending'}>
        <button className="btn btn-dark btn-sm" disabled={!target} onClick={() => set(target!)}>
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
