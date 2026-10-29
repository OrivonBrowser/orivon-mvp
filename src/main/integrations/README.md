# `src/main/integrations/`: this profile's registry of integrations, on disk and in memory

**What lives here.** The registry of one profile as the main process holds it: the rows of the built-ins and of the
integrations the person installed, the record of what they accepted for each installed one, and the one service that
checks, keeps and announces every change. The model, the changes and the record's type are in
[`src/integrations/`](../../integrations/); this directory adds the disk and the process.

| File | What it is |
|---|---|
| `stored-file.ts` | reads a JSON file of the stores as untrusted text; a file that cannot be used is copied beside itself as `<name>.corrupt` when a store may write over it (the readers that only look never copy), and one over the size limit is left alone |
| `entry-codec.ts` | how a built-in's choices and an installed row are written and read back; an installed row is rebuilt from its pinned declaration and must hash to the hash it carries |
| `registry-store.ts` | `integrations/builtins.json` and `integrations/installed.json`; `readInstalledNamespacesBeforeReady` for the verifier's start |
| `grant-store.ts` | `integrations/grants.json`, the record of what the person accepted, by principal |
| `registry-assembly.ts` | puts the files and the built-ins this build ships together at start-up, and repairs what a hand-edited file would break |
| `integrations-service.ts` | `IntegrationsService`: the rows, `providersFor`, `onChange`, `seedBuiltIns`, `change`, `install`, `uninstall`, `setPrivateWindows` and the grant store |
| `page-rows.ts` | the rows of the registry as `orivon://integrations` is sent them: each with its health, its place and why Orivon turned it off, if it did, and one record per group with its heading and whether it can go back to the built-in |
| `integrations-domain.ts` | what that page may ask: list, move, switch, make default, go back to the built-in, remove, add from a site, and for one integration's page its detail, a provider of its own for a code, an optional grant, 'Allow in private windows' and a restart, and the sheet that finds a source for a record type nobody gathers. Each field is checked here; the registry's refusals come back as a reason. A row Orivon turned off is not switched on or made the default, and a link scheme's default or way back also forgets the rows that only remembered a choice |
| `entry-detail.ts`, `entry-commands.ts` | the page of one integration, sent whole (who it is, what it provides and whether its install tests earn the badge, its health, grants, uses and who answers each, the sites that use it, its update and its private-windows answer), built from the rows, its record and the facts handed in; and the changes that page makes to its record |
| `detail-facts.ts`, `detail-deps.ts` | the browser's facts the detail reads (a code's title, the connection levels, the offering site's score, the codes sites hold, health, which nodes restart), and the wiring that takes them from the running subsystems |
| `integrations-subsystem.ts` | creates the service, publishes it as `ctx.integrations` and registers the built-ins |
| `builtins/` | the rows this build ships, one source for each feature (`network-nodes`, `name-resolution`, `tunnels`, `loading`, `dashboard`, `catalogue`, `extensions`, `search`, `standards`, `scores`, `link-schemes`); `index.ts` lists them in `BUILTIN_SOURCES`, where a feature that ships a built-in appends one line |
| `link-scheme-rows.ts` | What the rows of the `link-scheme` type mean: the app chosen for a scheme, choosing one, taking the choice back, and the installed integrations that declare a scheme |
| `migrate-score-provider.ts` | brings the Web3 Score provider an older settings file held into the registry at each start, and says when the key may leave the file |
| `migrate-load-order.ts` | brings the load order an older settings file held (`web3.loadOrder`, and `web3.ipfsSource` before it) into the registry's data-gathering rows at each start, and says when the key may leave the file |
| `seed-builtins.ts` | registers the sources at each start, and keeps the rows that mirror a setting or an extension level with it; the default search row is level with Settings both ways |
| `builtin-health.ts` | what each row reports about itself, from the switch in Settings, the node or tunnel, and the codes it uses |
| `install-plan.ts` | `buildInstallPlan` (what installing a site's integrations would do, and why a declaration is refused) and `checkDeclaration` (the checks of one declaration, which use on the fly runs too) |
| `install-refusals.ts` | the words and the code of every refusal an install makes |
| `planned-uses.ts`, `reach-checks.ts`, `reach-tables.ts` | the rows of the codes a declaration uses, the reach-class refusals, and the tables they read (the reach class of each type, the verdict on each official function) |
| `code-governance.ts`, `cycle-check.ts` | who may define a code and which codes a type may provide; whether a declaration closes a cycle |
| `conformance-at-install.ts`, `provider-checks.ts` | the vectors of a module a declaration provides, run at install; the check that a score provider answers in its format |
| `item-checks.ts` | the checks of one declaration before the question: its provider answers, its feed parses, its search address works, its standard's module is the file declared and valid, its decoder passes its vectors |
| `install-prompt.ts` | the one question of an install: a row for each grant and each use, the facts shown, and the answer read back (nothing is added unless Add to browser was pressed) |
| `install-runner.ts`, `run-refusals.ts` | `createInstallRunner`: fetch, check, ask, then write in an order that can be taken back; the words and codes of the refusals it adds to the plan's |
| `integration-bundles.ts`, `bundle-folder.ts` | the loader over the store of the bundles integrations run from, one folder for each offering origin, and where that folder is |
| `remove-integration.ts` | `removeIntegration`: the host first, then the code grants, rows, record and the defined standard, and the bundle with the site's last integration |
| `restore-standards.ts` | at each start, reads the standards of the installed integrations again from their bundle into the live registry |
| `turns.ts`, `integration-install.ts` | one queue for the installs and removals of a profile, and the pair (`install`, `remove`) the rest of the browser is given |
| `catalogue-feed-url.ts` | the address a feed at `ipfs://<cid>` is fetched at, since a request from the main process reaches no `ipfs:` handler |
| `catalogue-feeds.ts` | `createCatalogueFeeds`: the feed files of the catalogue rows, fetched by content identifier ahead of any need, kept as `integrations/feeds/<cid>.json`, and handed to the matcher; a file no row names any more is deleted |
| `catalogue-service.ts` | `createCatalogueService`: who provides a code, record type, namespace or type, matched on this computer, scored by the Web3 Score level of the matches and ranked; the object published as `ctx.catalogue` |
| `catalogue-sheet-source.ts` | the candidates a sheet lists for a need (a code, or a record type), and what choosing one does (the install question of that site) |
| `find-source-sheet.ts` | the sheet a 'Find one' on a 'no source yet' row of Loading opens: the sources the catalogues list for a record type as a pick-one list with 'Not now' last, or a notice when none is listed or the window is private |
| `catalogue-subsystem.ts`, `catalogue-test-hook.ts` | starts the feeds and the service, publishes `ctx.catalogue`, and the dev-only hook `__orivonDevCatalogue` the end-to-end specs read the cache and a card's 'Find one' through |

**Tied to Electron?** Only `integrations-subsystem.ts` and `catalogue-subsystem.ts`, which publish into the subsystem context (the second also hands `net.fetch` to the feeds). The rest is plain
TypeScript over `node:fs` and runs under plain vitest; `integrations-domain.ts` takes the page bridge's types from
[`../pages/internal-ipc.ts`](../pages/internal-ipc.ts) and nothing else of Electron.

**What it depends on.** [`src/integrations/`](../../integrations/) (the model, the changes, the record),
[`src/contracts/`](../../contracts/), [`src/broker/policy/`](../../broker/policy/) (principals, origins, the standard-code rules),
[`src/broker/adapters/atomic-write.ts`](../../broker/adapters/atomic-write.ts), and
[`src/loader/manifest/integrations.ts`](../../loader/manifest/integrations.ts) (the reader of a pinned declaration and its hash),
[`src/standards/official/`](../../standards/official/) (the modules a row is registered for), [`src/standards/record-types/`](../../standards/record-types/) (the record types Loading lists even when no source gathers one) and
[`src/protocols/resolution/load-order.ts`](../../protocols/resolution/load-order.ts) (the sources of the load order, under Loading in Integrations) and [`src/protocols/builtin.ts`](../../protocols/builtin.ts) (the address a content identifier is served at). It reads the
types of the nodes, the light client and Nym from [`../verifier/`](../verifier/), [`../route/`](../route/) and
[`../../protocols/local-node/`](../../protocols/local-node/), and nothing else of them. The install plan reads the types of
[`src/loader/`](../../loader/) (the first-visit read of a manifest), the modules and the risk table of [`src/standards/`](../../standards/),
and the type of the score lookup in [`../consent/score-softening.ts`](../consent/score-softening.ts) and of the providers in
[`../standards/standard-router.ts`](../standards/standard-router.ts). An install also runs the loader (`fetchForInstall`, `installFetched`, over a store of its own),
the live registry in [`../standards/live-registry.ts`](../standards/live-registry.ts), the decoder runner in [`../standards/`](../standards/) and the two doors of
the broker that take an integration's principal; the question is asked through a function it is handed.
The catalogue reads the verifier's fetch through [`../browsing/score-provider-client.ts`](../browsing/score-provider-client.ts) (`netFetchJson`, in `catalogue-subsystem.ts` only), the Web3 Score through `ctx.websiteScore`, and the sheet through [`../consent/missing-provider-wiring.ts`](../consent/missing-provider-wiring.ts).

**What it must never import.** `electron`, and anything that opens a connection or a window; `catalogue-subsystem.ts` is handed the fetch for the feeds and passes it down.

**Owner stream.** `shell`.

## Design notes

**Two files hold the rows, and a change writes both.** `builtins.json` holds what the person chose for each built-in (its
place, state, default and answer to 'Allow in private windows'); the built-in itself, with what it provides and uses,
comes from the browser at each start. `installed.json` holds the installed rows whole, with the declaration each was
accepted under. A built-in and an installed row share one order, so the order of a key is only right when both files
agree: every write saves the built-ins first, and a start puts a built-in that has a remembered choice where the choice
says. Without that, a built-in with no remembered place would land below an installed row the person put under it. A
choice for a built-in this build did not describe this time is kept, so a built-in that returns is where it was left.

**An installed row is rebuilt, not trusted.** The files are the person's to edit. A row survives a read only when its
declaration reads as exactly one integration by the loader's own reader for pinned manifests, hashes to the hash the row
carries, and makes the principal and the id the row names; its name and scope come from the declaration and the key.
Anything else is dropped and counted in the log, never the whole file. A file that is not JSON, or is another
version, reads as empty and is copied to `<name>.corrupt` first; if no copy can be made, or the file cannot be read, it is
never written over.

**A change is kept before it is announced.** `IntegrationsService` writes the files and only then swaps the rows and
tells the listeners, so a disk that refuses the change (`not-saved`) leaves the registry as it was. Whatever edit is
handed to `change`, the service refuses it when a built-in that was there is not there after: removal is the one thing a
built-in does not allow, whichever path asks (the domain command, a site's Delete, an uninstall, a revocation-list
entry, which turns it off at most).

**The list of Web3 Score providers has one writer, the registry.** `builtins/scores.ts` ships the official provider as a
row of the `web3-score` key, and `scoreSourcesOf` reads the rows that are on, in the person's order, as the providers
`../browsing/mixed-score-client.ts` asks; no setting names one. A profile whose settings file still holds the retired
`web3.scoreProvider` is read by `migrate-score-provider.ts` at each start: a custom address becomes the installed "Your
provider", the only one on and allowed in private windows, with the official provider installed and off (a custom
provider replaces the official one, never joins it), and an empty value turns the official one off. The key leaves the file
only when the row would be read back at the next start (`survivesRestart`): a provider on this computer, a plain-http
address and an `ipfs://` address with a path are held by the registry until the browser quits, so their key stays and
the row is rebuilt at each start.

