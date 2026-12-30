import { useEncrypt } from '@zama-fhe/react-sdk';
import { useState } from 'react';
import { type Address, type Hex, encodeAbiParameters } from 'viem';
import { useAccount, usePublicClient } from 'wagmi';
import { ADDR, OPTIONS_ABI, RESALE, RESALE_ABI } from '../lib/deployment';
import { errorMessage, formatUnits6, parseUnits6, shortAddr } from '../lib/format';
import { readUntil } from '../lib/poll';
import type { useTx } from '../lib/useTx';
import { AddressField, checkAddress } from './AddressField';

/** OptionResale.Status, in order. */
const SALE = ['None', 'Listed', 'Pending', 'Sold'] as const;

export type Listing = { seller: Address; buyer: Address; status: number; price: Hex; purchaseOk: Hex };
export const saleStatus = (l: Listing | undefined) => SALE[l?.status ?? 0] ?? 'None';

const MAX_U64 = 2n ** 64n - 1n;
const same = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

/** What the option row lends to its resale controls, so one row never runs two actions at once. */
type RowTools = {
  id: bigint;
  tx: ReturnType<typeof useTx>;
  chain: (parts: () => Promise<unknown>) => Promise<void>;
  /** Fetch a public value with its KMS signatures. */
  proof: (label: string, handle: Hex) => Promise<{ value: boolean; decryptionProof: Hex }>;
  /** Pay `amount` cUSDC to a contract with confidentialTransferAndCall. */
  pay: (label: string, to: Address, amount: bigint, data: Hex) => Promise<unknown>;
};

export function useResale({ id, tx, chain, proof, pay }: RowTools) {
  const { address } = useAccount();
  const client = usePublicClient();
  const encrypt = useEncrypt();

  const send = (label: string, functionName: string, args: readonly unknown[]) =>
    tx.send(label, { address: RESALE!, abi: RESALE_ABI, functionName, args });
  const readListing = () =>
    client!.readContract({
      address: RESALE!,
      abi: RESALE_ABI,
      functionName: 'getListing',
      args: [id],
    }) as Promise<Listing>;
  const readHolder = async () =>
    (
      (await client!.readContract({
        address: ADDR.options,
        abi: OPTIONS_ABI,
        functionName: 'getOption',
        args: [id],
      })) as { holder: Address }
    ).holder;

  /** Name the price, hand the option over, invite the buyer. In this order: the contract pays whoever listed it. */
  const sell = (price: bigint, buyer: Address) =>
    chain(async () => {
      const enc = await tx.run(
        'Encrypting your price',
        () =>
          encrypt.mutateAsync({
            values: [{ value: price, type: 'euint64' }],
            contractAddress: RESALE!,
            userAddress: address!,
          }),
        { encrypts: true },
      );
      await send('Set your price (1 of 3)', 'list', [id, enc.encryptedValues[0] as Hex, enc.inputProof as Hex]);
      // Never hand the option over before the contract has this wallet on record as its seller.
      const l = await readUntil(readListing, (x) => saleStatus(x) === 'Listed' && same(x.seller, address));
      if (saleStatus(l) !== 'Listed' || !same(l.seller, address)) {
        await tx.run('Checking your price arrived', () =>
          Promise.reject(new Error('The network has not caught up yet. Your option has not moved. Try again shortly.')),
        );
      }
      await tx.send('Put the option up for sale (2 of 3)', {
        address: ADDR.options,
        abi: OPTIONS_ABI,
        functionName: 'transferPosition',
        args: [id, RESALE!],
      });
      await readUntil(readHolder, (h) => same(h, RESALE));
      await send(`Invite ${shortAddr(buyer)} (3 of 3)`, 'invite', [id, buyer]);
    });

  const settlePart = async (purchaseOk: Hex) => {
    const { value, decryptionProof } = await proof('Checking the payment', purchaseOk);
    await send(value ? 'Finish the sale' : 'Payment refused: reopen the sale', 'settleSale', [
      id,
      value,
      decryptionProof,
    ]);
  };

  return {
    sell,
    invite: (buyer: Address) => send(`Invite ${shortAddr(buyer)}`, 'invite', [id, buyer]),
    withdraw: () => send('Stop selling', 'withdraw', [id]).catch(() => {}),
    refund: () => send('Refund the expired sale', 'refundExpired', [id]).catch(() => {}),
    settle: (l: Listing) => chain(() => settlePart(l.purchaseOk)),
    buy: (price: bigint) =>
      chain(async () => {
        await pay('Pay the seller’s price (1 of 2)', RESALE!, price, encodeAbiParameters([{ type: 'uint256' }], [id]));
        const l = await readUntil(readListing, (x) => saleStatus(x) === 'Pending');
        if (saleStatus(l) === 'Pending' && same(l.buyer, address)) await settlePart(l.purchaseOk);
      }),
  };
}

