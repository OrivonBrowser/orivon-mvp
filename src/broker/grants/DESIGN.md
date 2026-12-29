# Design notes: grants

Why the code here has its shape. Read it only when changing one of these decisions; [README.md](README.md) is the map.

**Grants may be seeded from a pinned manifest before `registerApp`.** `hydrateFromPinnedManifest` reads a manifest proven a leaf of a hash-pinned bundle,
which ties the grants it keeps to a bundle the person consented to; a manifest saved bare to disk is not (A137). Forging it means forging a pin record and a
matching manifest, the boundary cached serving already relies on.

**An Allow for a code nothing defines is kept apart from a decline.** It stores no grant, since there is nothing to grant, and the browser does not ask about
the code again for the visit. It is not `declineFor`'s record: that one holds until the visit ends, so a page that asked for a site's own code before the
person added the integration defining it would never be asked again until a restart. `declineWhileUndefined`'s record is read only while no module defines
the code, so the next ask after an install is a question.

**`LedgerStorage` is synchronous, unlike `LoaderStorage`, on purpose.** Callers invoke
`Broker.registerApp` without awaiting it, which is safe only because nothing inside it yields;
an async write would let the next line run before the write landed.
`loader/cache/node-storage.ts` uses sync `fs` for tiny files for the same reason.

**An integration's principal is a key of the ledger, and never an app of a list.** Its grants, version floor and picks are kept under the hash of the principal
and read back at its own `registerApp`, against the manifest registered then, so a stored grant is never authority by itself. `isPersistableKey` follows
the origin that offers the integration, so one offered from a loopback or plain-http origin lives for the session only (T13c). The ledger holds a principal but
does not list it: `registeredOrigins` and `persistedApps` name sites, because the Settings list and the route and permission readers take each name for a site,
and a listener of `onGrantsChanged` is told the site that offers the integration, never the principal string. `forgetOrigin` takes a principal's records and
handles away under its own key and leaves its site's and its siblings'; its code grants are the code ledger's own (`forgetPrincipal`).

## A group main takes for a moment comes back through its own door

While a standard is installed or removed, main's pass takes from the ledger (`revokePrincipal`) each group of an integration that the rules refuse in the state the change has reached, so no call that comes first is allowed it. The state the change settles in may not refuse it: a standard installed and removed in one burst, or a definition that goes before the rules are judged again. That group was taken only for a moment, and the integration's record still lists it. `restorePrincipal` puts it back as the remembered grant, asked at install, that it was. It does not go through `grantPrincipal`, because that door records only groups a defined code lists, and a use of a code nothing defines is never judged, so such a group is not one a rule refuses. A budget the person set on a group goes with the row that was taken, so the pass reads each row's (`grantedPrincipal`) before it takes it and `restorePrincipal` puts the group back with it: an integration's default is no limit, so a row put back with no figure would read as unlimited, and a group whose budget could not be read is not put back. A group the ledger holds again by then is left as it is, its duration and its figure: it was given since the take.

## A stored file that cannot be read holds rows nobody knows

A missing file holds no rows. A file that is there and cannot be opened, is not JSON, holds no list of grants or is of a version other than the one this browser reads (a newer browser's rows would be lost by reading it as empty) makes `CodeGrantStorage.read` throw; a file that names another principal holds none of this principal's rows and reads as none. The ledger then holds no row of that principal in the run, so no call is allowed on it, and says so once, naming the file's folder and the error code and never the principal. `grantedKnown` is the read for a caller that judges a person's record by what the ledger holds (a start of the installed integrations): it throws `internal` for such a principal, where `granted` answers with no rows, because an empty answer from a file nobody read would drop every group of the record, and the ledger, once the file reads again, would allow calls the entry shows off. No write or delete goes over such a file, as a refused write: the change is applied in memory and `internal` is thrown after, because a write would replace the rows it could not read. Forgetting the principal still deletes the file. A corrupt file therefore keeps a principal from being granted anything new in the run, until its data is removed or the file is repaired; reading it as empty and overwriting it would have lost its rows silently.

## A grant the manifest no longer covers leaves the disk

The first registration of a session also rewrites the file without what the manifest (and, before
it, a pinned one) no longer covers (`dropUnfitting`), so disk and ledger agree: an entry left
there would come back with no question under a later manifest that asks for it again. The pinned
pass alone writes nothing.

**A session folder keeps 32 digits of the hash, a directory all 64.** The deepest file Chromium writes under a session
folder has to fit Windows' 259-character path limit: 32 digits leave room for a profile folder of 80 characters (the
whole hash, 48), and 128 bits are enough that no two origins share a name. The
folders of the 64-digit names are renamed at launch by `../../main/launch/partition-folders.ts`, which reads the kinds from
`HASHED_PARTITION_KINDS` so a new kind of session cannot be left out of the move (ADR-0110).

