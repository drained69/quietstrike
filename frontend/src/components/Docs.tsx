import { type ReactNode, useEffect, useState } from 'react';
import { ADDR, HAS_DEMO, IS_DEPLOYED, RESALE } from '../lib/deployment';
import { GLOSSARY } from '../lib/explain';
import { PRIVACY_ROWS } from './Privacy';

const REPO = 'https://github.com/drained69/quietstrike';
const file = (path: string) => `${REPO}/blob/master/${path}`;

function Ext({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  );
}

function Table({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="doc-table">
      <table>
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (
                <td key={j}>{c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const CONTRACTS: [string, string | undefined, string][] = [
  ['ConfidentialOptions', ADDR.options, 'The protocol: escrow, sales, auctions, exercise, settlement'],
  ['OptionResale', RESALE, 'Add-on for selling a held option before it expires'],
  ['DemoMaker', ADDR.demo, 'Testnet market maker for the one-wallet demo'],
  ['cBTC', ADDR.cBTC, 'Confidential test BTC (ERC-7984)'],
  ['cUSDC', ADDR.cUSDC, "Zama's official confidential test USDC (ERC-7984)"],
  ['mBTC', ADDR.mBTC, 'Public test BTC behind cBTC'],
  ['USDC', ADDR.mUSDC, 'Public test USDC behind cUSDC'],
];

type Section = { id: string; title: string; body: ReactNode };

const GROUPS: { name: string; sections: Section[] }[] = [
  {
    name: 'Start here',
    sections: [
      {
        id: 'overview',
        title: 'What is Quietstrike?',
        body: (
          <>
            <p>
              Quietstrike is a market for confidential options on BNB Chain. Two people can trade a call or a put
              without anyone else learning the size, the strike, the premium, or even which of the two it is. Those
              terms are encrypted in your browser and stay encrypted on-chain, using fully homomorphic encryption (FHE)
              from Zama.
            </p>
            <ul>
              <li>
                <b>Fully collateralised.</b> The writer locks everything the option could pay out before anyone can buy
                it.
              </li>
              <li>
                <b>No price oracle.</b> Exercising swaps the real tokens at the strike. The app shows a BTC price as a
                guide, but no contract reads it.
              </li>
              <li>
                <b>No operator.</b> The options contract has no owner, no pause and no upgrade path.
              </li>
            </ul>
            <p className="doc-note">
              Quietstrike runs on BSC testnet with test tokens that have no value. It has been reviewed internally, not
              by an independent auditor.
            </p>
          </>
        ),
      },
      {
        id: 'quick-start',
        title: 'Quick start',
        body: (
          <>
            <p>You need a browser with MetaMask. Everything else is free and takes about five minutes.</p>
            <ol>
              <li>
                <a href="/app">Open the app</a> and select <b>Connect wallet</b>. If your wallet is on another network,
                select <b>Switch network</b>.
              </li>
              <li>
                On the <b>Start</b> tab, get free gas, then select <b>Set up everything</b>. Confirm each prompt in your
                wallet. If you decline one, <b>Continue setup</b> carries on from there.
              </li>
              {HAS_DEMO && (
                <li>
                  Select <b>Get a demo call</b>. An on-chain market maker writes a small option for you and the option
                  book opens.
                </li>
              )}
              <li>
                In the new option, select <b>Buy</b> and confirm the two wallet prompts. You now hold it.
              </li>
              <li>
                Select <b>Exercise</b> to do the swap, or leave it to expire.
                {HAS_DEMO &&
                  ' The demo strike is 100,000, so if BTC is below that, exercising loses money. With test tokens that is fine for practice.'}
              </li>
            </ol>
            <h3 className="docs-sub">What each setup step does</h3>
            <Table
              head={['Step', 'What happens', 'Cost']}
              rows={[
                ['Get gas', 'Opens the BNB Chain faucet, which sends you test BNB', 'Free'],
                ['Get test tokens', 'Gives you public test BTC and USDC', 'Gas'],
                ['Unlock your view', 'You sign a permit so this browser can decrypt your own data', 'Free signature'],
                ['Shield tokens', 'Turns public tokens into confidential cBTC and cUSDC', 'Gas'],
                ['Approve trading', 'Lets the options contract move your cBTC and cUSDC for 30 days', 'Gas'],
              ]}
            />
          </>
        ),
      },
      {
        id: 'options',
        title: 'Options in plain words',
        body: (
          <>
            <p>
              An option gives its holder the right, but not the obligation, to swap at a fixed price before a deadline.
              The writer is paid a premium for granting that right, and keeps it whatever happens.
            </p>
            <Table
              head={['Type', 'Writer locks', 'Holder can', 'Worth using if']}
              rows={[
                ['Covered call', 'cBTC', 'Buy the cBTC at the strike', 'BTC is above the strike'],
                ['Cash-secured put', 'cUSDC', 'Sell cBTC at the strike', 'BTC is below the strike'],
              ]}
            />
            <p>
              <b>Example.</b> Alice locks 0.1 cBTC and sells Bob a call with a strike of 55,000 for a premium of 150
              cUSDC. If BTC goes above 55,000, Bob can pay 5,500 cUSDC and take the cBTC. If not, Bob lets it expire and
              Alice keeps both the 150 cUSDC and her cBTC.
            </p>
          </>
        ),
      },
    ],
  },
  {
    name: 'Using the app',
    sections: [
      {
        id: 'write',
        title: 'Write an option',
        body: (
          <>
            <ol>
              <li>
                Open the <b>Write</b> tab and choose <b>Covered call</b> or <b>Cash-secured put</b>.
              </li>
              <li>
                Enter the size, strike and premium, then pick an expiry. The <b>In plain words</b> box says exactly what
                you are agreeing to.
              </li>
              <li>Enter a buyer&apos;s address, or leave it empty to decide later who may buy.</li>
              <li>
                Select <b>Encrypt &amp; write option</b> and confirm in your wallet. Your collateral is locked.
              </li>
            </ol>
            <p>
              You can cancel for as long as nobody has bought the option and no auction is running. The collateral comes
              straight back.
            </p>
          </>
        ),
      },
      {
        id: 'sell',
        title: 'Three ways to sell',
        body: (
          <>
            <Table
              head={['Method', 'How', 'Who sees your premium']}
              rows={[
                ['One buyer', 'Enter their address when you write', 'That buyer'],
                [
                  'Chosen buyers (RFQ)',
                  <>
                    Leave the buyer empty, then <b>Offer to this buyer</b> for each address. The first to pay gets it
                  </>,
                  'Everyone you share with',
                ],
                [
                  'Sealed-bid auction',
                  <>
                    Leave the buyer empty, <b>Start auction</b>, then <b>Invite</b> each bidder
                  </>,
                  'Nobody. It becomes your secret reserve',
                ],
              ]}
            />
            <p className="doc-note">
              Decide before you share. Once anyone can read your premium, that option can no longer be auctioned,
              because the reserve would not be secret.
            </p>
          </>
        ),
      },
      {
        id: 'buy',
        title: 'Buy an option',
        body: (
          <>
            <p>
              Options are offered to an address, so send yours to a writer. Their offer then appears in your{' '}
              <b>Option book</b> with its terms decrypted.
            </p>
            <ol>
              <li>
                Open the row and check that the collateral says <b>locked in full</b>. An unfunded offer can never
                activate.
              </li>
              <li>
                Select <b>Buy</b>. The first wallet prompt sends the premium into escrow.
              </li>
              <li>
                The second prompt confirms the purchase: the contract checks a signed proof that both sides paid, then
                makes the option yours. If either side fell short, you are refunded. If you skip this prompt, select{' '}
                <b>Confirm purchase</b> later.
              </li>
            </ol>
          </>
        ),
      },
      {
        id: 'auction',
        title: 'Sealed-bid auctions',
        body: (
          <>
            <p>
              Each invited bidder sends one encrypted bid. Nobody, the writer included, can read it. The highest bidder
              wins but pays the <b>second-highest bid</b>, or the reserve if that is higher. So the sensible bid is
              simply the most the option is worth to you.
            </p>
            <ol>
              <li>
                Open the auction in your book, enter an amount and select <b>Place sealed bid</b>. It is held in escrow.
                A bid below the reserve comes straight back.
              </li>
              <li>
                When the window ends, anyone can select <b>Close bidding &amp; reveal winner</b> and confirm two wallet
                prompts.
              </li>
              <li>The winner gets the option and is refunded the difference between their bid and the price.</li>
              <li>
                Everyone else selects <b>Withdraw bid</b> to get theirs back in full.
              </li>
            </ol>
            <p>If no bid meets the reserve, nobody wins and the offer reopens for the writer.</p>
          </>
        ),
      },
      {
        id: 'exercise',
        title: 'Exercise, transfer or let it expire',
        body: (
          <>
            <ul>
              <li>
                <b>Exercise</b> swaps the full amount at the strike, any time before expiry. If you cannot pay in full,
                everything is returned in the same transaction.
              </li>
              <li>
                <b>Transfer</b> moves the option to another wallet, which can then read and exercise it.
              </li>
              <li>
                <b>Let it expire</b> by doing nothing. You lose only the premium you paid.
              </li>
              <li>
                <b>Settle</b> returns unexercised collateral to the writer after expiry. Anyone can do it, for one
                option or a batch.
              </li>
            </ul>
            <p>
              The public stage stays <b>Live</b> after an exercise. That is deliberate: outsiders cannot tell whether
              you exercised.
            </p>
          </>
        ),
      },
      {
        id: 'profit',
        title: 'Profit, loss and reminders',
        body: (
          <>
            <p>
              Once you can read an option&apos;s terms, its row in the option book shows what it is worth: the
              break-even price, what exercising would make now, your profit or loss after what it cost, and the most you
              can gain or lose.
            </p>
            <ul>
              <li>
                The BTC price is Chainlink&apos;s feed on BSC testnet. It is a guide only: test tokens have no market
                price, and no contract reads it.
              </li>
              <li>The sums are done in your browser. Your strike and premium are not sent anywhere.</li>
              <li>
                <b>Remind me before it expires</b> saves a calendar file with alerts one day and one hour ahead. It
                names the option&apos;s number, never its terms.
              </li>
              <li>
                On its last day, an option that is worth something is counted on the <b>Option book</b> tab.
                Unexercised, that value is lost at expiry.
              </li>
            </ul>
          </>
        ),
      },
      ...(RESALE
        ? [
            {
              id: 'resale',
              title: 'Sell before expiry',
              body: (
                <>
                  <ol>
                    <li>
                      Open an option you hold and select <b>Sell this option before it expires</b>.
                    </li>
                    <li>Enter your price and a buyer&apos;s address. The price is encrypted.</li>
                    <li>
                      Confirm three transactions: set the price, put the option up for sale, invite the buyer. You can
                      invite more buyers after that.
                    </li>
                    <li>The buyer pays, and the option and the money change hands together.</li>
                  </ol>
                  <ul>
                    <li>
                      You can take the option back until someone pays. While it is for sale you cannot exercise it.
                    </li>
                    <li>
                      A payment is refused, and returned, if the amount is wrong or the option was already exercised.
                    </li>
                    <li>
                      Invited buyers can read the price and terms for good. Whoever buys it can also read the original
                      premium. You keep your own access to the terms.
                    </li>
                    <li>The writer of an option cannot buy it back.</li>
                    <li>It is public that the option was for sale, and between which wallets. The price is not.</li>
                  </ul>
                </>
              ),
            },
          ]
        : []),
      {
        id: 'wallet',
        title: 'Your confidential wallet',
        body: (
          <>
            <p>
              The <b>Wallet</b> tab shows your public and confidential balances, plus encrypted totals of what you have
              locked and what you can claim.
            </p>
            <ul>
              <li>
                <b>Shield</b> turns public tokens into confidential ones. <b>Unshield</b> turns them back. The amounts
                you shield and unshield are public; what you do in between is not.
              </li>
              <li>
                <b>Get test mBTC</b> and <b>Get test USDC</b> give you more test tokens. The mBTC faucet serves each
                wallet once an hour.
              </li>
              <li>
                <b>Lock</b> removes this browser&apos;s decryption key. Sign the permit again to see your data.
              </li>
            </ul>
          </>
        ),
      },
      {
        id: 'share-access',
        title: 'Give an auditor access',
        body: (
          <>
            <p>
              The <b>Access</b> tab lets someone else read your data without being able to move anything.
            </p>
            <ul>
              <li>
                <b>Give view access</b> lets one wallet read your option terms and balances for 7, 30 or 90 days. You
                can revoke it at any time.
              </li>
              <li>
                <b>Read a book shared with you</b> is the other side: enter the wallet that gave you access.
              </li>
              <li>
                <b>cBTC observer</b> lets one address see your cBTC balance and transfers.
              </li>
            </ul>
            <p>
              After an option closes, writer and holder can also both select <b>Make terms public</b> to publish them
              with a proof anyone can check. A writer can do this alone for an offer they cancelled.
            </p>
          </>
        ),
      },
    ],
  },
  {
    name: 'How it works',
    sections: [
      {
        id: 'privacy',
        title: 'What is private',
        body: (
          <>
            <Table head={['Value', 'On-chain form', 'Who can decrypt']} rows={PRIVACY_ROWS} />
            <h3 className="docs-sub">What stays public</h3>
            <p>
              Wallet addresses, including who is invited, the token pair, expiry, stage, the number of bids and the time
              of each transaction. Read access is also permanent once granted on an option: a former holder, an invited
              buyer or a bidder can still read the terms they were shown. Use a fresh address for each position if you
              need stronger separation.
            </p>
          </>
        ),
      },
      {
        id: 'zama',
        title: 'How Zama FHE is used',
        body: (
          <>
            <p>
              Hiding numbers is not enough. The contract also has to multiply size by strike, check payments and rank
              bids. FHE lets it do that on the encrypted values, without ever decrypting them.
            </p>
            <ol>
              <li>Your browser encrypts the terms and proves they are valid.</li>
              <li>The contract computes on the ciphertexts and records who may read each one.</li>
              <li>To read your own data, Zama&apos;s key management network re-encrypts it for your browser only.</li>
              <li>
                When the contract needs a public fact, such as “was this funded?”, the network signs that one answer and
                the contract verifies the signatures.
              </li>
            </ol>
            <p>
              Every write and exercise moves both tokens, one of them as an encrypted zero, so a call and a put look the
              same on-chain. The <Ext href={file('docs/ZAMA_INTEGRATION.md')}>integration notes</Ext> list every Zama
              feature used and where.
            </p>
          </>
        ),
      },
      {
        id: 'post-quantum',
        title: 'Post-quantum privacy',
        body: (
          <>
            <p>
              On-chain data is public forever, so someone could copy ciphertexts today and try to decrypt them once
              quantum computers are powerful enough. This is called “harvest now, decrypt later”.
            </p>
            <h3 className="docs-sub">Covered today</h3>
            <ul>
              <li>
                <b>Encrypted values.</b> Terms, bids, balances and the computations on them use Zama&apos;s TFHE. It is
                built on lattice problems, the same family as NIST&apos;s post-quantum standards, and is believed to
                resist quantum attacks.
              </li>
              <li>
                <b>Decryption.</b> The key is split between several parties, so no single one can decrypt alone. Zama
                lists this threshold protocol as post-quantum today. Upgrading the connections between its nodes is
                planned for Q1 2027.
              </li>
            </ul>
            <h3 className="docs-sub">Not covered yet</h3>
            <ul>
              <li>
                <b>Signatures.</b> Wallets, BNB Chain and the decryption results checked by the contract still use
                classical signatures. Upgrading those depends on Zama and on the chain.
              </li>
              <li>
                <b>Public data.</b> Addresses, the token pair, expiry, timing and any result that is deliberately
                revealed were never hidden.
              </li>
            </ul>
            <p>
              Source:{' '}
              <Ext href="https://www.zama.org/post/zama-post-quantum-roadmap">Zama&apos;s post-quantum roadmap</Ext>,
              December 2026.
            </p>
          </>
        ),
      },
      {
        id: 'security',
        title: 'Security',
        body: (
          <>
            <ul>
              <li>The contract only takes tokens from the wallet that sends the transaction.</li>
              <li>It records what actually arrived, never what was promised.</li>
              <li>Decryption results are checked on-chain, so a forged or reused proof is rejected.</li>
              <li>Quietstrike&apos;s own contracts have no admin key that could freeze or move your funds.</li>
              <li>The app simulates a contract call first, so one that would fail tells you why before you pay gas.</li>
            </ul>
            <p>
              The project&apos;s own review of the options contract found no Critical, High or Medium issues, and its
              four Low issues are fixed.{' '}
              {RESALE &&
                'A later review of the resale contract accepted three Low trade-offs, such as an invited buyer holding up a sale by paying the wrong amount. '}
              No independent auditor has checked the contracts. Read the{' '}
              <Ext href={file('docs/SECURITY_AUDIT.md')}>full review</Ext>, including the accepted trade-offs.
            </p>
          </>
        ),
      },
    ],
  },
  {
    name: 'Reference',
    sections: [
      {
        id: 'limits',
        title: 'Limits',
        body: (
          <Table
            head={['Item', 'Limit']}
            rows={[
              ['Option size', 'Above 0, up to 1,000,000 cBTC'],
              ['Strike', 'Above 0, up to 10,000,000 cUSDC per BTC'],
              [
                'Expiry in the app',
                '1 hour, 1 day, one of the next two weekly Fridays, or a month-end Friday (08:00 UTC)',
              ],
              ['Bidding window in the app', '10 minutes, 1 hour or 1 day, ending before the option expires'],
              ['Bids', 'One per wallet per auction'],
              ['Exercise', 'In full only'],
              ...(HAS_DEMO
                ? [
                    ['Demo call', '0.01 cBTC, strike 100,000, premium 5 cUSDC, open for 1 day'],
                    ['Demo auction', '5-minute window, reserve 2 cUSDC'],
                    ['Demo requests', 'One call and one auction per wallet every 10 minutes'],
                  ]
                : []),
            ]}
          />
        ),
      },
      {
        id: 'contracts',
        title: 'Contracts',
        body: (
          <>
            <p>
              Deployed on BSC testnet (chain ID 97). The{' '}
              <Ext href={file('contracts/contracts/ConfidentialOptions.sol')}>source code</Ext> is on GitHub.
            </p>
            {IS_DEPLOYED && (
              <Table
                head={['Contract', 'Address', 'Purpose']}
                rows={CONTRACTS.filter(([, a]) => a).map(([name, a, what]) => [
                  name,
                  <Ext key={name} href={`https://testnet.bscscan.com/address/${a}`}>
                    <code>{a}</code>
                  </Ext>,
                  what,
                ])}
              />
            )}
          </>
        ),
      },
      {
        id: 'troubleshooting',
        title: 'Troubleshooting',
        body: (
          <div className="faq">
            {[
              [
                'I see •••• or codes like 0x9f3a…e41c instead of numbers',
                'That is encrypted data. Sign the permit on the Start or Wallet tab. If it stays encrypted, this wallet was not given access to that option.',
              ],
              [
                'A button is greyed out',
                'Either a transaction is still running, or something is missing, such as gas or shielded tokens. The Start tab shows which setup step is next.',
              ],
              [
                'My wallet asks me to approve trading again',
                'Approvals last 30 days. When one runs out, the app asks for it again before you write or exercise.',
              ],
              [
                'My offer is marked “unfunded”',
                'You did not have enough shielded tokens when you wrote it. Cancel it to get back whatever moved, shield more, and write it again.',
              ],
              [
                'I bought an option but it still says “Confirming”',
                'Open it and select Confirm purchase. This second step checks that both sides paid. Anyone can do it.',
              ],
              [
                'I lost an auction. Where is my money?',
                'In escrow, waiting for you. Open the auction in your book and select Withdraw bid.',
              ],
              [
                'The demo buttons ask me to wait',
                'The demo maker serves each wallet once every 10 minutes for calls, and separately for auctions.',
              ],
              [
                'Decrypting takes a long time',
                'Decryption goes through Zama’s testnet relayer, which can be slow at times. Reload the page if it does not finish within a minute.',
              ],
            ].map(([q, a]) => (
              <details key={q}>
                <summary>{q}</summary>
                <p>{a}</p>
              </details>
            ))}
          </div>
        ),
      },
      {
        id: 'glossary',
        title: 'Glossary',
        body: (
          <dl className="glossary">
            {Object.entries(GLOSSARY).map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        ),
      },
      {
        id: 'developers',
        title: 'For developers',
        body: (
          <ul>
            <li>
              <Ext href={REPO}>GitHub repository</Ext>: contracts, tests and this app
            </li>
            <li>
              <Ext href={`${REPO}#local-development`}>Run it locally</Ext>, against the live contracts or fully offline
            </li>
            <li>
              <Ext href={file('docs/DEPLOY_BSC.md')}>Deployment guide</Ext> for BSC testnet
            </li>
            <li>
              <Ext href={file('docs/MAINNET.md')}>Path to mainnet</Ext>
            </li>
          </ul>
        ),
      },
    ],
  },
];

const IDS = GROUPS.flatMap((g) => g.sections.map((s) => s.id));

/** The section being read: the last one whose heading has passed under the header. */
function useActiveSection() {
  const [active, setActive] = useState(IDS[0]);
  useEffect(() => {
    const update = () => {
      const atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
      const passed = IDS.filter((id) => document.getElementById(id)!.getBoundingClientRect().top < 140);
      setActive(atEnd ? IDS[IDS.length - 1] : (passed[passed.length - 1] ?? IDS[0]));
    };
    update();
    window.addEventListener('scroll', update, { passive: true });
    return () => window.removeEventListener('scroll', update);
  }, []);
  return active;
}

function Contents({ active, onPick }: { active: string; onPick?: () => void }) {
  return (
    <nav aria-label="Documentation">
      {GROUPS.map((g) => (
        <div key={g.name} className="docs-group">
          <span>{g.name}</span>
          {g.sections.map((s) => (
            <a
              key={s.id}
              href={`#${s.id}`}
              className={s.id === active ? 'on' : ''}
              aria-current={s.id === active ? 'location' : undefined}
              onClick={onPick}
            >
              {s.title}
            </a>
          ))}
        </div>
      ))}
    </nav>
  );
}

export function Docs() {
  const active = useActiveSection();
  const [menu, setMenu] = useState(false);
  return (
    <div className="docs">
      <aside className="docs-side">
        <Contents active={active} />
      </aside>
      <details className="docs-menu" open={menu} onToggle={(e) => setMenu(e.currentTarget.open)}>
        <summary>Contents</summary>
        <Contents active={active} onPick={() => setMenu(false)} />
      </details>
      <article className="docs-body">
        <span className="chip">Documentation</span>
        <h1>Quietstrike docs</h1>
        <p className="lede left">
          How to trade confidential options: setting up, writing, buying and exercising, and what stays private.
        </p>
        <div className="docs-cta">
          <a className="btn btn-dark" href="/app">
            Launch app
          </a>
          <a className="btn btn-outline" href="#quick-start">
            Quick start
          </a>
        </div>
        {GROUPS.map((g) => (
          <div key={g.name}>
            <p className="docs-part">{g.name}</p>
            {g.sections.map((s) => (
              <section key={s.id} id={s.id}>
                <h2>
                  <a href={`#${s.id}`}>{s.title}</a>
                </h2>
                {s.body}
              </section>
            ))}
          </div>
        ))}
      </article>
    </div>
  );
}