/** For the holder: name a price and a buyer. */
export function SellForm({
  writer,
  value,
  onSell,
}: {
  writer: Address;
  /** What exercising would make right now, if the BTC price is known. */
  value: bigint | undefined;
  onSell: (price: bigint, buyer: Address) => void;
}) {
  const { address } = useAccount();
  const [text, setText] = useState('');
  const [to, setTo] = useState('');
  const buyer = checkAddress(to, buyerRules(address, writer));
  let price: bigint | undefined;
  let issue = '';
  if (text) {
    try {
      price = parseUnits6(text);
      if (price === 0n) issue = 'Enter a price above zero.';
      else if (price > MAX_U64) issue = 'That price is too large.';
    } catch (e) {
      issue = errorMessage(e);
    }
  }
  const cheap = !issue && price !== undefined && value !== undefined && price < value;

  return (
    <div className="sell">
      <div className="sell-card">
        <strong>Sell this option</strong>
        <p className="small">
          Take your profit or cut your loss before expiry. Your price is encrypted. Payment and option swap together,
          and you can stop the sale until someone pays.
        </p>
        <div className="input-wrap">
          <input
            className="input"
            placeholder="your price"
            aria-label="Your price in cUSDC, for the whole option"
            inputMode="decimal"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <em>cUSDC</em>
        </div>
        {issue && <p className="error small">{issue}</p>}
        {cheap && (
          <p className="error small">Exercising now would make {formatUnits6(value, 2)} cUSDC, more than this price.</p>
        )}
        <AddressField label="Buyer's address" value={to} issue={buyer.issue} onChange={setTo} />
        <button
          className="btn btn-dark btn-sm"
          disabled={price === undefined || !!issue || !buyer.address}
          onClick={() => onSell(price!, buyer.address!)}
        >
          Offer it for sale
        </button>
      </div>
    </div>
  );
}

const buyerRules = (self: string | undefined, writer: string): [string | undefined, string][] => [
  [self, 'This is your own wallet. Enter someone else’s.'],
  [writer, 'The writer can’t hold their own option. Pick another wallet.'],
  [ADDR.options, 'This is the options contract, not a wallet.'],
  [RESALE, 'This is the resale contract, not a wallet.'],
];

/** For the seller, while the option is up for sale. */
export function InviteForm({
  writer,
  onInvite,
  onWithdraw,
}: {
  writer: Address;
  onInvite: (buyer: Address) => Promise<unknown>;
  onWithdraw: () => void;
}) {
  const { address } = useAccount();
  const [to, setTo] = useState('');
  const buyer = checkAddress(to, buyerRules(address, writer));
  return (
    <div className="sell">
      <div className="sell-card">
        <strong>Invite a buyer</strong>
        <p className="small">
          They can read your price and the option’s terms for good, and its original premium once they own it. First to
          pay gets it.
        </p>
        <AddressField label="Buyer's address" value={to} issue={buyer.issue} onChange={setTo} />
        <div className="sell-window">
          <button
            className="btn btn-dark btn-sm"
            disabled={!buyer.address}
            onClick={() =>
              void onInvite(buyer.address!)
                .then(() => setTo(''))
                .catch(() => {})
            }
          >
            Invite
          </button>
          <button className="btn btn-outline btn-sm" onClick={onWithdraw}>
            Stop selling and take it back
          </button>
        </div>
      </div>
    </div>
  );
}
