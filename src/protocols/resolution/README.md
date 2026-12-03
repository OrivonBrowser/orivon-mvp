# `src/protocols/resolution/`: name resolvers and data gatherers

**What lives here.** The two provider shapes a name resolver and a data gatherer have,
as internal TypeScript (the older published docs describe them; verify anything taken from there
with the owner): a `NameResolver` returns a name's records for the namespaces it
declares, and a `DataGatherer` loads a site from those records and reports DDOC. Plus
[`pointer-chain.ts`](pointer-chain.ts), the one rule both an open page and an installed app use to
judge a chain of pointers, [`sniff.ts`](sniff.ts), the one test of whether a file begins as a web page, which a protocol that serves a file with no name to take a media type from asks, and four helpers the providers, the verifier host and its supervisor
share ([`dns-name.ts`](dns-name.ts), [`path-segments.ts`](path-segments.ts), [`slots.ts`](slots.ts), and
[`timing.ts`](timing.ts)'s timeouts and waits, which leave no timer or listener behind). [`record-type-words.ts`](record-type-words.ts) holds how a person names a record type ("Arweave", "Arweave records"), which Integrations and the sheet that finds a source both say. [`progress.ts`](progress.ts) holds the steps one load lists while it runs (`LoadProgress`), in one shape for every resolver and source, and [`progress-words.ts`](progress-words.ts) the words more than one provider's line is made of (a size), and [`piece-tally.ts`](piece-tally.ts) the count a source that checks content piece by piece keeps and says at most four times a second. [`pointer-text.ts`](pointer-text.ts) holds the shapes of record values that two namespaces write the same way (an ENS text record and a DNSLink value): an Arweave id, a magnet link, a web URL and the address of an EthFS file (`eth://0x` and 40 hexadecimal digits); and the two forms only a DNS name writes: a DNSLink value's namespace (`/ipfs/`, `/ipns/`, `/arw/`, `/magnet/`) and the `DDOC=<version>/<hash>` TXT record. [`web3-target.ts`](web3-target.ts) holds the contract that serves a name's website through web3://, which an ENS text record (`contentcontract`) and a resolver's `web3` record write the same way. The person's order for loading a name is typed and
edited in [`load-order.ts`](load-order.ts), and [`walk.ts`](walk.ts) turns it and a name's records into the steps a load takes.
[`confusables.ts`](confusables.ts) is Unicode's table of characters that look alike (`confusables.json`, written by `scripts/data/gen-confusables.mjs`; licence in `confusables.LICENSE.txt`) and `skeletonOf`, which reads a text through it. It is here because `records.ts` reads the name of an installed resolver, node or row through it, so a name spelled with look-alike letters of another script or width is qualified as a built-in's name is; [`../../trust/`](../../trust/) (a provider's mark label) and [`../../main/integrations/icon-vetting.ts`](../../main/integrations/icon-vetting.ts) (an integration's name beside its icon) read the same table from here.
Ordinary ICANN names never pass through
here (Chromium resolves them), except as an `ipns://` address, whose DNSLink values are records. Opening these interfaces to third-party Apps would be a
`src/contracts/` change, and is not part of this build.

**Not tied to Electron.** Durable.

**What it depends on.** Nothing outside this directory.

**What it must never import.** `electron`, `node:*`, any package, every other `src/`
directory, and the rest of `src/protocols/`. Every protocol, the registry, the verifier host and
the shell import it, so an edge out of it would reach all of them.

**Owner stream.** `ens-ipfs`.

## Design notes

**A CID or key in [`records.ts`](records.ts) is an unchecked string.** Records cross a
`MessagePort`, and this directory stays free of any IPFS library, so the gatherer parses each one
and refuses what does not parse; never treat one as a valid CID before that.

**A record read from Ethereum names the node that answered.** `Provenance.answeredBy` is the node's id, its name as the
person sees it, and whether it proves its answers. [`pointer-chain.ts`](pointer-chain.ts)'s `provenVia` counts a chain
read as proven only when it does, so a name read from a node that cannot prove it is not proven and the Delivery level
stays 1. The record is plain data and crosses the `MessagePort`; the receiving side validates every field.

**A name may carry several records, and a root may be absent.** A [`NameRecord`](records.ts) has a
`RecordType`: `contenthash`, the Site Owner Default, or one of the others a name can carry
(`ipfs`, `bzz`, `arw`, `magnet`, `https`, `http`, `ddoc`, `link`), with the text `key` it was read
from. A [`MountedSite`](providers.ts)'s `root` is a CID, a DDOC bundle's hash, a `ContentIdentity` (the score
identifier an Arweave or torrent source reports: `arw:`, `btmh:` or `btih:`, kept as unchecked text that a later check parses), or undefined (`rootId` gives the string for the first three): a
source that vouches for no identity of the content reports none, and nothing makes one up. A caller that
needs a CID checks the kind. The order in which sources are tried for these records is typed in [`load-order.ts`](load-order.ts), and planned in [`walk.ts`](walk.ts).

**The walk is a plan, made before anything is fetched.** [`planWalk`](walk.ts) gives the steps a load takes and the
(row, record) pairs it could take, from the name's records, the order and the rows that have a source. A row gathers the records
of its type, and a contenthash has the type of what it points at. The `owner` row tries the owner record at its own
position, through the On rows of that record's type in table order; an Ask row of that type keeps its own position, and
reaches the owner record there. A record an address named (`ipfs://`, a DNSLink value) belongs to no owner row, so it walks
whatever the owner row says. An Ask row ends the plan: a walk that skipped it and came back would load from a source the
person asked to be consulted about before they answered. A `ddoc` record is a check, not a source, and no row tries it. A
row the person said yes to for one load goes first, as On, and so does a site's preferred row, even when the table has it Off.

**The table is named in one place.** [`LOAD_ORDER_PLACE`](load-order.ts) is how every hint and link says where the order is
set (its words, a short name and the address a link opens), and [`ROW_WORDS`](load-order.ts) is how every surface words a row: its name (the badge and source the table draws), the note, the button that loads through it once, the hint that says where to turn it On, and the reason given when a yes put a page on it. A surface names a built-in row by `ROW_WORDS[id].name` (`rowNameOf`), and an installed row by its registry name, never by its id. Both are plain strings because this directory imports
nothing, so the Integrations page, Settings, the site info panel, the main process and the verifier host can all read them from here, and moving the
table is one edit. The text form requires every built-in row once (with a mode the row allows) and accepts installed row ids
(`<origin>#<declarationId>[@type]`, each once, split at the last `:`), because a text that parses to a half-order would
silently drop a source. The registry's data-gathering rows hold the table; the text form is only what `migrateLoadOrder`
reads from an old settings file. `ROW_WORDS` names the built-in rows.

**A row an installed integration brought has no words here; its protocol says what it is.** The table holds rows by id, and only the built-in ids have a type and a
name in this directory. A row an integration brought is named by the protocol that gathers it (`LoadSource.installed`: the type of record it loads and the name its
declaration gave), which the registry collects into an `InstalledRows` map and hands to the walk (`WalkOptions.installed`), so a row's type is `rowTypeOf(id, installed)`
and its name `rowNameOf(id, installed)`: the badge of its type and the declaration's name, with no note, offer or hint of its own (the generic ones are used, as for a
built-in row without words). An installed row of a type the person's order places below the last row of that type is walked in the order like any other: an On row of the
record's type is tried in table order, an Ask row ends the plan, and an Off row is skipped.

