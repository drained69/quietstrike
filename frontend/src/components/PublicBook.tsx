import type { Hex } from 'viem';
import { useReadContract, useReadContracts } from 'wagmi';
import { APP_CHAIN } from '../lib/config';
import { ADDR, OPTIONS_ABI } from '../lib/deployment';
import { formatExpiry } from '../lib/format';
import { STAGE_LABEL, STATUS } from '../lib/explain';

const LATEST = 5;
type Terms = { size: Hex; strike: Hex; premium: Hex; expiry: bigint; status: number };

const cipher = (h: Hex) => (
  <span className="cipher" title={h}>
    {h.slice(0, 6)}…{h.slice(-4)}
  </span>
);

/** The newest options exactly as an outsider sees them. Needs no wallet, so visitors can look before connecting. */
export function PublicBook() {
  const on = { address: ADDR.options, abi: OPTIONS_ABI, chainId: APP_CHAIN.id } as const;
  const count = useReadContract({ ...on, functionName: 'optionCount' });
  const n = Number((count.data as bigint | undefined) ?? 0n);
  const ids = Array.from({ length: Math.min(n, LATEST) }, (_, i) => BigInt(n - i));
  const reads = useReadContracts({
    contracts: ids.map((id) => ({ ...on, functionName: 'getOption', args: [id] })),
    query: { enabled: n > 0 },
  });
  if (!reads.data) return null;
  return (
    <div className="book public-book">
      <div className="book-head">
        <div>
          <h2 className="mono-title">Latest options</h2>
          <p className="muted small">
            Real options from the contract, as everyone else sees them. Only the people in a trade can read the numbers.
          </p>
        </div>
      </div>
      <div className="book-cols mono small muted">
        <div>#</div>
        <div>Type</div>
        <div>Size</div>
        <div>Strike</div>
        <div>Premium</div>
        <div>Expiry</div>
        <div>Stage</div>
        <div />
      </div>
      {ids.map((id, i) => {
        const o = reads.data[i]?.result as Terms | undefined;
        if (!o) return null;
        const status = STATUS[o.status] ?? 'None';
        // On-chain it stays live until someone settles it, but nobody can buy or exercise it any more.
        const ended = Number(o.expiry) * 1000 <= Date.now() && status !== 'Settled' && status !== 'Cancelled';
        return (
          <div className="book-row" key={id.toString()}>
            <div className="book-cols">
              <div className="mono">{id.toString()}</div>
              <div>
                <span className="tag tag-cipher">••••</span>
              </div>
              <div>{cipher(o.size)}</div>
              <div>{cipher(o.strike)}</div>
              <div>{cipher(o.premium)}</div>
              <div className="small">{formatExpiry(o.expiry)}</div>
              <div>
                <span className={`stage stage-${ended ? 'settled' : status.toLowerCase()}`}>
                  {ended ? 'Expired' : (STAGE_LABEL[status] ?? status)}
                </span>
              </div>
              <div />
            </div>
          </div>
        );
      })}
    </div>
  );
}
