# `src/packages/og/integration/`: the `.og` resolver

**What lives here.** The `NameResolver` ([`../resolution/`](../../../protocols/resolution)) for Linagee's `.og`
names, [`resolver.ts`](resolver.ts), and what it is made of:

| File | What it does |
|---|---|
| [`name.ts`](name.ts) | A `.og` host to its name (the registry label and the labels before it), the key and the node it is filed under; what is refused as `invalid-name` |
| [`pins.ts`](pins.ts) | The contracts, the one 2022 resolver implementation vouched for and its upgrade list, the child registrar codes read, the event topics, the text keys |
| [`chain.ts`](chain.ts) | The reads over an EIP-1193 provider: the newest verified block, `eth_call`, `eth_getLogs`, `eth_getStorageAt`, a transaction by hash |
| [`use-chain.ts`](use-chain.ts) | The same reads as one call's `use` makes them: state and the newest blocks' transactions asked `proof: 'only'`, the newest blocks' logs listed `'with'` and each held to a receipt asked `'only'`, older history `'with'` and a node's word |
| [`declaration.ts`](declaration.ts), [`host.ts`](host.ts), [`pages.ts`](pages.ts) | The `name-resolution` declaration (`.og`, `NAMES_0_1`, `uses` the Ethereum read code), the script that provides the code, and the icon |
| [`state.ts`](state.ts) | A name's registry, wrappers, resolvers and registrar state at one block, in `aggregate3` rounds of Multicall3 |
| [`og-logs.ts`](og-logs.ts) | The logs of the OG.LIMO wrapper, the OG Resolver and a child registrar, decoded for the freshness rule |
| [`freshness.ts`](freshness.ts) | The rule that decides which records count: pure, no network, no clock |
| [`registry-calls.ts`](registry-calls.ts) | What a transaction did to a name in the registry, read by selector |
| [`census.ts`](census.ts), [`census.json`](census.json) | What every name with a content record looked like at a checkpoint block (`names`, `wrapped`, `children`), and how an entry stands for the logs behind it |
| [`launcher.ts`](launcher.ts) | The turns the windows of one resolver take at its node, shared out between the calls that want them |
| [`tail.ts`](tail.ts) | The log scans between the checkpoint and the pinned block: the newest 8,000 blocks from the light client in windows of 1024, the older stretch from the servers in windows of 9,000, kept in memory, within the time the call has |
| [`guard.ts`](guard.ts) | Whether the resolver contract still runs the implementation this build was written against |
| [`lookup.ts`](lookup.ts) | One name, from reads to verdict to records |
| [`answer.ts`](answer.ts) | A counted record's value to a `ContentPointer` |

The descriptor (`descriptor.ts`, the `.og` top-level domain) is the shell's side of the same protocol; this
README is about the resolver.

**Not tied to Electron.** Durable. It runs in the Worker of its package's integration, but nothing here knows that.

**What it depends on.** [`../resolution/`](../../../protocols/resolution), the `Eip1193Provider` type of
[`../../../protocols/resolution/eth-net-selection.ts`](../../../protocols/resolution/eth-net-selection.ts), [`record-reading.ts`](../../../standards/record-reading.ts) (the one reading of
an address a record holds, in the spellings the record types' data gives: `readText`, `contentOf` and `writtenOf`), `viem` (ABI coding,
keccak-256, ENSIP-15 normalisation) and `multiformats` (CIDs).

**What it must never import.** `electron`, any `node:*` module, and every other `src/` directory. It is
given an EIP-1193 provider and owns neither the light client behind it nor any network access: the package's
page backs the provider with the Ethereum read code of the nodes the person ordered, so state is proven where a node proves it. It may be given a second provider, `servers`,
for older history that nothing proves (section What is proven and what is not).

**Owner stream.** `ens-ipfs`.

## What it answers

`resolve('alice.og')` returns one record per counted record, each read at the one block every read was made at
(`provenance.via: 'chain'`, never offchain), in this order: the 2022 resolver's text keys, the registry's `content` slot (or a sub-name's
registrar content), the OG Resolver's `contentHash`, its forward. A record that says what an earlier one says is left out.

### Which name is held by whom

The registry's owner of the last label before `.og` (the registry key) says which way applies:

| Owner of the key | Names | Holder | Records |
|---|---|---|---|
| An account | the name; no sub-names | the account | the 2022 resolver's keys, the slot |
| The 2022 ERC-721 wrapper | the name | its token's holder | the 2022 resolver's keys, the slot |
| The 2022 wrapper | one label before the name (`shop.alice.og`) | the parent's token holder | the content of the label in the child registrar the registry's `register` slot names |
| The OG.LIMO wrapper | the name and up to seven labels before it | `ownerOf(node)` of the full name | the OG Resolver's `contentHash` and `website.forward`, and for the name itself the slot |
| Nobody | none | none | none |

A child registrar is read only when its code is one this build knows (a minimal proxy to one implementation, or a standalone contract by
the hash of its code) and its `parent()` is the parent's key. The registry's `register(bytes32)` is what reads the slot.

### Records

