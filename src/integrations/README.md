# `src/integrations/`: the registry of integrations and what a person accepted for each

**What lives here.** The registry of one profile as plain data and the changes made to it
(`registry-model.ts`; `registry-edit.ts` with `registry-commit.ts`, where an edit's result is renumbered and settled; `engine-order.ts`, where the engine row of a group of name resolvers stands and which moves above it need the person's yes; `registry-identity.ts`, the fields a new row takes from its description), what an integration reports about itself (`health.ts`), the record of
what a person accepted when an integration was installed or updated (`grant-record.ts`) and the check that no
integration needs one that needs it (`dependency-graph.ts`), which rows serve a code, by the router's rule (`serving.ts`), which uses of a row it needs answered, a family's uses being alternatives (`needed-uses.ts`), and the catalogue feed: its format, how an untrusted file
is read, and how a need is matched and ranked (`catalogue-feed.ts`). The kill switch is here as data: the format and parsing of the
revocation list and what it names (`revocations.ts`), the rows it turns off (`revoked-rows.ts`), and the namespaces and
codes no integration may claim, and the names the internet's DNS answers, which a resolver's row waits below the engine row for (`reserved.ts`), the address schemes the active, working rows of `protocol` integrations claim by the router's rule (`claimed-schemes.ts`: one active row per scheme, not revoked, no scheme the browser or the internet keeps, and nothing that says whether a row is built in) and the origin names the browser keeps for its own integrations, which no site's bundle installs at (`reserved-origin.ts`). The schemes a site serves for the pages it opens, while it is open, are `protocol-scopes.ts`: one scope for each scheme, the tabs in it, its token and the claim it holds. The messages a hosted integration and the browser exchange over a host's channel, with
the checks on each, are `host-protocol.ts`. How long a hosted integration's host lives is `lifetime.ts` (its states, the ten idle
minutes, who starts at launch), and what counts against an integration that answers badly is `strikes.ts`. A component's background run and the wait between restarts: `background-run.ts`. Design:
[`integrations.md`](../../docs/architecture/integrations.md), sections Registry, The kill switch and Packages.
A shared library's name is `library-ref.ts`: the grammar of a library's id (`lib.<name>@<semver>`), the `LibraryRef` that names one copy of it (`id`, `version`, `sha256`) and the function that reads one from a declaration. A library is a WebAssembly module with no state and no grants, shared by hash between the Web3sites and integrations that carry it; where the copies are kept and how a page is served from them is [`src/main/libraries/`](../main/libraries/) and [`src/loader/serve/library-route.ts`](../loader/serve/library-route.ts).
A site's publisher is `publisher.ts`: what stands for it (account and key, a fixed address, or none), how a read is compared with the one recorded at install, and why an integration was stopped. `package-name.ts` is a package's name, who holds it (an `orivon.` name, only the origin the build lists) and its verified mark.