**The load order is the registry's one list.** The rows of the `data-gathering` type are the order a name's content is loaded
in, across every record type: `builtins/loading.ts` describes the built-in rows with the place and the mode the recommended
order gives them, `loadOrderOf` reads the table back, and `applyLoadOrder` puts rows in modes and places. The type counts its
`order` over all its rows (`ONE_LIST_TYPES` in `../../integrations/registry-model.ts`), so an edit of one record type's rows refills
the places that key held and `moveInList` is the one edit that takes a place among all of them. A profile whose settings file
still holds the retired `web3.loadOrder` is read by `migrate-load-order.ts` at each start: its modes and its order are
written to the rows (a leftover `web3.ipfsSource` reaches it as the order it meant, which the settings store works out), and the key
leaves the file only once the registry has kept the result. A private window never writes it.

**A row from a loopback or plain-http origin lives until the browser quits (T13c).** The registry holds it, the files
never get it, and its record is kept the same way.

**A private session is the same service over copies, writing nothing.** It reads the folder it was given (the built-in
choices copied with the preferences, and the installed rows, records and code grants `../launch/private-integrations.ts`
carried over for the integrations the person allowed), runs the built-ins whose own switch is on, and holds every change
in memory. It refuses what would make it another registry: `install`, `uninstall` and `setPrivateWindows` answer
`private-session`, and so does a `change` that adds or drops a row or touches the switch. The switch is the person's, set
in a normal window. An exclusive group whose active installed row was left out is served there by its idle built-in: the
copier (`../launch/private-integrations.ts`) names each such group in a `handBack` list beside the rows of the private copy's
`installed.json`, and the view reads it. A group the person left with nothing active is not named, so it has nothing active
there, as in a normal window; nor does a named group whose built-ins are all off. A group whose active built-in is kept out of
private windows by its own switch is handed back the same way, with no entry in the list, because the session holds that row.
A copy without the list hands nothing back for an installed row.

