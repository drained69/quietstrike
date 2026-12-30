import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { IS_LOCAL } from '../lib/config';
import { useEncryptionKey } from '../lib/useEncryptionKey';
import type { TxState } from '../lib/useTx';

/** How long a finished step stays in the corner. Errors stay until they are read. */
const TOAST_MS = 8_000;

function Line({ state }: { state: TxState }) {
  const keyReady = useEncryptionKey();
  const hint =
    state.encrypts && !keyReady
      ? 'Still downloading the encryption tools (about 8 MB). This can take a minute or two on a slow connection'
      : (state.hint ?? 'Working…');
  return (
    <>
      <span className="tx-dot" />
      <span className="tx-label">{state.label}</span>
      {state.status === 'pending' && <span className="tx-hint">{hint}</span>}
      {state.status === 'done' && <span className="tx-hint">✓ Done</span>}
      {state.hash &&
        (IS_LOCAL ? (
          <span className="mono">{state.hash.slice(0, 10)}…</span>
        ) : (
          <a href={`https://testnet.bscscan.com/tx/${state.hash}`} target="_blank" rel="noreferrer">
            tx ↗
          </a>
        ))}
      {state.error && <span className="error">{state.error}</span>}
    </>
  );
}

/**
 * Progress of the last action, next to the button that started it. If that spot is scrolled away or on another tab,
 * the same line follows the person as a toast, so a wallet prompt or an error is never missed.
 */
export function TxStatus({ state }: { state: TxState }) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(true);
  const [toast, setToast] = useState(false);
  const idle = state.status === 'idle';

  useEffect(() => {
    if (idle || !ref.current) return;
    const seen = new IntersectionObserver(([e]) => setVisible(e.isIntersecting));
    seen.observe(ref.current);
    return () => seen.disconnect();
  }, [idle]);

  // Only news makes a toast: a step in progress, or one that ended out of sight. Old results stay where they are.
  const wasVisible = useRef(true);
  wasVisible.current = visible;
  useEffect(() => {
    if (state.status !== 'done' && state.status !== 'error') return setToast(false);
    if (wasVisible.current) return;
    setToast(true);
    if (state.status === 'error') return;
    const t = setTimeout(() => setToast(false), TOAST_MS);
    return () => clearTimeout(t);
  }, [state]);
  useEffect(() => {
    if (visible) setToast(false);
  }, [visible]);

  if (idle) return null;

  const goBack = () => {
    const tab = ref.current?.closest<HTMLElement>('[data-tab]')?.dataset.tab;
    if (tab) window.location.hash = tab;
    setToast(false);
    setTimeout(() => ref.current?.scrollIntoView({ block: 'center' }), 100); // after the tab has opened
  };
  const corner = document.getElementById('toasts');
  return (
    <>
      <div ref={ref} className={`tx tx-${state.status}`} role="status">
        <Line state={state} />
      </div>
      {corner &&
        !visible &&
        (state.status === 'pending' || toast) &&
        createPortal(
          <div className={`toast tx-${state.status}`} role="status">
            <Line state={state} />
            <button className="btn-link" onClick={goBack}>
              Show
            </button>
            {state.status !== 'pending' && (
              <button className="toast-close" aria-label="Dismiss" onClick={() => setToast(false)}>
                ×
              </button>
            )}
          </div>,
          corner,
        )}
    </>
  );
}
