# ADR-0198: A third-party Crypto replaces the active one only on the person's answer, and the old one stays installed and idle

- **Status:** proposed; extends [ADR-0168-accounts-crypto-and-address-lists-are-three-layers-over-the-integration-registry](ADR-0168-accounts-crypto-and-address-lists-are-three-layers-over-the-integration-registry.md), which made the Crypto and the Address list registry types with only the build's own as providers
- **Date:** 2026-11-03
- **Type:** security
- **Decided by:** AI recommendation; the owner's answers of 2026-10-27 apply: every Account and every installed integration follows its "Allow in private windows" switch, and the "Verified implementation" line rests on the grant record's one predicate

## Decision

A Crypto or an Address list a site offers is installed like any integration. The wallet reaches it through two standards only the browser calls,
`CRYPTO_RULES_0_2` and `ADDRESS_LIST_0_1`, over the integration channel, through proxies (`src/main/wallet/crypto-client.ts` and `integration-address-list.ts`) that stand where the Cryptos and lists the build installs stand, so the triage, the sign flow and the address views need no case for them.

- **The Crypto reads and checks its coin, and the address is its word** ([ADR-0288](ADR-0288-the-installed-crypto-reads-and-checks-a-request-and-core-does-not.md)). The browser draws what it read under its name,
  holds its request to the coin's key lists and payload types, and hands the Account the very bytes `read` was handed.
- **Exactly one answers a coin, and the person says which.** A Crypto added beside the active one is installed idle. Making it the default asks "Replace your
  Nostr support from Orivon Nostr with Test Nostr from <site>?", naming the site an added one came from, saying that it also writes what the signing sheet says and that
  Orivon does not check those words, and answered by a second press. After the press the change is refused when the Crypto would spell the address of any site already
  connected to the coin differently, or when a site's address cannot be compared (`src/main/wallet/crypto-address-check.ts`). The old Crypto stays installed and idle: it gets no calls, and
  routing for a coin reads the registry's active row, never an override naming a row since made idle. Going back to a Crypto the build installs asks nothing. The question is
  put after an install adds the item, and by Make default on an idle one; both go through `src/main/wallet/crypto-replace.ts`.
- **An install tests the Crypto before anything is written, with nobody's keys.** The published address vectors of the coin run through `addressFromKey`, with the host
  started over the pinned bundle with no network and no grant, and ended before the answer. No signature is tested. A failure is refused in words and writes nothing.
  A pass is kept in the grant record and shown as "Verified implementation"; the vectors are public, so a pass is not trust.
- **An Address list is a path template and nothing else.** It describes itself (`describe`): a derivation list is one template with exactly one `{i}`, which the
  browser fills in and derives through the person's Account and the coin's Crypto; the list never receives a key or an address. An install accepts the template only
  inside the coin's own key list and when no list the build offers can give a second site the same address (`templatesCollide`), so a list that meets another at a different index, or has no `{i}`, is refused; one equal
  to an existing template gives each group the same address it already has. What it described at install is kept in the grant record, and a list that later describes a
  different template is struck and no longer offered: a new template comes through an update, which tests it again. A fixed list is refused until a view shows its
  addresses, because it would carry the badge and do nothing.
- **A Crypto may be for any coin that has a file** (`src/standards/coins/coins.json`): `ETH_0_1`, `BTC_0_1` and `NOSTR_0_1`. An Address list may list those codes.
- **A private window follows the switch.** An installed Crypto or list is copied into the private session only when its "Allow in private windows" switch is on; a
  coin whose active Crypto is not copied is answered by the Crypto the build installs, which the private registry makes active.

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

- **Orivon decodes the facts from the bytes and compares the address with its own copy.** Rejected: core would hold a reader and a speller for every coin, and a fourth coin could not be installed.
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
- A Crypto that lies about what a request says is believed until somebody finds it.
- The Crypto is given the public keys of the sites only once the person answered Replace, and never while it is idle.

## Reversibility

- **Cost to reverse:** moderate. The proxies and the question are in the main process; the two standards are browser-only, so no app depends on them.
- **What would make us revisit:** a Crypto for a third coin whose requests the browser can decode, or a way for an installed Crypto to prove its address rules without being asked for each key.