**The namespaces before Electron is ready.** `readInstalledNamespacesBeforeReady` reads `installed.json` synchronously, by the
same checks as the service, and answers the keys of the name-resolution rows that are not off. It does not check them
against the namespace grammar or the reserved list: a caller that composes them into a command-line switch has to.

**A built-in is registered by the browser at each start, and its choices are the person's.** `describeBuiltins` lists
every row from `BUILTIN_SOURCES` and `seedBuiltIns` adds the ones that are not there, so a row keeps the order, state
and answer to 'Allow in private windows' the person gave it. A source is a pure function of `BuiltinEnv`. The row of uBlock Origin is described
whether or not the extension is installed, and is off while it is not. No row is ever removed: the service refuses an edit that drops a
built-in, whichever path asks, and a row that is not described at a start keeps its remembered choices.

**An integration's own provider for a code is a record, not a row.** The choice 'answer this code for this integration with that
row' is `providerOverrides` in the integration's record (`grants.json`), the field the router already reads for the caller, so
the page writes no new store and a removal takes it with the record. The choices offered are the rows that provide the code
and are on, the integration's own left out; the first is always 'the browser's choice', which stores nothing, so a later change
to the order of providers still reaches it. A private window changes none of it: the record is the person's.

**The badge is read from one predicate.** The page says 'Verified implementation' only when `isVerifiedImplementation` accepts
the record the install left (every vector that ran passed and at least one expected a value); a run that passed only refusals
shows its count without the badge, and a record without a run says 'Not checked'.

