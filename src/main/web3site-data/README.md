# `src/main/web3site-data/`: acting on what a Web3site keeps on this computer

**What lives here.** The actions of the panel of a row in Settings, Web3sites, that touch a site's data.
`site-files.ts` names the folder `orivon.fs` confines the site to (`filesFolderFor`), says whether it exists
(`filesFolderState`) and makes it through the broker's own file system (`ensureFilesFolder`), so a folder in the older
layout is moved first. `site-busy.ts` says what keeps a site in use (`busy`: `open` for a page of it, shown or in a sleeping tab, `copying` for a
copy of its storage, `background` for a worker alone, or none; the web contents of an integration's host are never a page of the site, so one that runs for it in the background leaves it not busy). `delete-site-data.ts` runs an ordered list of named
steps behind a list of refusals. `site-archive.ts` is the pure half of an export (the format name, the manifest and its reader, the rules for entry names),
`site-archive-runner.ts` reads a site's files folder and writes the zip, and `export-site.ts` runs one export from injected
dependencies. `import-folder.ts` lists a folder to import and copies it, `files-swap.ts` replaces the files folder in two renames,
`site-archive-reader.ts` opens and proves an export before anything changes, `import-questions.ts` words the questions, and
`import-site.ts` runs one import (the choice, a folder or an export) from injected dependencies.
`integration-steps.ts` builds the steps of a Delete that take the ticked integrations away and spare the rest, over injected dependencies
(for a site that holds a row of `installed.json` this build cannot read, which every site does while a row names no site, it names no library, lets go of
no shared copy, spares the files and wallet choices of the principals the row names, and when it names none forgets the site's own wallet choices and
none of its integrations'; `sparedNoter` notes it once for the report; for records of `grants.json` and rows of `installed.json` this build cannot read it adds a first step,
`keptRecords`, which sets them aside as the Health view does when the person left the row ticked, and spares them otherwise; with the row ticked it names the
libraries the site added, since setting the rows aside frees the site, and the release it owes is written down before the rows go),
and `delete-plan.ts` is the order every step of a Delete runs in (`deleteStepsOf`, over a record that names each step, so one cannot be left
out or moved without a test failing) with the step that forgets where the site was chosen to take links. `feed-principals.ts` says whose Swarm feed keys a Delete
drops.
`published-status.ts` reads the folders a site published from this computer and what the person's pinning service holds of each, for the panel,
over injected sources. `web3site-data-domain.ts` is the `web3siteData` channel of the Settings page
(`status`, `openFolder`, `export`, `import`, `openSite`, `delete`), and `web3site-data-runner.ts` builds the lists on the real machine.

**Tied to Electron**, except `site-files.ts`, `site-busy.ts`, `delete-site-data.ts`, `delete-plan.ts`, `integration-steps.ts`, `feed-principals.ts`, `published-status.ts`, `web3site-data-domain.ts`, `site-archive.ts`, `site-archive-runner.ts`, `site-archive-reader.ts`, `export-site.ts`, `import-folder.ts`, `files-swap.ts`, `import-questions.ts` and `import-site.ts`, which
take every dependency as a parameter and run under plain vitest. The runner is the only file that imports `electron`.
Owner stream: `shell`.

**What it depends on.** `electron` (the runner only), [`../site-storage/`](../site-storage/) (the session a site's
storage is in, and whether a hidden copy of it is open), [`../permissions/apps-domain.ts`](../permissions/apps-domain.ts)
(`originOf`, the check every domain makes of an origin), [`../route/`](../route/), [`../site-settings/`](../site-settings/), [`../wallet/`](../wallet/) (`walletServices()`, the runner only), [`../verifier/`](../verifier/) (`loadChoices()`, `principalsKeepingFor` and `forgetCodeFiles`, the runner only), [`../integrations/`](../integrations/) (`installedFrom`, `providedBy`, `librariesOf`, `extensionsCarriedFrom` and the removal `ctx.integrationInstall` carries), [`../libraries/`](../libraries/README.md) (`LibraryStore.forgetSite`, which rejects with `NoRoomToProtect` when the list of shared copies has no room to record a Delete, and the sentence the step tells then), [`../newtab/`](../newtab/) (`restoreListGrant`), [`../install/`](../install/) (`site-extensions.ts`, which lists the extensions a site's declarations installed, the runner only), [`../extensions/`](../extensions/) (the removal `ctx.extensions` carries, the runner only),
[`../../broker/`](../../broker/) (the origin hash, the file system adapter, the principal and standard-code parsers and the `orivon.use` plan and grant types) and [`../../loader/`](../../loader/) (the pin, and
`forgetServingFor`), [`../site-storage/`](../site-storage/) (the copy of a site's storage an export carries), [`../extensions/unpack-runner.ts`](../extensions/unpack-runner.ts) (the bounds and the entry check an archive passes), [`../permissions/app-switches.ts`](../permissions/app-switches.ts) (the path a permission is switched on through), [`../consent/`](../consent/) (`code-grant-words.ts`, the words and risk of a code row, `risk-scale.ts`, the type of the softening facts, and `code-grant-facts.ts` in the runner) and `adm-zip`.

**What it must never import.** [`src/renderer/`](../../renderer/) code.

## Design notes

**Delete also ends the site's offline download.** An allowed app's download goes on after its tab closes, so the first step
asks the first-visit keeper to forget the origin: its download is cancelled, and nothing it staged is pinned afterwards.

**Delete is a plan, not a function.** `deleteSiteData(plan, origin)` checks every refusal in order, then runs every
step in order. The runner builds the plan again for each Delete, from what the person ticked (`stepsFor(choice)`). A refusal returns the words of its reason (read after "Orivon did not delete anything:") or null; the first that gives words stops everything, and the reply carries them. The page shows them, and reads the site's status again so that a site in use also shows the note. A step that throws is logged
and named in the reply, and the steps after it still run: a site half-deleted must not stay half-served. The runner
builds the plan in one place, in this order: stop its offline download, stop serving the site (its handler is retired even when its pin answered
for it, because the pin is going), forget its grants (`Broker.forgetOrigin`: grants, picked paths, registration, version
floor, remembered refusal and the site's own code grants), forget what its code asked the IPFS node to keep (`keptFilesStep`), forget what other stores keep per site (the kinds of link
it opens, approved devices, its tunnel, its site settings), forget where the person chose it loads from (`loadChoicesStep`) and the broad grants it may keep when it loads from a server (`confirmedGrantsStep`), forget how it was connected to the wallet and the address choices kept for it (`walletConnectionsStep`), forget the integrations it ran for itself (`onTheFlyStep`: the remembered choice, the grants and the host, which is ended and its session cleared), remove the integrations the person ticked (`integrationsStep`, which ends each one's host before it removes anything else of it, and forgets the version of the site the person turned down once none is left), forget what the wallet spared of the ones that went, say so when the node kept what a removed integration had asked it to keep, delete the lasting IPFS addresses the site and its integrations made when the person ticked that row (`addressesStep` in `address-steps.ts`, run right after the files the integrations left), give a dashboard that stays in use its list back, forget the calls it and its integrations made to the person's AI models (`modelCallsStep`: the record names the site that asked), remove the extensions the person ticked (`extensionsStep`), clear its browser storage, remove its files and kept copy
from disk, and tell the Settings page.

**Lasting IPFS addresses are one more row of the question.** A site, or an integration it added, that made an IPNS key in the node is asked about as one row,
"Its lasting IPFS addresses (N): the sites you published under them stop being updatable", ticked unless the person unticks it, with the count and never a name or a
label (`addressesQuestion` in [`address-steps.ts`](address-steps.ts); a node that cannot be counted shows the row without a number, and a site with none, or a private
window, shows no row). The request carries `remove.addresses` only when the row was shown and ticked, so a request without it keeps the keys. Ticked, `addressesStep` deletes
every key of every principal of the site in every scope through the verifier's `key-delete`, which only main can send, and the principal leaves the record of who made a
key once none remains; unticked, it keeps them and says so in a line under the row. A node that cannot be asked (off, announcing off, keys locked) or a record that cannot be
written keeps the keys, reports the entry as not done in a sentence of its own with no Try again, and writes the debt down so the next start pays it
([`../verifier/key-forget.ts`](../verifier/key-forget.ts)). The step counts its outcomes into `orivon://report` (`../verifier/forgotten-stats.ts`) without a key, an address
or a label.

**Feed keys follow the integrations ticked.** A feed key is the only way to update a Swarm feed, so a Delete that ticked the keys drops those of the site's own principals (the
site, and the ones that kept files) and of the integrations the person ticked, never those of an integration that stays installed (`feedKeyPrincipals`). The step runs after the
removals: which integrations are still installed is read then, so one whose removal was refused keeps its keys too. The question counts every feed (`swarmFeeds`) and says how
many belong to integrations installed from the site (`integrationFeeds`), so its row reads "and those of the integrations ticked above" when there are any.

**Three places a later store, view or reason plugs in, each by adding one entry.**

- A store that keeps something per site adds a named step to `deleteSteps` in the runner, at the place in the order where
  it must run. A step's `name` is what a person reads after "Orivon could not delete everything:".
- A hidden view that runs a site's code without a tab of the person's adds a predicate to `ignoredViews`, so its page is
  not counted as a tab of the site. The hidden document that copies storage (`isStorageDocument`) and the host an integration of the site runs in (`isIntegrationHost`) are the two so far: the second keeps a site whose integration runs in the background from reading as open to Delete, Export's storage copy and Import.
- A reason to keep a site's files adds a refusal to `refusals`; it returns the words of the reason, or null, as the first point says.

**Browser storage is cleared by origin, and its cookies by exact host, except in a partition of the site's own.** The shared
session holds many sites, so `browserStorageStep` clears there every kind of data of the origin except cookies
(`clearData({ origins: [origin], dataTypes })`), and removes the cookies of the origin's host with `removeHostCookies`
(`../site-storage/`): Electron removes cookies filtered by origin for the whole registrable domain, which would sign the person out of
every sibling site (`mail.example.com` when `docs.example.com` is deleted). A site served
from its pin (or by the verifier before its pin lands) has a partition of its own that holds nothing else, which is
cleared whole. Asking for a partition creates it, so it is asked for only when a pin is on disk or a handler served the
site this run. Each tunnel profile session that the route store names the site in is cleared the same way, made this run or not, and the record is dropped once the storage is gone. Clearing removes the origin's
service worker registrations, so a page of the site that opens afterwards finds none. A worker can still run after its
tab closed (`session.serviceWorkers.getAllRunning()` lists it), and Electron has no call to stop one, so a running
worker alone does not refuse a delete. That the browser then stops the removed worker once it is idle is *provisional*: it was not measured, because the test harness keeps an attached worker from idling. A real port's worker, read in a browser nothing is attached to, settles it.

**The emptied partition folder stays.** The partition's data is cleared; its folder under `Partitions/` is left, because
the cleanup of partitions without an app runs once per profile start.

**`openFolder` makes the folder first.** A site that holds an `fs` grant but has not written yet has no folder, and
opening a path that does not exist shows an error in the system's file manager. A site with no folder and no `fs`
grant gets a reason instead. `shell.openPath` is read when called, so a spec can replace it and nothing opens on the
screen. A private window refuses: its files are deleted when it closes.

**An export is a list of reads, then one write.** `createExporter` asks where to save, reads the files folder (every byte
counted against `MAX_EXPORT_BYTES` before it is read, because the zip is built in memory), copies the storage, collects the
permissions and the offline reference, and only then writes `<name>.partial` beside the target and renames it. A save
that fails leaves no file. The site's browser storage is copied only when `busy` says nothing keeps the site open or running,
and the answer is asked again after the copy: a tab opened meanwhile drops the copy, because what it read could be older
than what the tab wrote. Why storage waits for the tabs to close is in the storage format's ADR; the archive's own rules
are in [`docs/architecture/site-export-format.md`](../../../docs/architecture/site-export-format.md).

**A store that keeps something per site adds it to an export in one place**: a field of `permissions` in `site-archive.ts`
(a list the reader ignores when it does not know it), and its collection in the dependencies of `createExporter`.

**A folder import fills the files folder and nothing else.** It is for a person bringing the data folder of a site's original
desktop app (a chat client's home folder, for one). A desktop app's own browser database (the IndexedDB or LevelDB of a
Chromium app, such as Element's) is not read: the question and the status line say so, and neither the site's browser
storage nor its permissions are touched.

**What a folder import refuses is decided before it asks.** `walkImportFolder` looks at every entry without following a
link and stops at the first thing it will not take: a symbolic link or junction, a device, a pipe or a socket, a name the
computer cannot hold (a reserved or forbidden name on Windows), more than 50 000 entries, or more than 1 GiB of files. A
site that declared `fs.quotaBytes` refuses a larger folder too. Each file is looked at again just before it is copied, so
one that became a link after the walk stops the copy.

**The files folder is replaced by two renames, never emptied first.** `replaceFilesFolder` makes the live folder through
the broker's own file system (so an older layout is moved first), stages the copy in `files.importing-<random>` beside it,
and only then renames `files` to `files.replaced-<random>`, the staged folder to `files`, and removes the old one. A failure
before the second rename removes the staged copy and keeps the live folder; a failure on the second renames the old folder
back. A crash between the two renames is the one case that leaves the site without a `files` folder: its files are then in
the `files.replaced-*` folder beside it (one level above the folder **Open folder** shows); deleting the empty `files`
folder that opening it made and renaming `files.replaced-*` to `files` brings them back. Nothing sweeps those leftovers at start; a delete of the site removes them with the rest. The busy answer
is read again after the question, so a tab opened while the person was reading it stops the swap, and once more after the copy is
staged, right before the first rename (`SwapOptions.busy`), so a tab opened while a large copy was written stops it too and the staged copy is removed. The broker measures a
site's files once per run, so the quota it enforces keeps counting the files that were there before the swap until the next
start, the same as for files changed through **Open folder**.

**Import asks what the person holds first.** One button, and a question that offers an export made by Orivon, a folder or
a way out. An export is read whole by `readSiteArchive`, which refuses anything unsound before the person is asked, and the
browser storage in it is checked whole before the question too (`checkSiteStorage`), and the question states the counts that check read from
the index, never the manifest's own. The order after the question is files, storage, then
permissions, with the busy answer read again before the files are swapped and right before the storage is emptied. A step
that fails after the files were swapped is reported by the reply (`storage: 'busy'` or `'failed'`), never as a failed
import: the files are in.

**An export brings no permission by itself.** `restorePermissions` offers one switch for each archived permission that a
row of the site's current manifest can turn on, and gives the ones left on through `AppSwitches.set`, the path the
Settings switch takes, which refuses what the manifest does not declare. A site Orivon has not registered since it started
has no manifest to bound a grant, so nothing is asked and the status line says to open the site once and import again. The
archived declines are recorded with the broker's union (`addDeclinedCapability`), only after the person pressed Give. The
question's detail, not its note under the switches, names the permissions not offered and the kinds of link not restored,
because the note shows only while a switch is off.

**The code grants an export carries ride in the same question, under the same gate.** `codeGrantsOf` writes the remembered rows
of the site's own principal and nothing else, so an integration's grants and an Only this time grant never leave the
computer. `archivedCodeOffer` turns what `broker.use.plan` says of the archived codes into rows with the words of the code
prompt (`describeCodeGrant`, shown at the table's level and never softened by the site's score), offering only groups the archive
named and the site does not hold. A code the registry does not describe has no row; it is named under the message. The
person's Give remembers the groups left on through `broker.use.grant`, the call of the Allow on this site button. Like the
permissions, the question is asked only for a site registered this run.

**The declared quota is checked against the manifest the broker knows, else the pinned one.** A site not registered this run
has no broker manifest, so `quotaBytes` falls back to the manifest of the kept copy (`loader.manifestFor`); where neither
knows one, the quota is not checked for that import.

**The reader accepts what Export writes.** It refuses more than `MAX_EXPORT_ENTRIES` entries (the most files an export
lists, the manifest, the three fixed storage documents and every page of every store), not the 10000 of the extension
unpacker. The byte and ratio bounds are the unpacker's: an export whose files compress more than 100 times over its own
length (for instance a site holding large, mostly empty files) is refused as damaged, and such a site is moved with Open folder.

**Cookies are removed by exact host.** An import replaces, and a delete removes, the cookies of the site's host and no others:
those of a parent domain and of a sibling host that share a name are left alone (`removeHostCookies` in `../site-storage/`). A
cookie the site set for its parent domain (`Domain=example.com`) is therefore not the site's to delete: other sites of that domain
read it.

**Delete lets go of what the site's code kept in the IPFS node.** A site with the store group of `IPFS_0_1` pins files in a
partition of the node that is its own (`code:<principal>`, or `code:<profile>:<principal>` in a tunnel's profile,
`../verifier/code-partitions.ts`), exempt from eviction and counted against the pin budget. `keptFilesStep` runs once, after
the site's grants are gone, for the site's own principal and each integration of it that asked the node to keep something and is not
installed (an installed one is spared: its own removal lets go of what it kept, when it is ticked, and `removedFilesStep` and `removedFoldersStep` name
what the node or the disk would not let go of): it
lets go of every pin the node lists for the principal in the shared partition and in each profile's, whatever profile the site
runs in now, listing again until none, and then retires the principal's partition, so blocks the node holds as cache (what the site read, what an
unpinned file leaves) are no longer under a name the site can ask for. The node is reached only for a principal recorded as
having asked it to keep something, because asking starts the verifier host and the node: a plain page's delete never does. The
step is named *files kept through IPFS* when it fails, and the partition is retired even then. The Swarm chunks the verifier host kept on
disk for the site (its page's partition, and each partition the step retires) are queued for deletion in the same step and handed to the host
when it listens, at the latest at its next start (`../verifier/README.md`); that never fails the step. The partition of the website
itself (`<origin>`, where the pages it loads are cached) is not retired here: see the security model's row for what that leaves.
What an integration's own page kept under the site's stamps (a reader's chunks and feed floors, a node page's pins) is let go of by that page, told by the one sender when the stamp is retired (`../integration-host/forget-sender.ts`): at once while its host runs, and
**when it next runs** otherwise, for a host asleep or one the person holds Off. The same holds for Clear, which tells every host that was ever handed a stamp that all are retired, so what a lost or trimmed stamp named goes too.

**Delete offers what the site added to the browser, and takes away only what the person ticks.** The status of a site carries
`providedIntegrations` and `providedExtensions` (id, name and the kind in words): the integrations it added, once each, and the
extensions its declarations installed (`extensionsCarriedFrom`, from the extension registry's install source); a link-scheme row the
browser made to remember a chosen app, and a library, are no item (`libraries` only names the libraries). The armed Delete lists
each with a box that starts unticked, so an item stays in the browser unless the person ticks it, and the request carries the ids
ticked (`remove.integrations`, `remove.extensions`). `choiceOf` reads them as a list of strings of bounded length; an id the site did
not add is ignored by the step, so one site's Delete cannot remove another site's items. `integrationsStep` removes each ticked
integration through the removal an install is taken back by (`ctx.integrationInstall.remove`), after the site's own grants and choices
and before its browser storage, so nothing that goes runs on over data that is gone; `extensionsStep` removes each ticked extension
through the removal the Extensions view uses (`ctx.extensions.uninstall`). Each step tries every ticked item even when one is refused,
and fails, named *integrations* or *extensions*, when any was. A site's integration that runs for that site alone (never added to the
browser) is not an item: `onTheFlyStep` still ends it with the site.

**What stays when an integration is kept.** A kept integration stays installed and keeps what it holds under its own name: its row and
the record of what the person accepted, the code grants it holds as `integration:<origin>#<id>`, its host, the files it runs from, what
it asked the IPFS node to keep, and its wallet connection, switch-offs and address choices. The steps that forget something per site
spare every integration still installed when they run, ticked or not (`installedFrom` reads them from the registry of the window the
Delete is made in, so a private window spares what the private window carries, which is only the integrations allowed there, though
its listing of what the site added shows none): `keptFilesStep` leaves the pins to the removal,
and `Connections.forget(origin, keeping)` leaves the connection and choices, because forgetting a choice while the grant stays would
hand the integration the main address. A ticked integration whose removal is refused is still installed and keeps both, and the Delete
reports *integrations*; one that went has its connection and choices forgotten after the removal (`forgetPrincipals`), and a removal
that could not make the node let go of its pins still removes it and the Delete's report carries the sentence about the files the node kept, with no Try again,
since the record of which partition each principal kept files in (`partitions.retire`) is retired even when the node refuses, and a
second Delete finds no principal that kept anything. While the wallet could not read its file of connections, the connection and address choices of the site, and of the integrations removed with it, are not forgotten, and the Delete
reports it with the sentence in `later` (`CONNECTIONS_NOT_READ_WORDS`), which says to set the file aside under Wallet > Connections first and has no Try again: no second press can change
what only the set-aside changes. The principals of the removed integrations whose connections are owed are kept in memory by the runner (`OwedPrincipals`), and an entry goes once
`forgetPrincipals` returned or the wallet wrote the forget down (`ConnectionsOwed`): the wallet pays that debt at the first start that reads its file and drops it when the
file is set aside, so forgetting a principal added again since never erases what the person made. A forget the wallet could neither make nor write down, any other
failure, and a wallet not started leave the entry to the site's next Delete in the run, which skips an integration installed again since. A debt across a restart is the wallet's. Clear data names the unread file as the cause (`walletConnectionsBlocked`) and not the connections alone. A Delete and Clear data spare the Account use and the remembered choice of a principal that a record
this build cannot read holds and that names its site (`keptByNamedRecord`), as they spare its code grants; a record that names no site keeps every integration from running but is no site's, so
they forget them all the same. The steps that forget the files an integration's code kept in the IPFS node and the wallet connections of the site's integrations read the same named set
(`namedUnreadPrincipalsOf`): a record or a row that names no site spares no integration of the site in them either. Clearing Cached files under Privacy lets go of them, and clears the whole IPFS store, other
sites' and integrations' files included, and the Delete says so. A kept integration keeps its own lasting addresses too: `addressesStep` asks about the
principals of the site and of the integrations that go, never of one that stays installed (`installedPrincipalsOf`). The version of the site the person kept the old one of is forgotten only when no
integration of the site stays (`releaseIfLast`, below).

When the wallet cannot read its connections file the wallet step is not named as failed: `Connections.forget` and `forgetPrincipals` write the forget down, forget the
address choices at once and throw `ConnectionsOwed`, and the Delete says in `CONNECTIONS_OWED_DELETE_WORDS` what went and that the rest is made at the first start that reads the file; a forget
that could not be written down is `CONNECTIONS_NOT_READ_WORDS`, with the way out (set the file aside, then delete again). Neither is offered a Try again.

Two things a kept integration uses are filed under the site's origin and not its own, and the plan gives them back. The list a dashboard
in use reads is a code grant of the site's origin, which `Broker.forgetOrigin` takes with the rest, so a dashboard that is still
installed and in use is granted it again after the removals (`restoreListGrant`, the grant that choosing the dashboard gives), when the
site held it before the Delete (`dashboardHeldStep` notes it before the permissions step): a list the person had switched off stays off. The
app the person chose for a kind of link is forgotten with the site, but an installed integration that takes the links is not a choice
and stays the active row (`SchemeChoices.choicesOf` names only the choices the browser remembers).

A library is no item of the Delete: it can be neither kept nor removed on its own. It goes when no other row of its site is left
here, a widget included and the row that remembers a chosen app not (a Delete lists neither that row nor a library), with the files the site ran from and
the version the person kept the old one of. `releasedStep` (*libraries and files its integrations left*) asks `releaseIfLast` for exactly that,
after the removals, so it also sweeps a site whose only install is a library; the files go first, so whichever step could not be made leaves the site
where it is found again, by a library row or by its pin. A step carries `later` when the report tells a sentence in place of the step's
name and the page offers no Try again: the report then holds the sentence in `later` and not the step in `failed`. That is how the page words the
files the IPFS node kept, which a second Delete cannot reach once the record of which partition each principal kept files in is retired, and a
release that could not finish, which a second Delete of a site still listed does run again and which Orivon asks again at its next start for every
site written down as owed one (`releaseLeftovers`, from `releases-owed.json`), never for a site that merely looks empty. When the rows were not read whole, `releaseIfLast` removes nothing and answers `stuck` for a site that seems to hold libraries or files, so the Delete does not claim they went and the first start that reads the rows whole makes the release. When the site is not on that list, because it holds a library the question did not name or because the entry could not be saved, a release that is cut short answers `unfinished`, as does one made with no list of releases owed, and the report holds a sentence of its own (`Told`): Orivon does not try again at its start, and deleting the site again tries once more while the site is still listed in Settings, since the Delete asks only once no integration of the site stays and a library row is shown nowhere. The question names the libraries of the site (`libraries` in the status, each with its id): under the rows it says whether they go, which they do once no integration of the site stays, and the request carries the ids it named. `deleteData` releases only those, bounded when the request arrives to the libraries the site holds (`namedLibraries`), so a page cannot name one of another site or one the browser did not show for it (`installBackedDeps`, `sparedCopies`): a library an install adds while the Delete waits its turn, or after the question was shown, is the person's and stays, with its shared copy, and the site is kept off the list of releases owed so a start does not release it. The exception to all of this is a widget: it runs as the
site, with the site's permissions, storage and offline copy, which go with the site, so a kept widget starts over like the site's next
visit. A site that added integrations but holds no permission and is not kept offline is not listed in Settings > Web3sites, so its
integrations are removed in the Integrations page.

A Delete that spares what a row this build cannot read may own says so for the report (`delete-spared`, or `delete-spared-past-cap` when only readable entries past the most this version reads hold the site), once for the Delete, however many steps spare, and only
when a step ran and spared something (`stepsThatSpare` builds the steps that can over one `sparedNoter`). The steps that spare are the one that keeps the files
of a principal the row may name, the wallet step (the connections and marks, and the per-site address choices, of such a principal), the shared libraries
step (a shared copy the site was served that the Delete would have let go of: not one an integration of the site that stays keeps anyway), and `releasedStep` when `releaseIfLast` answers `stays` only for that row, with no integration of the site left
and a library or the folder of the site's files still there.
