# `src/protocols/ens/`: the ENS resolver

**What lives here.** ENS's descriptor ([`descriptor.ts`](descriptor.ts): the `.eth` top-level
domain), and the `NameResolver` ([`../resolution/`](../resolution/)) for it: a host checked
against ENSIP-15 normalisation, the name's contenthash read through ENS's Universal Resolver with
CCIP-Read on, and the contenthash decoded (ENSIP-7) into an IPFS CID, a Swarm reference, an IPNS key, a DNSLink
domain, an Arweave id, an EthFS file (a contenthash that starts with the bytes of `eth://`, followed by the text of the
address; any other `eth://` prefix is refused as malformed), or a kind this build does not load. [`contenthash-encode.ts`](contenthash-encode.ts) writes the other way: an `ipfs://`, `ipns://` (a key, never a DNS name) or `bzz://` address, with no path, as the bytes a resolver stores, and spells a stored value as one of the three. The name's text records are read with it: the
`content.*` keys and ENSIP-5's `url`, spelled in one place ([`record-keys.ts`](record-keys.ts)) and parsed by
[`text-records.ts`](text-records.ts). [`coin-types.ts`](coin-types.ts) holds the checks of an account a name is paid to (`NAMES_PAY_0_1`): which coin types a name
may be paid on (Bitcoin, Ethereum and an EVM chain), the coin type of an EVM chain (`coinTypeOfChain`: 60 for Ethereum, the chain id with the high bit set for every other) and the account of a coin read from text or from ENSIP-9 bytes.

**Not tied to Electron.** Durable. It runs in the verifier host, but nothing here knows that.

**What it depends on.** [`../resolution/`](../resolution/), `viem` (ENS name hashing,
normalisation, ABI coding and CCIP-Read), `multiformats` (CIDs), and `@scure/btc-signer` (the addresses and scripts of Bitcoin).

**What it must never import.** `electron`, any `node:*` module, and every other `src/` directory.
It is given the person's Ethereum nodes ([`eth-net-selection.ts`](eth-net-selection.ts)) and owns none:
the verifier host backs Helios's provider with the light client, so every answer from it is proven. A node
follows an offchain (CCIP-Read) lookup itself, so the resolver fetches no gateway and holds no function that
does: the verifier host decides where the light client's lookups may go ([`../verifier-host/lookup-following.ts`](../verifier-host/lookup-following.ts)).

**Owner stream.** `ens-ipfs`.

## Design notes