**A row that mirrors something else is read through, never written.** The tunnel is chosen in Settings
(`network.route.kind`) and uBlock Origin in the Extensions page, and each of
those stays the one writer. The load order is not mirrored: its rows are the registry's, written by the Loading view, the
Available networks switch and the migration of an earlier `web3.loadOrder` (`migrate-load-order.ts`). `mirrorBuiltins` puts the rows where those say, at start and at each change, and applies an edit
only when it would change a row. An installed tunnel the person made active is left alone. The extension's own switch,
not the registry file, is what 'enabled' means for uBlock Origin, because an extension loads before the file is written.

**Health is its own row's condition first, then what the row uses.** A node reads its switch in Settings before what the node
says, so 'Turned off in Settings' wins over a stale state. A use is unmet when no row that is on and works provides it; when
no row stands for the code at all, the router's answer decides. Health reads state and never calls a provider, so a cycle of uses cannot make it loop.

**A call is judged by where its arguments go, not by its `effect`.** Every function of a network code has the effect
`network`, reads included, so the effect cannot tell a balance read from a name lookup. `reach-tables.ts` holds a verdict
for each function of each module Orivon ships: `free` (the arguments stay with the provider the person ordered), `sends` (a
read whose argument picks the party it reaches: a name lookup can be read at the name's own gateway, an IPFS or Swarm read
reaches peers the argument chooses) and `writes` (a group in section `write`). A type that holds keys or addresses refuses
anything but `free`; another logic type is let in and the prompt names the channel. A function with no verdict is
unclassified and counts as sending data out, and a test over `src/standards/official/` fails on a function the table leaves out,
so a new official function is judged when it is added. The Ethereum read group counts as `free` on one condition: the calls an
integration makes follow no off-chain lookup, which the channel that carries an integration's calls has to switch off (provisional
until that channel exists).

