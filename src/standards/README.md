# `src/standards/`: the Standard boundary module

**What lives here.** The one format of a Standard boundary module (`module-format.ts`, with the `nodeKind` that groups the network nodes), the bounded
type language its functions are described in (`type-spec.ts`), the risk floors no module may lower
(`floors.ts`), the one rule that says what each mode of an AI agent does to a call, and the words each mode is drawn with, which the browser's gate and picker and the AI agent's package both read (`agent-modes.ts`), and the one risk table that reads a capability grant, a code group or an integration's grant as a risk from 0 to 10 (`risk-table.ts`), the section check of a WebAssembly decoder's limits (`wasm-limits.ts`), and the validator that reads a module that arrived as JSON and refuses what the core
must not use (`validate-module.ts`, with `validate-decoder.ts` and `validate-support.ts`), the shape check of a call and
its result and of the items and final value of a stream (`call-shape.ts`), the context a nested call carries, whose deadline is an infinite one for a call that has none, and the timer helper that arms nothing for it (`call-context.ts`), the registry of
validated modules (`registry.ts`) and the conformance run (`conformance.ts`). A group that spends something of the person's may
declare a `meter`: `validate-meter.ts` checks it against the functions it counts, and `meter.ts` reads what a call used and the most a request lets it use, its input included. A group whose calls the person confirms in the tab, each time, may declare `confirmEachCall`: `validate-confirm.ts` checks it against the functions it lists, and the registry's `confirmFor` says what a call of one of them is asked with. It also holds
Orivon's own modules as JSON files (`official/`, pinned by the hash of their canonical JSON, `canonical-json.ts`),
the record types that sources report identities by and that say how the records of a name that name their content read (`record-types/`, with the format and its validators in
`record-type.ts` and `record-type-reading.ts`; the one rule for a written name (`dns-name.ts`, with `a-label.ts` for an `xn--` label, which no URL parser is asked about); the one codec that reads a contenthash, a text record, a resolver's default, a DNSLink value and a typed address through them, naming no network, in `record-reading.ts` with its spellings in `record-spellings.ts` (it also reads a digest in its two spellings, hex and CID: `digestHexOf`, `digestHexOfContentId`, `digestContentId`), and the one writer of a contenthash, its mirror, in `record-writing.ts`; the one definition of a DNS name, `dns-name.ts`, which also holds the one rule for a name a manifest, a declaration or a catalogue feed writes, refusing the top-level names of `reserved-top-level-domains.ts`), the scheme files that hold the offline vectors of a protocol row's calls for one URL scheme (`schemes/`: the format, its validator and its runner), the coin files that name the payload types and keys of one crypto code (`coins/`: the format `orivon-coin/1`, its validator and the files, read by the wallet for every Crypto of the code), the link-scheme files that say what a link of one scheme must look like before a program or an app is handed it (`link-schemes/`: the format `orivon-link-scheme/1`, its validator and the files, read by `src/protocols/links/grammar.ts`), the one spelling of a content id, CIDv1 in base32 (`content-id.ts`, which reads the `multiformats` package), the one check of what a source reports against the record it was asked to load
(`record-identity.ts`) the coin types a name can be paid on and the shape of each account (`pay-accounts.json`, read by `pay-accounts.ts`: what an answer of `NAMES_PAY_0_1.payTo` is held to, by the router and by a test build's names), and the built-in decoders that need no outside code (`decoders/`), with the one list of characters that draw as nothing or as a blank and the way every reader of text a site chose spells them (`decoders/hidden-characters.ts`: imported by the wallet's readers, the reader of `bitcoin:` links that the integration reading them as payments carries, the built-in decoder set, the decoder host's cleaning, the confirmation sheet's cleaning and the Web3 Score provider name's qualifier (`src/trust/provider-name.ts`), which may not import one another; `drawnLine` is the one-line form the wallet popover, the signing log, the passwords chooser and the permission sheet show a name in), and the list of the official modules that reach a store of files (`storage-modules.json`, read through `isStorageModule` in `storage-modules.ts`: what a site writes through one is kept for the site, so Delete finds it, and a module the list does not name keeps nothing). The format
and every rule are written in
[`standard-boundary-module.md`](../../docs/architecture/standard-boundary-module.md). The grammar of a
standard code and the rule for who may define one are in
[`../broker/policy/standard-code.ts`](../broker/policy/standard-code.ts).

**What it depends on.** [`src/contracts/`](../contracts/) and [`src/broker/policy/`](../broker/policy/),
and, for the types of a name's record only, [`src/protocols/resolution/records.ts`](../protocols/resolution/records.ts)
(`record-identity.ts` imports types and nothing that runs), the `multiformats` package (`content-id.ts` and the record codec's three files alone), and `viem` and `@scure/btc-signer` (`pay-accounts.ts` alone, for the checksum and the address encodings). Nothing else.

**What it must never import.** `electron`, `node:*`, `src/main/`, or anything that performs I/O.
Whatever a module needs from the outside world (its bytes, a hash, a run of its decoder) is handed in
by the caller.

**Tied to Electron?** No: pure data and decisions.

**Owner stream.** `broker`.

**Official modules are JSON and nothing else.** `official/` is the only home of an official module: a change
edits a `*.json` file and re-pins its hash in `official/index.ts`, and a new module is a new file there. A
`*.module.ts` that defines one in code would be a second format.

**What this component exists to prevent.** A module that weakens safety by what it declares: a risk
below its section's floor, a name that reaches a prototype, a value with no size, a decoder that
cannot be checked.

## Design notes

**One format, with the flags defined once.** `browserOnly` and `coreAnswered` are fields of the module
and of a group, and every consumer (the registry, the router, the prompt) reads them from the same
validated object. A flag defined in a second place would be a second answer to "may a site ask for
this".

**The validator names every problem, and trusts nothing.** It receives parsed JSON, never a typed
module, refuses any field it does not know, and returns the input unchanged on success. Names that
reach a handle are matched by a pattern and a reserved list because the handle is built from them.

**A call is checked as data, not as a typed value.** `call-shape.ts` reads a value as it arrives over a
message port and refuses accessors, symbol keys, foreign prototypes and holes before it looks at a type,
because the value is chosen by the page or the integration and a getter would run their code in main.

**A stream is checked item by item, and its bytes are counted across them.** `streamChecker` in `call-shape.ts` is made once per
stream and holds the running total, so the item that takes the stream past `USE_LIMITS.streamTotalBytes` is the one refused. It
says when a value is refused for its size, because that ends a stream `'limit'` and a wrong shape ends it `'invalid'`; the checks of one call
never make that difference, so their refusals carry no such mark.

**The registry validates on install.** A module handed to `install` is validated again even though the caller
validated it: the registry is what the router and the prompt trust, and a second pass costs less than a
module that slipped past a caller.

**Principals live in `broker/policy/principal.ts`,** beside origin derivation, because they are keys the grant
store and the call checks are built on; this directory only imports the type.
