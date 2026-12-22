import { useEffect, useState } from 'react';

/** Time left until a deadline, ticking every second on its own so the rest of the row does not re-render. */
export function Countdown({ until }: { until: bigint }) {
  const left = () => Math.max(0, Number(until) - Math.floor(Date.now() / 1000));
  const [secs, setSecs] = useState(left);
  useEffect(() => {
    const t = setInterval(() => setSecs(left()), 1_000);
    return () => clearInterval(t);
  }, [until]); // eslint-disable-line react-hooks/exhaustive-deps
  if (secs === 0) return <>closing now</>;
  const h = Math.floor(secs / 3_600);
  const m = Math.floor((secs % 3_600) / 60);
  return <>closes in {h > 0 ? `${h}h ${m}m` : `${m}:${String(secs % 60).padStart(2, '0')}`}</>;
}