**Three storage roots.** `ledger-storage.ts`'s real implementation keeps the ledger under its own
`grants/` root; the `fs` capability's files live under their own `app-data/<hash>/files`
(`./origin-hash.ts`'s `appDataRoot`, consulted by `../adapters/node-fs-adapter.ts`'s `nodeFs`),
separate from the loader's own `apps/<hash>` state (pinned code, staging, `pin.json`) so a pin
re-verify and an app's declared quota govern two disjoint trees (T13b). App removal has to clear
all three. A document opened from this computer is keyed on its `file:` URL like any origin (`../policy/origin.ts`'s
`localFileKey`): its `fs` root is `app-data/<hash>`, its grants persist, and `id` and `secrets` derive from
the same seed with no salt, so its grants, data and keys outlive a restart and belong to the exact path.

### `grant-persistence.ts`: what a persisted grant may trust (A23)

Grants read back from disk are untrusted. `hydrateGrants` keeps only the entries that still pass
`decideGrantRequest` against the manifest registered **this session**, never the one in force
when the grant was made, and mints a fresh `GrantId` (`PersistedGrant` has no id). No authority is minted here.

- **Grants hydrate at `registerApp`**, not when a record is first touched as the version floor
  and the declined set do, because re-validating needs a manifest. `grantsHydrated` makes it
  happen once per origin per session, so a later `registerApp` cannot undo an in-session revoke.
- **`hydrateFromPinnedManifest` runs the same read earlier** (A158), from a manifest proven a
  leaf of a hash-pinned bundle (`src/loader/serve/serve.ts`); why that is
  safe: [DESIGN.md](DESIGN.md). The later `registerApp` replaces it, and takes
  what no longer fits off the disk.
- **Writes are whole-file**: the full grant set, on every `grant()`/`revoke()`, so a reader never
  sees half a change. Loopback and plain-http origins are not persisted either way (T13c).

**`resource-limits.ts` answers "how much may this origin use"**, a separate question from what
it was granted. The socket budget is the declared `net.concurrentSockets`, clamped (never
rejected) to `LIMITS.concurrentSockets`, with a modest `LIMITS.defaultConcurrentSockets` so an
app that needs more must declare a number a person sees at grant time (A80).

**`declined-consent.ts` is advisory only** (A145). A remembered "no" can suppress
`src/main/consent/install-consent.ts`'s dialog and nothing else: nothing that grants reads it,
and `app.requestGrant` stays a separate door.

### `code-grant-ledger.ts`: standard-code grants, per principal

**`CodeGrantLedger` is a second authority store beside `GrantLedger`, keyed by principal.** A row is
`(principal, code, group)`: a site, an integration it offers and an internal caller are different keys, so
a grant never crosses from one to another. Taking an app away reaches both stores through `forgetOrigin`, and so does `forgetCodeGrants` for a path that
is not an app (a local file whose data is deleted, or a path nobody recorded). Deleting a Web3site reaches
both through `forgetOrigin`. Clear browsing data's site settings reach only the code store, through
`forgetAllSiteCodeGrants`, which forgets the rows of every site and never an integration's; capability grants
stay.

