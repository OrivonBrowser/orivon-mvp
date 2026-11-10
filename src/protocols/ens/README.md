# `src/protocols/ens/`: the ENS resolver

**What lives here.** ENS's descriptor ([`descriptor.ts`](descriptor.ts): the `.eth` top-level
domain), and the `NameResolver` ([`../resolution/`](../resolution/)) for it: a host checked
against ENSIP-15 normalisation, the name's contenthash read through ENS's Universal Resolver with
CCIP-Read on, and the contenthash decoded (ENSIP-7) into an IPFS CID, a Swarm reference, an IPNS key, a DNSLink
domain, an Arweave id, an EthFS file (a contenthash that starts with the bytes of `eth://`, followed by the text of the
address; any other `eth://` prefix is refused as malformed), or a kind this build does not load. [`contenthash-encode.ts`](contenthash-encode.ts) writes the other way: an `ipfs://`, `ipns://` (a key, never a DNS name) or `bzz://` address, with no path, as the bytes a resolver stores, and spells a stored value as one of the three. The name's text records are read with it: the
`content.*` keys and ENSIP-5's `url`, spelled in one place ([`record-keys.ts`](record-keys.ts)) and parsed by
[`text-records.ts`](text-records.ts).

**Not tied to Electron.** Durable. It runs in the verifier host, but nothing here knows that.

**What it depends on.** [`../resolution/`](../resolution/), `viem` (ENS name hashing,
normalisation, ABI coding and CCIP-Read), and `multiformats` (CIDs).

**What it must never import.** `electron`, any `node:*` module, and every other `src/` directory.
It is given the person's Ethereum nodes ([`eth-net-selection.ts`](eth-net-selection.ts)) and a CCIP-Read
request function, and owns neither: the verifier host backs Helios's provider with the light client, so
every answer from it is proven, and decides where an offchain lookup may go.

**Owner stream.** `ens-ipfs`.

## Design notes