**What it depends on.** [`src/contracts/`](../contracts/), [`src/broker/policy/`](../broker/policy/) (principals,
origins, the standard-code rules), [`src/standards/`](../standards/) (the conformance report),
[`src/protocols/reserved-names.ts`](../protocols/reserved-names.ts) (the special-use top-level domains, the reserved address schemes),
[`src/protocols/builtin.ts`](../protocols/builtin.ts) (the built-in protocols' schemes, which `isReservedScheme` reads from their descriptors),
[`src/protocols/protocol.ts`](../protocols/protocol.ts) and [`src/protocols/scheme-claims.ts`](../protocols/scheme-claims.ts) (the address suffix, the scheme shape and the claim a scope holds),
[`src/protocols/iso-3166-codes.ts`](../protocols/iso-3166-codes.ts) (the two-letter labels ISO 3166-1 holds),
[`src/protocols/resolution/progress.ts`](../protocols/resolution/progress.ts) (`lineOf` and `fractionOf`: the cleaning rule for a progress line, and its limits), the type rules of
[`src/standards/type-spec.ts`](../standards/type-spec.ts) (`host-protocol.ts`: what a function name may be) and the `tldts`
package (which top-level domains the public suffix list holds). Nothing else.

**What it must never import.** `electron`, `node:*`, `src/main/`, `src/loader/`, or anything that performs I/O. The
hash of a declaration is computed by the loader and handed in; a file is read and written by `src/main/integrations/`.

**Tied to Electron?** No: pure data and decisions.

**Owner stream.** `broker`, as for [`src/standards/`](../standards/).

**An entry is a row of a key.** A declaration that lists several codes, namespaces, record types or schemes has one
row for each, all with the declaration's `id` (`builtin:<name>` or `<origin>#<declarationId>`), so every change
addresses a row by `{ id, key }`. The principal is one per declaration. The load-order codec and the install
runner read that id.

**Every consumer reads the pinned declaration.** An installed row holds the declaration the person accepted, with
its hash. What a row provides and uses, and what the Integrations page shows, come from that snapshot and never from
the site's current manifest; an update changes the snapshot only when the person accepts it again.

## Design notes

**The hash decides what runs; the id is only what a person reads.** Two sites that declare the same id with different hashes
name two different copies, and a site that declares a hash the person already holds is served that copy whatever it calls it.

**The three group kinds are a table, not code paths.** [`registry-model.ts`](registry-model.ts)'s `GROUP_BY_TYPE`
says whether a type is exclusive (one row active), ordered (rows tried in the person's order) or additive (every row
on is available), and `STATES_BY_GROUP` says which states a group may use. Adding a type is a line in each table
and the compiler refuses the type until it has one.

**A widget is a row of the dashboard type in a group of its own.** [`registry-model.ts`](registry-model.ts)'s `groupOf(type, key)` is the
one place that answers which kind a group is: `GROUP_BY_TYPE` for every key, except that the keys `widget:<id>` of the dashboard type
are additive. A widget row carries the widget the site declared (`widget`) and no principal, declaration or hash; its id is
`<origin>#widget:<id>`, which no declaration id can spell, and `addWidget` is the one edit that makes one. Because the group is its
own, a widget never takes the place of the dashboard a new tab opens.
The widgets are kept in the order of the list: `moveWidget` puts one in the place of another and shifts the widgets between, whatever their
keys, leaving every other row where it was, so the order a person sees is the order the rows are kept in.

**A change answers new entries or a reason.** [`registry-edit.ts`](registry-edit.ts) never mutates, reads the clock
or writes a file; the service in `src/main/integrations/` persists what it returns and publishes the change. A
refusal is a reason a page can say in words.

**A built-in is turned off, never removed.** `remove` and `removeIntegration` refuse a built-in whatever asks, so a
person cannot lock themselves out of what the browser ships. The model has no `removed` state to hide one behind.

**A placeholder holds a place and gathers nothing.** A one-list type can list a built-in row with `placeholder` set: the
stand-in for a record type no source gathers yet. It starts Off and `setState` refuses it, a key going back to its built-ins
leaves it Off, and it moves like any row. A source of its key lands right after it, so it takes the place the placeholder held;
the placeholder is never removed, so that place is there again once the last source goes.

**A declaration's rows land by one rule.** [`load-rows.ts`](load-rows.ts) reads the `loadRows` of a `protocol` or `data-gathering`
declaration and `landingIndex` says where a new row of the load order goes: right after the last row of its record type (a
placeholder for the type counts, wherever the person put it), else after the last row of its part (`early` or `late`), never
ahead of a row of its own type, and behind every `early` row unless the person ordered rows of its type ahead of them. A row is read
only by the declaration that brought it, and `claimedRows` lists it only while that protocol is on and not turned off by Orivon.

**Default rows.** An address list keeps one default per code, and search keeps one. The first row of a key becomes
the default, `makeDefault` moves it and turns the row on, and a default that is turned off or removed passes to the
next row that is on. A default that is off and alone stays flagged, so turning it on again restores it.

**Back to the built-in.** An exclusive key hands back to its first built-in; where it has none nothing is active,
which a link scheme shows as 'Ask each time'. An ordered key turns its built-ins on and moves them above every
installed row.

**Allow in private windows is one answer per integration.** `setPrivateWindows` sets it on every row of an
integration. Until the person answers the field is unset and `allowedInPrivateWindows` gives the default: off for an
installed row, an Account and the row that sends links to the system's app, on for any other built-in. A payment is never
allowed: the answer is refused as 'not-switchable'.

**A cycle is a use that can close a chain.** `findCycle` follows every use, one that the integration can do without
included, to every node whose provided code serves it by the standard-code rules, because the person's order, not
the graph, picks the answerer. `providesOf` follows the type that implements a code: a node and a crypto integration
provide the codes they list, a resolver `NAMES_0_1`, a score provider `WEB3_SCORE_0_1`. An address list is not called
under its crypto code and a standard defines a code without answering it, so neither is a provider.

**The verified badge is one predicate.** `isVerifiedImplementation` holds when every vector that ran passed and at
least one passed vector expected a value or a shape. A run that passed only refusals installs with its count and
without the badge.

**A revocation turns a row off; it never removes one.** `turnOffRevoked` sets every installed row the list names to `off`
and answers the same array when no row changes, so the service writes only a real change. A built-in is never named, and the
`hash` an entry carries is read from the pinned declaration (`declarationHash`) and from the module a standard points at,
so a site that changes what it serves cannot slip past an entry for what the person accepted. A revoked active row of an
exclusive group hands its place to the built-in that waits beside it, so a code is never left with nothing behind it. An
extension a Web3site carries has no declaration: its row keeps the site and the file's hash it was added with (`carrier`), and
`subjectOfEntry` asks the list about those, so a `hash` or `origin` entry reaches it like any installed row.

**A list is bounded so it can always be read.** `parseRevocations` takes at most 4096 entries of at most 100 characters of
value and of reason, so the largest list stays under the 1 MiB cap of the fetch; it leaves out an entry that does not hold
and counts it, and refuses a list dated more than a day ahead, which a mistaken clock or a hostile server could use to make
every later list look older.

**Lifetime and strikes are rules over a clock that comes in.** [`lifetime.ts`](lifetime.ts) steps a host between `idle`, `starting`,
`running`, `sleeping` and `failed` and says which on-demand host is due to sleep; [`strikes.ts`](strikes.ts) keeps three strikes inside
ten minutes as the line between working and failing, lets one call through a minute after the last strike and no other while it is out, counts calls in flight together as one miss, and clears the strikes on a
clean answer; a worded report of the integration (`condition`, `condition-report.ts`) is a `reported` strike under its own id, a declined call (`refusal`) none. Neither reads a clock: `src/main/integration-host/lifetime-manager.ts` supplies the clock and acts. A document that is up is `running` whatever was expected.

**An AI agent runs only while it is the one in use.** [`registry-model.ts`](registry-model.ts)'s `runsHost(row)` is the one place that says
whether a row lets its integration's host run: any row that is not off, except that an `ai-agent` row must be `on`, not `idle`. An agent
added beside the one in use holds its grants from the install, and an idle one that ran could call every code in its `uses` with them
though the person never chose it, so it has no host, and its code calls are refused, until its question ('Replace your AI agent?') is
answered Replace.

**There is one cleaning rule for a line an integration says, [`lineOf`](../protocols/resolution/progress.ts), and these hops apply it.** An
integration's progress line is untrusted text bound for the loading screen. `lineOf` makes it one line of plain text (control, format and
surrogate characters gone, whitespace collapsed, at most three combining marks after a character, at most `MAX_STEP_DETAIL` characters,
cut with an ellipsis). The page's bridge applies it before anything leaves the page, and the host's `LoadProgress` applies it again to
every line a step is given. Main's check does not clean: `parseFromIntegration` refuses a line that `isProgressLine` says the bridge could
not have produced, because only a page that skipped the bridge sends one, and that is a strike. The Worker of a component only cuts to
`PROGRESS_TEXT_LENGTH` (1,024) UTF-16 units, so that a huge string never crosses to the document. `LineSink` is the function a line is
handed to on its way to the step it belongs to, and `progress-line.ts` holds the rate and that type beside `isProgressLine`. How a line crosses the
boundaries is in [`integration-hosting.md`](../../docs/architecture/integration-hosting.md), section The channel.

**A scope is the tab's, and its token is the only thing that names it.** [`protocol-scopes.ts`](protocol-scopes.ts) keeps one scope for
each scheme a site serves for the pages it opens: the tabs in it, an opaque token and a handle. A request is given the token only when
its tab is in the scope, its host is `<name>.<scheme>.orivon` or `<scheme>.orivon`, and (for a subframe or a file) the tab's top page is
a page of the scheme, so a page of another site, or a page the tab left, gets none. The claim the address table holds names the scope
by its handle, never by the token, so nothing that reads the table can replay it. A tab leaves its scope by committing a page that is
no page of the scheme, except a document with no address of its own (`about:blank`), which a new tab and a popup show first. The scope
of a scheme belongs to one site and one declaration: another site's offer for the same scheme is told it is in use, not run beside it.