- **Durations.** `remembered` is written to `grants/<principalHash>/codes.json` (version 1, whole-file
  atomic writes, beside a site's `grants.json`). `this-time` and a Not now answer live in memory and end at
  `endVisit`, when the site's last document closes; a Not now (`declineVisit`) holds for the principal's whole
  visit, whichever code is asked next, besides `declineFor`'s record of the codes that were asked, and `declineWhileUndefined`'s of an Allow for a code nothing defined, read only while nothing does ([DESIGN.md](DESIGN.md)); `dropOrigin` only closes handles, and a route change of
  an app calls it while the page stays open. Answering Only this time on a group already
  remembered keeps it remembered.
- **Principals.** `endVisit` and `forgetOrigin` act on the site principal only; an integration's rows go
  with `forgetPrincipal`, when the integration is removed; the rows of a removed standard's code, on any principal, go with `forgetCode`: the code itself, every profile of it and the lower minors its definition served, each tried even if the disk refuses or cannot read one (it throws `internal` after the last; a second call finishes). Its visit-only rows and Not now answers end with
  `dropPrincipal`, which `use.ts` calls through `endIntegrationVisit` when an on-the-fly integration's visit ends
  (`src/main/integrations/on-the-fly-subsystem.ts`); an integration that is not on the fly keeps them until it is removed or
  the browser restarts. One group of an integration goes with `revoke` (`revokePrincipal` through `use.ts`) when the person turns it off in the
  integration's entry, and comes back with a `grant` of that group alone: neither touches the integration's other rows, the budgets on them, or
  what it has used today, which `forgetPrincipal` drops with the rows. An internal principal is never stored: `grant`
  does nothing for one.
- **A daily budget.** A grant of a metered group (a group whose standard declares a `meter`) carries `dailyBudget`, a whole
  number of the meter's unit in `1..MAX_DAILY_BUDGET`, or `NO_DAILY_LIMIT` (the words `no limit`): a value of its own, so no limit is never a missing
  budget, zero or a large number, and the code reads it only through `reachedBudget` and `largerBudget`
  (no limit is never reached and is larger than any number). `grant` stores the one it is given, else keeps the row's own, else none; `setDailyBudget` changes it alone. A stored budget that is neither such a number nor exactly those words is dropped
  on reading and the row kept, so a malformed file never turns a grant into a refusal; a row with none is held to
  `defaultBudgetOf` its holder: no limit for an integration, `DEFAULT_DAILY_BUDGET` for a site and an extension. A call under no limit is still counted, and a site reaching such a holder is held to its own figure. The
  broker's `use` writes the default into a site's or an extension's row only: an integration's holds a figure only when the person set one (`isChosenBudget`).
  A file without the `chosenBudgets` mark is older: `withoutUnchosenBudgets` reads an integration's row at exactly the old default as none. `use.budgets` is the door of the browser's own pages onto it, never of a page's: `holdings` lists the
  metered groups a holder has with the day's use, the budget (the largest of its grants of the module's code) and the refusals,
  `change` sets the budget of every grant the holder has of the group whatever code or profile it was given under, and `changes`
  counts the changes made this run for each kind of holder, which `orivon://report` states without a holder or a number.
- **Private window.** `codeGrantStorageFor` (`node-code-grant-storage.ts`) is the one place that decides what a
  private window is given, and the broker's wiring uses it: `privateCodeGrantStorage`, which reads the
  `codes.json` of the integrations the person allowed in private windows (copied into the window's folder when it
  was made) and keeps every write and delete in memory over those copies, never on disk. A site's rows are not read.
- **No disk.** Loopback and plain-`http` principals (an integration offered from one included) are never
  written (T13c). Built without `CodeGrantStorage`, the ledger is memory only.
- **Reading back is untrusted.** `parsePersistedCodeGrants` keeps a row only when its code parses, its group
  is a group name and each field has its type; it ignores a stored `duration`, so no file mints a
  this-time row. A file naming another principal reads as empty; an unreadable one throws ([DESIGN.md](DESIGN.md)).
- **A refused write** throws `internal` after the change is applied in memory and announced; a refused
  delete during a forget throws before anything is forgotten, so the person can try again.
- **Change events.** `forwardCodeGrantChanges` tells `onGrantsChanged` listeners `'code'` for the origin that
  holds the grant or offers the integration, so a listener keyed on origins never receives a principal string.

### `meter-ledger.ts`: what a holder has spent today of a metered group

**`MeterLedger` counts, per holder, code and group, what was spent on the local day, in a file of its own.** The count is
`grants/<principalHash>/meter.json` (version 1, whole-file atomic writes), beside `codes.json` but never in it: a metered call counts
at least once, and rewriting `codes.json` for each would fire the grant-change listeners and race the person's own edits to a row.
A row is `(code, group, day, used)`, the day being the local calendar day (`localDay`), so the first count of a new day starts from
nothing, a row of an earlier day is ignored when read, and the next write leaves it out. The code is the module's, not the name a profile gave it, so
asking under another profile of the same module cannot multiply the budget. Refusals are kept in memory only: they are for
`orivon://report` and need not outlive the run.

- **A count is never lost to a refused write.** `add` applies the amount in memory first and swallows a disk error, since a
  call that already ran cannot be undone; the next count writes the whole file again.
- **No disk, as for codes.** A loopback or plain-`http` principal is never written, and a private window reads the copies of
  the integrations the person allowed there and keeps every write in memory (`meterStorageFor`).
- **Reading back is untrusted.** `parseMeterRows` keeps a row only when its fields have their types and `used` is a whole number,
  caps a principal at `MAX_METER_ROWS_PER_PRINCIPAL` rows, and reads a file naming another principal as empty.
