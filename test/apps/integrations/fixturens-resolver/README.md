# `test/apps/integrations/fixturens-resolver/`: a name resolver that is a page

**What lives here.** `files/` is the bundle of a site whose page, `resolver.js`, answers the names codes the declaration lists
(`NAMES_0_1` when it lists none) for the names a static table that `records.js` sets holds. A name the table does not hold answers
no owner default and no records. Listing `NAMES_0_2` makes it provide `setRecord` too, which refuses what the module's vectors call
invalid and declines every other change (`unavailable`), because a provided object must hold every function the module defines.
Listing `NAMES_PAY_0_1` makes it provide `payTo`, which answers the account the `accounts` table (name, then coin type, as `site.mjs` takes it) holds, written as the table has it
and `null` for a name or coin the table lacks; a name that is none, or a coin type that is no integer, is `invalid`. The pairs it was asked are `window.askedPayments()`, and each call's name and
context keys join `window.askedContexts()`. A spec that has to change an answer between two calls of one name replaces the table with `window.setFixtureAccounts(next)` (a spec that never calls it
sees the table `accounts` set), and one that has to hold a call calls `window.holdSlow()`: a `payTo` of a `slow-` name then waits, as a `resolve` of one does, until `window.releaseSlow()`.
Every answer's `provenance` is the `claim` a spec sets, `{ by: 'Fixture names', proven: false }` unless it sets one.
`site.mjs` returns the files as a map, with the manifest that offers the page as the name resolver of `.fixturens` (or of the
namespaces a spec names), the integration's name on the Integrations page (`title`, so two copies installed from two sites can be
told apart) and the table, `codes` and `claim` the spec chose, so its records can point at a content identifier only the spec knows. `delayMs` makes a name that
starts with `slow-` wait that long before it is answered; `hold` makes it wait besides until the spec calls `window.releaseSlow()`, and `serial` makes the page answer
one call at a time, in the order they arrived; `atOnce` is the number of calls the page tells the browser it answers at once; `acceptsAnyChange` makes `setRecord` answer every change, the ones the module's vectors call invalid included, so the page fails the tests an install runs; `contracts` puts the contracts a spec chose into the declaration, for the specs of a signing sheet that reads a name system's calls (none unless a spec names them); `gateways` puts the web hosts a spec chose into the declaration, for the specs of a link to a host that opens as a name (none unless a spec names them). The page keeps the name and the sorted keys of the context of every call, in that order
(`window.askedContexts()`), which a spec reads with the host seam's `call`.

**What it depends on.** Nothing at runtime beyond the page's own files.

**What it must never import.** Anything under `src/`.
