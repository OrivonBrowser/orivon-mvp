# `src/integrations/`: the registry of integrations and what a person accepted for each

**What lives here.** The registry of one profile as plain data and the changes made to it
(`registry-model.ts`, `registry-edit.ts`), what an integration reports about itself (`health.ts`), the record of
what a person accepted when an integration was installed or updated (`grant-record.ts`) and the check that no
integration needs one that needs it (`dependency-graph.ts`) and the catalogue feed: its format, how an untrusted file
is read, and how a need is matched and ranked (`catalogue-feed.ts`). The design is in
[`integrations.md`](../../docs/architecture/integrations.md), section Registry.

**What it depends on.** [`src/contracts/`](../contracts/), [`src/broker/policy/`](../broker/policy/) (principals,
origins, the standard-code rules) and [`src/standards/`](../standards/) (the conformance report type). Nothing else.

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

**The three group kinds are a table, not code paths.** [`registry-model.ts`](registry-model.ts)'s `GROUP_BY_TYPE`
says whether a type is exclusive (one row active), ordered (rows tried in the person's order) or additive (every row
on is available), and `STATES_BY_GROUP` says which states a group may use. Adding a type is a line in each table
and the compiler refuses the type until it has one.

**A change answers new entries or a reason.** [`registry-edit.ts`](registry-edit.ts) never mutates, reads the clock
or writes a file; the service in `src/main/integrations/` persists what it returns and publishes the change. A
refusal is a reason a page can say in words.

**A built-in is turned off, never removed.** `remove` and `removeIntegration` refuse a built-in whatever asks, so a
person cannot lock themselves out of what the browser ships. The model has no `removed` state to hide one behind.

**Default rows.** An address list keeps one default per code, and search keeps one. The first row of a key becomes
the default, `makeDefault` moves it and turns the row on, and a default that is turned off or removed passes to the
next row that is on. A default that is off and alone stays flagged, so turning it on again restores it.

**Back to the built-in.** An exclusive key hands back to its first built-in; where it has none nothing is active,
which a link scheme shows as 'Ask each time'. An ordered key turns its built-ins on and moves them above every
installed row.

**Allow in private windows is one answer per integration.** `setPrivateWindows` sets it on every row of an
integration. Until the person answers the field is unset and `allowedInPrivateWindows` gives the default: off for an
installed row and for an Account, on for any other built-in. A payment is never allowed in a private window: the
answer is refused as 'not-switchable' and the predicate stays false.

**A cycle is a use that can close a chain.** `findCycle` follows every use, one that the integration can do without
included, to every node whose provided code serves it by the standard-code rules, because the person's order, not
the graph, picks the answerer. `providesOf` follows the type that implements a code: a node and a crypto integration
provide the codes they list, a resolver `NAMES_0_1`, a score provider `WEB3_SCORE_0_1`. An address list is not called
under its crypto code and a standard defines a code without answering it, so neither is a provider.

**The verified badge is one predicate.** `isVerifiedImplementation` holds when every vector that ran passed and at
least one passed vector expected a value or a shape. A run that passed only refusals installs with its count and
without the badge.