- **Forgetting a holder forgets its counts** (`CodeGrantLedger`'s `onForget`), so a removed integration or a deleted site leaves no row behind.

**One site cannot spend an integration's whole day.** A call an integration makes inside another origin's chain (a site called the integration, and
the integration asked the metered group) is counted against the integration, which holds the grant, and the integration's total alone would let that
one site spend the day every other site and the person share. So `use.budgets.open` takes the chain's root origin and holds the call to the root's
figure as well: what the root has spent through the holder today must be below `siteCapOf`, the largest figure the root's own grants give for that
metered group (`CodeGrant.throughBudgets`, `CodeGrantLedger.throughBudgetOf`), else `unaskedShareOf(budget)`. A refusal is the one of a spent day,
`limit` with the reason `budget` and the same words, and a call is counted under both, in one write (`MeterLedger.add`'s `root`). The holder's total
check is never replaced by the figure: total spend through an integration would then grow with the number of sites. Two sites can still spend the day
between them. A holder's own calls, and a root that is the holder, have no figure; a holder with no limit is never refused for its total and its
sites are held to their figures all the same.

- **The figure is on the site's own row.** The person sets it in the site's question for a group that is not metered itself but is answered by an
  integration that spends a metered group (the box says "Up to 100,000 tokens a day through <the integration's name>"), and `CodeGrantAnswer`'s
  `through` carries it to `record`. The row of a group keeps one entry for each metered (code, group), at most `MAX_THROUGH_BUDGETS`, so a revoke, a
  forget of the site and an Only this time row's end take the figure with the row, and the integration's file names no figure. `record` keeps it only
  for a site, for an allowed group that is not metered itself, and as a whole daily budget (never no limit) of a metered group a module defines;
  a page's request cannot carry one. `rowOf` drops an entry it cannot use and keeps the row.
- **The person sees it and changes it where the site is held.** The site's panel in Settings lists, for each integration that answers a group the
  site holds and each metered group that integration holds, what the site has used through it against the figure it is held to
  (`use.budgets.through(site, integration)`: `used` is `usedForRoot`, `budget` is `siteCapOf`, `set` is whether a figure exists and not the share,
  `holderBudget` is what the share is taken of). A change is `use.budgets.changeThrough(site, code, group, dailyBudget)`, beside `change`: it puts the
  figure on every row of the site that is not metered itself (`CodeGrantLedger.setThroughBudget`, which replaces the entry of the same metered group),
  not on the first, because the largest figure among the rows applies and a lower one on one row would change nothing while a larger one stayed on
  another. It validates again what main already validated (a whole daily budget, never no limit: a site through an integration is always capped), throws
  `internal` for a holder that is not a site, is false for a code that is not the module's own, a group the module does not meter or a site that holds
  no row to carry it, applies from the next call, keeps the day's use (the count is the meter's, not the grant's) and counts as a budget the person set
  for a site. One figure serves every integration that spends the group for the site: each is held to it separately. Neither door is a transport's.
- **A row without a figure reads as `unaskedShareOf`**: half of the holder's budget rounded down and at least one unit, or half of the default for a
  holder with no limit. That is the figure the box starts from, so allowing without touching it changes nothing, and the number a site was held to
  before figures were asked, so no row written earlier may spend more. A root that is not a site (an integration, an extension, a name's load) has no
  grants to carry a figure and reads the same.
- **A row of a root is the holder's file's, by hash.** `MeterRow.root` is `originHash` of the root, never the origin, so the file names no site that
  used an integration. The rows follow the totals and are capped apart from them (`MAX_ROOT_ROWS_PER_PRINCIPAL`, the newest kept, at read, at write
  and in memory), so a crowd of sites never costs the holder a total. A row whose `root` is not such a hash is dropped, never read as a total.
- **Listed to the browser, not to a page.** `today()` and the integration's page read totals only, and no page learns a root. A row of a root is
  read by `usedForRoot` for the browser's own check and the site's line, and by `rootsToday()` for the report, which finds the site of a hash among the
  sites that hold a grant (`CodeGrantLedger.sitePrincipals`) to state its use against its figure (`readings()`, kind `site-through-integration`, with
  `figure` `set` or `unasked`); a hash that matches no site, a forgotten site or a root that is not one, is stated against the share, and the reading
  names neither. A private window keeps them in memory with the rest, and forgetting the holder removes them with its file.
- **A refusal for a site's figure is the holder's refusal.** It counts in the holder's refused calls like a spent day, so the integration's page can show
  refused calls while its total is under its budget; the page does not say which site was refused.