**The resolver asks the Ethereum nodes the person chose, in their order, and uses the first that answers.**
[`eth-net-selection.ts`](eth-net-selection.ts) is a function the resolver calls at each resolution, so a change of
order applies to the next name: a list of `{ id, name, proven, provider }`. A node that did not answer (unavailable,
still syncing) passes the name to the next; an answer about the name itself (`not-found`,
`invalid-name`) and a failed proof (`unverifiable`, a detected lie that the next node's unproven answer would hide)
are final, and a cancelled load stops the walk. The resolver says which of its empty answers and `not-found`s were the word of a node that does not prove its answers (`NameResolver.unprovenAnswerBy`), so [`../verifier-host/integration-names.ts`](../verifier-host/integration-names.ts) never asks an installed `.eth` resolver in its place. When no node answers, the failure is the most
specific one. Every record then carries `answeredBy` (the node's id and name, and whether it proves its answers; [the decision](../../../docs/decisions/ADR-TBD-integrations-use-each-other-through-codes.md)), and only a
proven answer counts toward the proof of the name (`pointer-chain.ts`). The selection holds Helios, in this process, which is the speed shortcut of two built-ins sharing one, and any node the person ordered, which the verifier host reaches through main; an entry that `followsOffchain` is a node that follows EIP-3668 lookups itself. All nodes share the one offchain budget of a resolution, and each but the last is given a share of the time (`subDeadlineMs`), so a node that never answers leaves the next some.

**A resolution can be told to follow no offchain lookup.** `NameResolver.resolve` takes `{ ccipRead: false }` (`ResolveOptions`): the resolver then builds its client without CCIP-Read, and a call that reverts with `OffchainLookup` ends the resolution as `unavailable` in the words of `OFFCHAIN_NOT_FOLLOWED`, on the first node asked, since every node would read the name the same way. Nothing is fetched and no node is told to follow one, so a name the caller chose reaches no server the name's resolver names; a name whose records are onchain is answered as always. The wrappers of a resolver (`reportingEthWait`, the installed-resolver chain of `integration-names.ts`, the resolver that stands in while no node is set) pass the option on.

**A node that follows offchain lookups itself is asked in two steps.** The resolver turns its own CCIP-Read off for such an entry and sends every request with `ccipRead` (`Eip1193Request`): the multicall of all the records with `false`, and, only when that reverted with `OffchainLookup` (selector `0x556f1830`, read by `isOffchainLookup`), each record in a call of its own with `true`. A node follows at most four lookups in one call, and a record can need two, so the call for nine records could need more than it follows. An onchain name still takes one call. The records say `offchain` when a lookup took part, and name the node that answered with `proven: false` unless it is Helios.

**A `.eth` name is shown under the scheme of where its content lives, not ENS's.** The descriptor
names no scheme: the verifier host reports the scheme of the protocol whose gatherer it chose for the
name's records, and until this install has learned that the name is shown as its plain origin, with ENS's
own neutral loading screen ([`../README.md`](../README.md) section Adding a protocol).

**[`resolver.ts`](resolver.ts) proves at the newest verified block, not the finalized one**
([`ADR-0030`](../../../docs/decisions/ADR-0030-a-eth-name-is-an-origin-served-by-a-verifier.md)
section Decision, *provisional*). What it gives up is resistance to a reorg of the last few blocks, which
could only matter for a name whose record changed in them.

**Do not swap in viem's own ENS actions.** They read every Universal Resolver revert as "no
record"; [`resolver.ts`](resolver.ts) tells a proven absence (`not-found`) from a failed offchain
gateway or resolver (`unavailable`).

**[`owner.ts`](owner.ts) reads who controls a name at the one block the light client has verified.** The registry's `owner(namehash)`, and, when that is the NameWrapper, the wrapper's `ownerOf(uint256)`, since a wrapped name keeps the wrapper as its registry owner when it is sold; the nodes are tried in the person's order as the name's records are, and a node that does not answer passes the name on while an answer about the name, or a failed proof, ends it. A name nobody owns is `not-found`, never an empty owner.

**[`manager.ts`](manager.ts) judges whether an account may change where a name points, and builds the change.** It owns no connection: the caller hands it a `ChainRead`, one call at the newest verified block. The owner is the one `owner.ts` names (the ENSv2 registry that holds the name, or ENSv1's registry and the wrapper's `ownerOf` for a wrapped name). The resolver is the one resolution reads (`resolver-pick.ts` asks the Universal Resolver's `requireResolver`, and follows a composite resolver such as the ENSv1 mirror to the one it hands the name to), so the two cannot disagree about which resolver a name has, and a resolver that is not the leaf's is never asked. The change is the call that resolver takes (`contenthash-forms.ts`): `setContenthash(bytes32,bytes)` by node, or `setContenthash(bytes,bytes)` with the DNS-encoded name where the resolver says it supports that form; the contenthash is read the way the resolver serves it. Approvals differ between resolvers, so the way the manager is told from a stranger is to run that call against the resolver as the account without sending it. `readManagement` returns the call it ran (`data`), which is the call to send; it also says which registry named the owner, whether the resolver was handed the name by a composite, and, for a resolver that keeps a default record, whether the name has a record of its own (`otherRecords`): a name with none gets one on its first write, and the other records it read from the default stop applying. A resolver that refuses the owner's change is `unjudged`, with words (`manager-words.ts`: five fixed sentences, which the router passes on to the page, one of them for an ENSv2 name whose resolver does not list the owner), and never a guess. A name nobody owns, or an account that is neither the owner nor accepted, is `not-manager`; the owner of a name with no resolver gets `no-resolver`; a resolver that does not give the contenthash it holds is `unjudged`, because the old value is what the person reads before signing. `chain-read.ts` holds the `ChainRead` types and the adapter that lets a viem client read through one.

**The contenthash and the text records are one call, at one block.** [`resolver.ts`](resolver.ts) asks the Universal
Resolver for a `multicall` of the contenthash and every key of `RECORD_KEYS`, on the client pinned to the proven block, so
the records of a name are consistent with each other and the site info can name the one block. A key the resolver does not
hold, or holds empty, is absent; an item that failed (the resolver reverted, or its gateway did) is absent for that item and
leaves the others; and a name from which nothing could be read because items failed is `unavailable`, never absent. A
revert about the whole name keeps its meaning (`not-found`, `invalid-name`). Any other revert of the multicall itself, or an
answer that is not one entry per item, makes the resolver read each record in a call of its own on the same pinned client and
tells `options.log` why. All of a resolution's offchain queries share one budget (`MAX_CCIP_QUERIES`, two for each record
read, 20 in all), so a name's resolver can make this browser send at most 20 offchain queries per resolution, however many its
batch gateway names.

**`url` is a link, and never loads under the name.** ENSIP-5's `url` is a page about the name, usually a homepage. It is
returned as a `link` record, which the person can follow and which no row of the load order fetches. Only
`content.https` and `content.http` name a server the name loads from, and only `https` or `http` URLs without
credentials, query or fragment are read.

**A text value is parsed strictly or dropped.** [`text-records.ts`](text-records.ts) trims nothing and repairs nothing: a
CID with a path, a bare host where a URL belongs, or a value over 2048 characters is no record, and the others of the name
still load. `content.ipfs` also takes `ipns://` and `/ipns/` forms, because the key names where the content is, not which
network resolves it. This directory may not import `src/broker`, so the bundle hash pattern of `content.ddoc` is repeated
there, beside a note naming the original.

**What the resolver reports of a name.** Handed the step's `report`, it says which node it asks ("Asking Helios for the latest Ethereum block"), then the block it reads at and whether the node proved it ("Reading the records at block 21,234,567 (proven by Helios)", or "(<node> does not prove it)"), "Following an offchain lookup at <host>" while a gateway the resolver contract named is asked, and that it moves on when a node does not answer. The report rides the first block request (`Eip1193Request.report`), so a light client that is still syncing says so itself. A line names a node by the name the person sees and a gateway by its host only: the lookup's address, which may carry the request, is not shown.