| Record | Becomes |
|---|---|
| `content.ipfs`: `ipfs://<cid>`, `/ipfs/<cid>` or a bare CID, each with at most one trailing `/` | content of the record type `ipfs` |
| `content.ipfs`: `ipns://<libp2p key>` | a key of the record type `ipfs` |
| `content.ipfs`: `ipns://<dns name>` | `dnslink`, of the record type `ipfs` |
| `content.bzz`: 64 hexadecimal digits | content of the record type `bzz` |
| `content.bzz`: 128 hexadecimal digits (encrypted) | `unsupported`, named `bzz-encrypted` |
| the registry's `content` slot and a registrar's content, read as a sha2-256 digest of a dag-pb node | content of the record type `ipfs` |
| `contentHash`: `ipfs://<cid>`, `ipfs://ipfs/<cid>`, `/ipfs/<cid>`, a bare CID, `https://<cid>.ipfs.<host>/`, `https://<host>/ipfs/<cid>` (the CID is kept, never the host), or `ipns://`; a path after the CID gives no record | content or a key of the record type `ipfs` |
| `website.forward` (either resolver) | `unsupported`, named `https`, as `content.https`: opened from its server |
| `content.arw`, `content.magnet`, `content.ethfs`, `content.https`, `content.http`, `content.ddoc`, `contentcontract` | `unsupported`, named `arweave`, `magnet`, `ethfs`, `https`, `http`, `ddoc`, `web3` |

A value that is not a well-formed address of its kind is no record. The IPFS gatherer opens the first record it can
load, so a name with an IPFS record and an Arweave one opens the IPFS one; a name with only an `unsupported` record
fails as `unsupported`, saying which protocol. A name nobody holds, or whose records do not count, resolves to no
record (`not-found`).

A host is `invalid-name`, before any request, when it is no name: a single label that is not ENSIP-15 normal, over 32 bytes or
punycode (`xn--`); or, with labels before the name, any label outside `[a-z0-9]` and inner hyphens, over 63 bytes (the last, the registry
key, over 32), punycode, more than eight labels or 255 bytes in all.

**What is proven and what is not.** Proven, through the light client at the pinned block: every value a record counts
with (who holds the name, the wrappers' tokens and counters, the controller, each text record's value, the registry's `content` slot, the
registrar's content) and which contract code answers (the implementation slot, the registrar's code). An OG Resolver text of a name that
never changed hands (`generation(node)` equals `recordVersion(node)`) is its holder's by that state alone, with no log read. A log the light client returns from the newest 8,000 blocks
is checked against the receipts of its block. What decides which of the writes behind those values came last is read
from logs and transactions, in three stretches, and only the newest is proven:

| Stretch | From | Whose word |
|---|---|---|
| Up to the census block T | the bundled `census.json` | the bundle's, as for every release |
| T to 8,000 blocks before the newest | `OgResolverOptions.servers`: `eth_getLogs` and `eth_getTransactionByHash`, asked of the execution servers the light client uses | the servers': every log and transaction in it |
| The newest 8,000 blocks | the light client (`provider`) | a log it returns is proven; that a block holds none is the server's word, here and at any age, since no light client can prove absence |

The light client holds the hashes of the newest 8,191 blocks (about 27 hours) and can prove nothing older, so
without `servers` a name changed before them would be unavailable from the day after.

What a server that hides or invents history in the middle stretch can do, and what it cannot:

- It can make a previous holder's record count (an invented record write after the census for a name sold before it, or
  a hidden transfer), or make a fresh record not count.
- It can never make a name yield a value its current record does not store: every value is read from proven state, and
  a log counts only when it carries that value. The worst case is the rule ENS names have, that the current record
  counts, and never less; that is why a `.og` name keeps the Delivery level a proven `.eth` name gets.
- An invented `Upgraded` log makes the guard refuse `.og` names for the calls waiting on that read: a window that shows one is
  not kept, so the next call asks the servers again.
- History the light client proved earlier in a session is asked of the servers again once it ages out of the newest
  8,000 blocks. Known, and provisional with the rest.

*Provisional.* What would settle it: a proof of old block hashes (the beacon chain's `historical_summaries` commit to
every block root), a census refreshed at runtime from a signed source, the agreement of two servers, and a logs-bloom
check of the newest blocks (the proven header's bloom shows whether a block may hold a log of the name, so a lagging
node that has not seen a transfer yet is caught). [`DESIGN.md`](DESIGN.md) section Three stretches of history gives the reasoning. A host with no
`servers` to give leaves every read to the light client.

A call that cannot be answered safely or in time fails as `unavailable` in words, never in part: the resolver
contract runs other code than the one this build vouches for, a node's answer cannot be read, or the recent history
of the name could not be checked within `budgetMs` (30 s by default; a site's mount waits 45 s for the name and its
content together), or the servers kept limiting how fast they could be asked. What was read is kept for the resolver's
life, so a reload continues from the windows already read. The light client's own failures (`not-synced`, `unverifiable`) pass through unchanged.

## Design notes

**A record counts only when its holder could have written it, and the answer fails closed.** No contract here
says who wrote a record, so [`freshness.ts`](freshness.ts) reads the logs. Why, what the census is, what the
guard and the tail cost, and what is left out: [`DESIGN.md`](DESIGN.md). The decision:
[`ADR-0116`](../../../../docs/decisions/ADR-0116-a-og-name-opens-from-the-linagee-registry-with-only-records-its-holder-wrote.md).

**`census.json` is data, cut again at every release.** Its checkpoint block T is where the history the build trusts
ends and the servers' begins; the later the release, the more is read from the servers and the longer the first
lookup takes. [`census.ts`](census.ts) reads it and refuses a file of another format, and `guard.ts` refuses every answer
when its upgrade list is not the pinned one.

**The block is the newest the light client has verified**, as the ENS resolver reads, not a finalised one: the
execution servers prove state only for recent blocks. Windows of logs are kept only up to 64 blocks behind it.

## Checking it against mainnet

The unit tests read recorded chain data. `src/packages/og/e2e/e2e-og-domains-live.test.ts` is the one check against the real chain: with
`ORIVON_OG_LIVE=1` it opens names that hold IPFS records, a contract record, nothing, and names that are not one label under
`.og`, in a headless shell on the light client and the default Ethereum servers, and prints what each tab showed and how long
it took. It is not part of any suite CI runs; [`docs/development/setup.md`](../../../../docs/development/setup.md) says how to run it.
