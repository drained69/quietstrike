import { type Address, getAddress, isAddress } from 'viem';

/** Check a typed wallet address: the usable address, or what is wrong with it. An empty field is neither. */
export function checkAddress(value: string, blocked: [who: string | undefined, why: string][] = []) {
  if (!value) return {};
  if (!isAddress(value)) {
    return {
      issue: /^0x[0-9a-f]{40}$/i.test(value)
        ? 'One of the characters looks mistyped. Copy the address again.'
        : 'Not a full wallet address. It starts with 0x and has 42 characters.',
    };
  }
  const address: Address = getAddress(value);
  const hit = blocked.find(([who]) => who?.toLowerCase() === value.toLowerCase());
  return hit ? { issue: hit[1] } : { address };
}

/** A wallet-address input that says what is wrong, instead of only leaving its button greyed out. */
export function AddressField({
  value,
  onChange,
  label,
  issue,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  issue?: string;
}) {
  return (
    <div className="address-field">
      <input
        className="input mono"
        placeholder="0x…"
        aria-label={label}
        aria-invalid={!!issue}
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={(e) => onChange(e.target.value.trim())}
      />
      {issue && <p className="error small">{issue}</p>}
    </div>
  );
}