**The resolver asks the Ethereum nodes the person chose, in their order, and uses the first that answers.**
[`eth-net-selection.ts`](eth-net-selection.ts) is a function the resolver calls at each resolution, so a change of
order applies to the next name: a list of `{ id, name, proven, provider }`. A node that did not answer (unavailable,
still syncing) passes the name to the next; an answer about the name itself (`not-found`,
`invalid-name`) and a failed proof (`unverifiable`, a detected lie that the next node's unproven answer would hide)
are final, and a cancelled load stops the walk. The resolver says which of its empty answers and `not-found`s were the word of a node that does not prove its answers (`NameResolver.unprovenAnswerBy`), so [`../verifier-host/integration-names.ts`](../verifier-host/integration-names.ts) never asks an installed `.eth` resolver in its place. When no node answers, the failure is the most
specific one. Every record then carries `answeredBy` (the node's id and name, and whether it proves its answers; [the decision](../../../docs/decisions/ADR-TBD-integrations-use-each-other-through-codes.md)), and only a
proven answer counts toward the proof of the name (`pointer-chain.ts`). The selection holds Helios, in this process, which is the speed shortcut of two built-ins sharing one, and any node the person ordered, which the verifier host reaches through main; an entry that `followsOffchain` is a node that follows EIP-3668 lookups itself: the light client in one call (`whole-call`), a node main reaches in two steps (`each-record`). The resolver follows none. All nodes share the one offchain budget of a resolution, and each but the last is given a share of the time (`subDeadlineMs`), so a node that never answers leaves the next some.

**A resolution can be told to follow no offchain lookup.** `NameResolver.resolve` takes `{ ccipRead: false }` (`ResolveOptions`): the resolver then builds its client without CCIP-Read, and a call that reverts with `OffchainLookup` ends the resolution as `unavailable` in the words of `OFFCHAIN_NOT_FOLLOWED`, on the first node asked, since every node would read the name the same way. Nothing is fetched and no node is told to follow one, so a name the caller chose reaches no server the name's resolver names; a name whose records are onchain is answered as always. The wrappers of a resolver (`reportingEthWait`, the installed-resolver chain of `integration-names.ts`, the resolver that stands in while no node is set) pass the option on.

**The light client follows offchain lookups itself, in this process.** [`../verifier-host/lookup-following.ts`](../verifier-host/lookup-following.ts) wraps its provider (`followingLookups`): an `eth_call` that carries `ccipRead: true` is followed through the host's CCIP-Read request, every call of the lookup pinned to the call's block, and a call without it reaches the light client as it is, so a name that needs a lookup reverts with its data, as it does from a node told not to follow. The resolver hands each such call an `onLookup` (`Eip1193Request`): it spends the resolution's budget and says which host a lookup goes to before the node asks it, and a lookup it refuses is never asked. A page's call, and a node main reaches, follow at most four lookups in a call, as `ETH_NET_0_1` says; a call the resolver sends the light client in this process follows as many as the resolution's budget allows (`MAX_CCIP_QUERIES`), because a batch lookup counts one for each query it names and one call reads all the records. The resolver therefore reads the records in one call told to follow, as it does for a name whose records are onchain.

**A node main reaches is asked in two steps.** The resolver turns its own CCIP-Read off for such an entry and sends every request with `ccipRead` (`Eip1193Request`): the multicall of all the records with `false`, and, only when that reverted with `OffchainLookup` (selector `0x556f1830`, read by `isOffchainLookup`), each record in a call of its own with `true`. A node follows at most four lookups in one call, and a record can need two, so the call for nine records could need more than it follows. An onchain name still takes one call. The records say `offchain` when a lookup took part, and name the node that answered with `proven: false` unless it is Helios.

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

**[`owner.ts`](owner.ts) reads who controls a name at the one block the light client has verified, from ENSv1's registry or from the ENSv2 registries, whichever governs the name.** `ownerAt` is the rule, for a client pinned to one verified block: it answers the owner, the registry and the name whose entry named it, or nothing; `readNameOwner` adds the block and the node that answered. It walks the ENSv2 registries first, as the Universal Resolver does: from the root, each registry's `getSubregistry(label)` names the registry below it, `getResolver(label)` the resolver an entry sets, and `findOwner(label)` the owner of the entry. ENSv1 is read, for the name itself, only where ENSv2 is not there (the root names no registry for `eth`, as on a chain with only ENSv1) or hands the name to ENSv1: the deepest resolver set on the way is ENS's mirror resolver, which answers from ENSv1's registry (it says so: `REGISTRY_V1()` is ENSv1's registry). Everywhere else ENSv2 governs, and no ENSv1 entry for the name or below an ENSv2 name counts, so a stale ENSv1 entry names no publisher and a change of controller in ENSv2 is seen. In ENSv1 the owner is the registry's `owner(namehash)`, and, when that is the NameWrapper, the wrapper's `ownerOf(uint256)`, since a wrapped name keeps the wrapper as its registry owner when it is sold. ENSv1 holds no owner of a name when the registry (or the wrapper) names none or names only the Graveyard, the contract that holds a name, and the subnames cleared below it, once it has moved to ENSv2; it controls nothing. A name ENSv1 governs and holds no owner of has none: the ENSv2 owner above it is not put in its place. The answer says which registry (`v1` or `v2`) and which name's entry named the owner. The nodes are tried in the person's order as the name's records are, and a node that does not answer passes the name on while an answer about the name, or a failed proof, ends it. A name nobody owns is `not-found`, never an empty owner. No resolver is asked who controls a name.

**Where the contracts hand a name to ENSv1** (ensdomains/contracts-v2 at the tag of the ENSv2 mainnet deployment, paths under `contracts/src/`). ENS's resolution reads ENSv1's registry in one place, `ENSV1Resolver._findResolver` (`resolver/ENSV1Resolver.sol:40`), and a name reaches it by the resolver an ENSv2 entry sets (`universalResolver/libraries/LibResolution.sol:74-83` keeps the deepest resolver set on the way). Two entries set it. A name reserved for its ENSv1 owner is registered with no owner and that resolver (`registrar/BatchRegistrar.sol:65`), so it has an entry that names no owner, and ENSv1 governs it and everything below it. A child of a locked name that has not moved to ENSv2 gets it from its parent's registry while ENSv1 still holds an owner for the child (`registry/WrapperRegistry.sol:189-197`, `_isMigratableChild` at `:314-327`); the parent cannot control such a child, so the parent's owner is not its owner. An entry that has expired sets no resolver, names no owner and no registry (`registry/PermissionedRegistry.sol:280-289`, `:350-352`), so a name whose second-level entry has expired has no controller in either registry, whatever ENSv1 still holds.

**An expired ENSv2 entry names no owner.** `findOwner` answers `getOwner(id)`, which is zero once `block.timestamp >= expiry` (`registry/PermissionedRegistry.sol:312-314`, `:350-352`, `:671-673`), and the registry itself has no grace period: the 28 days of the registrar (`registrar/ETHRegistrar.sol:284-292`) only decide who may renew the entry, and during them `findOwner` is zero while `latestOwnerOf` (`PermissionedRegistry.sol:374-376`), which this walk never calls, still names the former owner. A name in the grace period therefore has no owner here.

**The ENSv2 owner of a name with no entry of its own is the owner of its deepest ancestor that has one, and that rule is *provisional*.** `app.example.eth`, with nothing for `app` in the registry of `example.eth`, is controlled by the owner of `example.eth`, as ENS's own `findNearestOwner` finds it; that owner sets the resolver that answers for the subname and can register an entry of its own for it. The entry of the root for `eth` is never an owner to publish under, so the walk keeps a floor of two labels: a name with no ancestor below `.eth` has no owner. A registry that reverts, or whose address holds no code, is a registry that names nothing: the walk ends where it stands and the owner found above it stands. What would settle the rule is the owner's call, or ENS publishing which account a site's publisher is for a subname: the holder of the resolver's roles, or the owner of the parent alone, would each read differently (an account that holds roles on a resolver without owning the name is not read at all today). The addresses of the root registry and of the Graveyard are constants of `owner.ts`, from the ENSv2 mainnet deployment; the mirror resolver is recognised by what it says of itself, not by an address.

**[`manager.ts`](manager.ts) judges whether an account may change where a name points, and builds the change.** It owns no connection: the caller hands it a `ChainRead`, one call at a verified block, and every call of one judgement must read the same block, because the owner is read through `ownerAt`, which asks a client pinned to one. The owner is the one `owner.ts` names (the ENSv2 registry that holds the name, or ENSv1's registry and the wrapper's `ownerOf` for a wrapped name). The resolver is the one resolution reads (`resolver-pick.ts` asks the Universal Resolver's `requireResolver`, and follows a composite resolver such as the ENSv1 mirror to the one it hands the name to), so the two cannot disagree about which resolver a name has, and a resolver that is not the leaf's is never asked. The change is the call that resolver takes (`contenthash-forms.ts`): `setContenthash(bytes32,bytes)` by node, or `setContenthash(bytes,bytes)` with the DNS-encoded name where the resolver says it supports that form; the contenthash is read the way the resolver serves it. Approvals differ between resolvers, so the way the manager is told from a stranger is to run that call against the resolver as the account without sending it. `readManagement` returns the call it ran (`data`), which is the call to send; it also says which registry named the owner, whether the resolver was handed the name by a composite, and, for a resolver that keeps a default record, whether the name has a record of its own (`otherRecords`): a name with none gets one on its first write, and the other records it read from the default stop applying. A resolver that refuses the owner's change is `unjudged`, with words (`manager-words.ts`: five fixed sentences, which the router passes on to the page, one of them for an ENSv2 name whose resolver does not list the owner), and never a guess. A name nobody owns, or an account that is neither the owner nor accepted, is `not-manager`; the owner of a name with no resolver gets `no-resolver`; a resolver that does not give the contenthash it holds is `unjudged`, because the old value is what the person reads before signing. `chain-read.ts` holds the `ChainRead` types and the adapter that lets a viem client read through one.

**The contenthash and the text records are one call, at one block.** [`resolver.ts`](resolver.ts) asks the Universal
Resolver for a `multicall` of the contenthash and every key of `RECORD_KEYS`, on the client pinned to the proven block, so
the records of a name are consistent with each other and the site info can name the one block. A key the resolver does not
hold, or holds empty, is absent; an item that failed (the resolver reverted, or its gateway did) is absent for that item and
leaves the others; and a name from which nothing could be read because items failed is `unavailable`, never absent. A
revert about the whole name keeps its meaning (`not-found`, `invalid-name`). Any other revert of the multicall itself, or an
answer that is not one entry per item, makes the resolver read each record in a call of its own on the same pinned client and
tells `options.log` why. All of a resolution's offchain queries share one budget (`MAX_CCIP_QUERIES`, two for each record
read, 22 in all), so a name's resolver can make this browser send at most 22 offchain queries per resolution, however many its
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
