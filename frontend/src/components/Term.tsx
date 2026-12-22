import type { ReactNode } from 'react';
import { GLOSSARY } from '../lib/explain';

/** A word with a plain-language definition on hover or tap (focus), for readers new to options. */
export function Term({
  k,
  children,
  end = false,
}: {
  k: keyof typeof GLOSSARY;
  children?: ReactNode;
  /** Open the tooltip leftwards, for terms near the right edge. */
  end?: boolean;
}) {
  return (
    <span
      className={end ? 'term term-end' : 'term'}
      tabIndex={0}
      data-tip={GLOSSARY[k]}
      aria-label={`${String(children ?? k)}: ${GLOSSARY[k]}`}
    >
      {children ?? k}
    </span>
  );
}