**The core owns a load's steps, and a provider says one line.** The decision, and what was set aside, is [`ADR-TBD`](../../../docs/decisions/ADR-TBD-the-core-owns-a-loads-steps-and-a-provider-says-one-line.md). `ProtocolRegistry.resolve` opens a `name` step for each resolver it tries and `walk` a `content` step for each (row, record) it tries, plus one for the Ask row or held source it stops at, in the fixed stage order of [`LOAD_STAGES`](progress.ts). The core names who does it (a resolver's `title`, a row's `rowNameOf`) and what it does, and ends the step as done, failed or asking with its own words (a resolver's count of records, the check words of a source, the walk's failure message). A resolver or a gatherer is handed only a `StepReport` for its own step (the third argument of `NameResolver.resolve`, `MountHints.report`), says one line and, when it knows, how far along it is, and can neither open, reorder nor end a step, nor impersonate another. A step is rewritten by nothing once it has ended, so a slow provider's late report is lost, not shown, and a load that ends settles every step still running (failed as "stopped" after a failed load, skipped after a loaded one). An installed resolver's `title` goes through `installedResolverTitle`, which qualifies a name that reads as a built-in resolver's, so it is never shown as one. The code that runs a load opens its steps through `openStep`, whose handle swallows whatever a `LoadProgress` does, so the step list can never change what a load returns or throws. A load nobody watches passes no progress, or `NO_PROGRESS`, which takes every call and keeps nothing; `openStep` opens no step for either and returns undefined, so a provider is handed no report for such a load and an installed one is not asked for lines at all. Text is cleaned in `LoadProgress` by `lineOf`, never trusted from a caller, and it is the one rule the bridge of an installed integration applies too, and a snapshot lists at most `MAX_LOAD_STEPS` steps by folding the oldest ended content steps into a count.

**A source counts with numbers and builds a line only when one is due.** [`piece-tally.ts`](piece-tally.ts)'s `PieceTally` is what the IPFS and Swarm gatherers keep for their loop over blocks and chunks: `add` is two additions and a clock read, and the line ("a.gateway: 1.2 KB, 5 blocks checked", or "5 of 12 blocks checked" with a fraction once `plan` says how many there are, and a `done` word of the noun's own for pieces that are read but not yet checked) is built at most once every `REPORT_INTERVAL_MS`, with `flush` for the end of a read, which no later piece would say. A line names a source by its host (`hostOf` keeps no user, path or query) or by the name a person gave it, never an address, a peer or a key. A content step lasts as long as the walk's `mount` call, so `MountHints.report` carries what the mount reads. The document's own read is the `page` step's: the server hands that step's report to `MountedSite.open` (its fourth argument) for the document of a watched page load, and to no other file. A gatherer counts that read on a tally of its own, and from its first line on owns the step's line; the server's bytes-sent line is what shows when it says nothing. Once `mount` has returned, a gatherer keeps no reference to `MountHints.report`: an `open` handed no report says nothing and counts nowhere, so a mounted site that outlives the load never holds its progress alive or writes lines into a step that has ended.

**A slot goes to the front before what is behind** ([`slots.ts`](slots.ts)). A first visit downloads an app beside its
page from the same sources, so the download's reads wait behind the page's (`SlotClaim`): a freed slot goes to a
waiting page read first, and one in four goes behind while both wait, so a page that keeps reading never holds the
download back for the whole visit. A block both sides want is fetched once and takes the front's turn
(`../gateways/cache.ts`'s `SharedFetch`). A gatherer's `open` takes `behind` from the verifier's server (its sixth argument), which honours
the download's mark only on a read of the shell's own; a read that says nothing is in front, a mount and a name lookup
included. A read from behind also waits the longest the route allows before it asks a second gateway
(`../gateways/fetch-passes.ts`), and one cancelled soon after leaving a queue is not held against its gateway: waiting a
turn says nothing about how slow a gateway is. One in four is *provisional*: measurements of real apps
would settle it.
