# ADR-TBD: A third-party Crypto replaces the active one only on the person's answer, and the old one stays installed and idle

- **Status:** proposed; extends [ADR-TBD-accounts-crypto-and-address-lists-are-three-layers-over-the-integration-registry](ADR-TBD-accounts-crypto-and-address-lists-are-three-layers-over-the-integration-registry.md), which made the Crypto and the Address list registry types with only the build's own as providers
- **Date:** 2026-11-03
- **Type:** security
- **Decided by:** AI recommendation; the owner's answers of 2026-10-27 apply: every Account and every installed integration follows its "Allow in private windows" switch, and the "Verified implementation" line rests on the grant record's one predicate

## Decision

A Crypto or an Address list a site offers is installed like any integration. The wallet reaches it through two standards only the browser calls,
`CRYPTO_RULES_0_1` and `ADDRESS_LIST_0_1`, over the integration channel, through proxies (`src/main/wallet/integration-crypto.ts` and
`integration-address-list.ts`) that stand where the build's own Crypto and lists stand, so the triage, the sign flow and the address views need no case for them.

- **The Crypto answers a request and a result, nothing else.** `prepare` returns `{ request, carry }`; a reply with any other field is refused and counted against
  the Crypto. The request carries the scheme and the path the wallet sent (they come from the site's address choice), a payload type from the short list the
  coin allows (`src/wallet/sign-payloads/by-code.ts`; a digest type is on none of them), a payload within the signing bound and a chain or network word. The
  facts the person confirms are decoded from exactly those payload bytes by Orivon's own decoder of the coin, never taken from the Crypto. The result of `finish`
  is plain data, read by `src/wallet/plain-wire.ts`.
- **The address is the browser's.** For a key it can spell, the browser asks its own copy of the coin's rules first and asks the Crypto for the same key; an answer that
  differs is refused, counted, and answered as no address. A Crypto cannot give every site an address the coin does not spell, and it cannot make one site's address
  differ between the two.
- **Exactly one answers a coin, and the person says which.** A Crypto added beside the active one is installed idle. Making it the default asks "Replace your
  Nostr support from Orivon Nostr (built in) with Test Nostr?", answered by a second press, and is refused before the question when the Crypto would spell the
  address of any site already connected to the coin differently (`src/main/wallet/crypto-address-check.ts`). The old Crypto stays installed and idle: it gets no calls, and
  routing for a coin reads the registry's active row, never an override naming a row since made idle. Going back to the build's own Crypto asks nothing. The question is
  put after an install adds the item, and by Make default on an idle one; both go through `src/main/wallet/crypto-replace.ts`.
- **An install tests the Crypto before anything is written, with nobody's keys.** The vectors of `CRYPTO_RULES_0_1` and of the coin's own module run through the
  proxy the wallet will use, signed by a test Account that holds a published key (the S5-05..07 adapters), with the host started over the pinned bundle with no network
  and no grant, and ended before the answer. A failure is refused in words and writes nothing. A pass is kept in the grant record and read by one predicate
  (`isVerifiedImplementation`): every vector that ran passed and at least one expected a value. The row of the installed Crypto and the page of its detail show
  "Verified implementation" by that predicate, and a run that passed only refusal vectors still installs and says how many tests passed. The vectors are public, so a pass
  is not trust: every run-time check above stays on.
- **An Address list is a path template and nothing else.** It describes itself (`describe`): a derivation list is one template with exactly one `{i}`, which the
  browser fills in and derives through the person's Account and the coin's Crypto; the list never receives a key or an address. An install accepts the template only
  inside the coin's own key list and when no list the build offers can give a second site the same address (`templatesCollide`), so a list that meets another at a different index, or has no `{i}`, is refused; one equal
  to an existing template gives each group the same address it already has. What it described at install is kept in the grant record, and a list that later describes a
  different template is struck and no longer offered: a new template comes through an update, which tests it again. A fixed list is refused until a view shows its
  addresses, because it would carry the badge and do nothing.
- **Only the coins whose requests the browser can decode and test are installable.** An installed Crypto answers `ETH_0_1` and `NOSTR_0_1`; an install for another coin is
  refused with the list of those it can run. An Address list may list `ETH_0_1`, `BTC_0_1` and `NOSTR_0_1`.
- **A private window follows the switch.** An installed Crypto or list is copied into the private session only when its "Allow in private windows" switch is on; a
  coin whose active Crypto is not copied is answered by the build's own, which the private registry makes active.

### What a Crypto or an Address list may use

Both are logic integrations that hold keys or addresses, so they may use nothing that carries data out. The effect field of a function does not say that (every
function of a network code is `network`, reads included); where the arguments go does. Each official function has one verdict, kept in
`src/main/integrations/reach-tables.ts` and checked by a unit test over `src/standards/official/` that fails on a function the table leaves out:

| Verdict | Meaning | Functions |
|---|---|---|
| `free` | The arguments stay with the provider the person ordered | every function of ACCOUNT_0_1, ADDRESS_LIST_0_1, CRYPTO_RULES_0_1, CRYPTO_ACCESS_0_1, BTC_0_1, ETH_0_1, NOSTR_0_1, DATA_GATHERING_0_1, INTEGRATION_LIST_0_1, WIDGETS_0_1, WEB3_SCORE_0_1 and the price and THORNODE codes; BOLTZ_NET_0_1 pairs and swapStatus; BTC_NET_0_1 getUTXOs, getTransaction, getAddressHistory, estimateFees, getBlockHeight, getOutspend and addressActivity; ETH_NET_0_1 chainId, blockNumber, getBalance, getTransactionCount, getCode, getStorageAt, call, estimateGas, gasPrice, maxPriorityFeePerGas, feeHistory, getBlock, getTransaction, getTransactionReceipt, getLogs and getProof; PASSWORD_0_1 listForSite and reveal |
| `sends` | A read whose argument picks the party it reaches | NAMES_0_1 resolve, IPFS_0_1 get and stat, SWARM_0_1 get |
| `writes` | Puts data on a network | BOLTZ_NET_0_1 createSubmarine, BTC_NET_0_1 broadcastTransaction, ETH_NET_0_1 sendRawTransaction, IPFS_0_1 add, pin, unpin and pins, PASSWORD_0_1 save and remove |

The install refuses a Crypto or an Address list that uses a group with a `sends` or `writes` function, a code that is not Orivon's own, or a code the browser holds no
definition of, and names the group in the words of `CHANNEL_WORDS` when it does. `ETH_NET_0_1` stays free because the channel sets `ccipRead` to false on every call an
integration makes to it (`src/main/integration-host/channel.ts`), whatever the integration wrote: an off-chain lookup comes back as revert data the integration cannot follow,
so a contract cannot make a Crypto's read reach a gateway of its choosing. The channel is the one point where a page host's uses enter, so a Crypto in a page and an on-the-fly one share the rule.

## Context

A Crypto decides what the person is asked to sign for every site that uses its coin: it builds the request the Account signs. A hostile one can build a
harmful request, spell the wrong address so every site pays an attacker, or learn the public keys of every site and so link the addresses of sites the
person keeps apart. The facts the person reads in the sheet are the defence, and they only defend when they describe the bytes the Account hashes.
An Address list decides which key a site is given, and a template that meets another at a different index gives two sites one address.

## Alternatives considered

- **A Crypto that returns the facts with its request.** Rejected: the person would read the Crypto's description of what the Crypto built. The facts come from a decoder Orivon pins, run over the bytes handed to the Account.
- **Trust the Crypto's address and check its grammar only.** Rejected: a hostile Crypto answers an attacker's address that passes the grammar. The coin's rules are small and pure, so the browser asks its own copy and compares.
- **Replace on install, with Back to built-in as the remedy.** Rejected: the first request built by a new Crypto would already be signed under its rules. The person answers first.
- **A Crypto that stays active beside the new one, tried in order.** Rejected: "exactly one" is what makes a sheet's author known, and what lets a person judge a Crypto once.
- **Run the vectors with the person's Account.** Rejected: a Crypto under test would be asked to build requests the person's keys could sign. The test Account holds a published key, and the host has no grant and no route to the person's Account while it runs.
- **Judge a template by inequality with the build's lists.** Rejected: two templates that differ meet at an index (Ledger Live's `m/44'/60'/{i}'/0/0` and MetaMask's at 0). `templatesCollide` asks whether different indexes can reach one path.

## Reasoning

Every rule makes the browser the source of the one thing a person relies on: the facts of a sheet, the address of a site and the question of who answers a coin.
The Crypto supplies only bytes the Account can sign and a result built from the signature, and each of those is checked against something Orivon holds.

## Consequences

- A Crypto still sees every site's public keys and so can link the addresses of "separate address for this site". Installing one is a High row, and the question says what it decides.
- A pass at install proves the Crypto answers the public vectors, not that it will always answer as they do; the run-time checks stay on after "Verified implementation".
- With several lists or Accounts in use, one Account's used indexes have gaps, because the wallet counts once per coin; another wallet restoring the phrase may need a gap limit above 20.
- A Crypto for a coin other than `ETH_0_1` and `NOSTR_0_1` is refused. `BTC_0_1` has a decoder and conformance vectors, but building its request and the decoder context of each request are outside `CRYPTO_RULES_0_1`; a code that relies on a community decoder has no proxy path yet.
- The Crypto is given the public keys of the sites only once the person answered Replace, and never while it is idle.

## Reversibility

- **Cost to reverse:** moderate. The proxies and the question are in the main process; the two standards are browser-only, so no app depends on them.
- **What would make us revisit:** a Crypto for a third coin whose requests the browser can decode, or a way for an installed Crypto to prove its address rules without being asked for each key.