**A code with no definition fails closed.** A type that has the network is refused a use of a code the browser holds no
definition of, as a type that holds keys is: what the code reaches is not known, and a standard offered in the same plan is
not in the registry until it is installed. A code grant to an integration principal has to re-run `reachRefusals` against the
live registry, since the plan's check ran before the definition existed.

**The plan is a read, and refusals are listed, not thrown.** `buildInstallPlan` writes nothing and answers a plan whose items each carry
their refusals, so a site that offers three integrations can be added in part. Only what stops the whole read (a private window, a site
that cannot be read, nothing offered, an integration the site does not offer) answers a refusal in place of a plan. The private-window
check is the first line, before the loader is asked for anything.

**An install is one question, and what it writes can be taken back.** The runner fetches the site's files into the bundle store, checks every
integration, asks, and only then writes: the bundle pin, the standard in the live registry, the code grants of each integration's principal, each
record, and the rows last as one change. A step that fails takes back the ones before it, newest first, and a bundle that was not there before is
released. An answer that is not 'Add to browser' writes nothing and leaves no file. The same declaration added again is skipped, a changed one is
refused ('declared differently'), and so is a second bundle for a site whose installed integrations run from one.

**Removal is fail-closed in its order.** The host ends and is waited for, the principal's code grants go, and only then the rows and the record, so a
failure part-way leaves an integration that is still listed and still ended, never one that is gone with its grants kept. A standard that
the integration defined leaves the live registry, and the bundle goes with the site's last non-built-in integration. Installs and removals share
one queue, so a removal cannot run between the checks and the writes of an install.

**What an install does not yet cover.** A standard defined in the same install is not in the registry while the plan and the conformance of the
code it defines are judged. The code grants other principals hold on a standard that is removed and then defined again differently are not dropped.

**A catalogue feed is read ahead of any need, by content identifier, and matched here.** `catalogue-feeds.ts` fetches the file a catalogue row names a while after start and when the rows change, keeps it as `integrations/feeds/<cid>.json`, and a need is answered from those files, so nothing is asked of a publisher when a site needs something. A feed at an IPNS key, a web address or an ENS name is refused where a site offers the catalogue (`provider-checks.ts`) and again where the row is read, because each can say something else tomorrow. A private session keeps nothing on disk and has no rows. The sheet names a catalogue by the registry row's name, never the feed's own word for itself, so a feed cannot pass for another catalogue. `ctx.catalogue.findOne(code)` opens the same sheet for a code alone; in this build only the test hook calls it. An entry at `ipfs://<cid>` is matched and not offered, because adding a site reads a manifest at an https origin. Design: [`catalogue-feed.md`](../../../docs/architecture/catalogue-feed.md).
