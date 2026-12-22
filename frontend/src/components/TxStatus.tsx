import { IS_LOCAL } from '../lib/config';
import type { TxState } from '../lib/useTx';

export function TxStatus({ state }: { state: TxState }) {
  if (state.status === 'idle') return null;
  return (
    <div className={`tx tx-${state.status}`} role="status">
      <span className="tx-dot" />
      <span className="tx-label">{state.label}</span>
      {state.status === 'pending' && <span className="tx-hint">{state.hint ?? 'Working…'}</span>}
      {state.status === 'done' && <span>done</span>}
      {state.hash &&
        (IS_LOCAL ? (
          <span className="mono">{state.hash.slice(0, 10)}…</span>
        ) : (
          <a href={`https://testnet.bscscan.com/tx/${state.hash}`} target="_blank" rel="noreferrer">
            tx ↗
          </a>
        ))}
      {state.error && <span className="error">{state.error}</span>}
    </div>
  );
}
