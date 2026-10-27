# `src/main/web3site-data/`: acting on what a Web3site keeps on this computer

**What lives here.** The three actions of the panel of a row in Settings, Web3sites, that touch a site's data.
`site-files.ts` names the folder `orivon.fs` confines the site to (`filesFolderFor`), says whether it exists
(`filesFolderState`) and makes it through the broker's own file system (`ensureFilesFolder`), so a folder in the older
layout is moved first. `site-busy.ts` says what keeps a site in use (`busy`: `open` for a page of it, shown or in a sleeping tab, `copying` for a
copy of its storage, `background` for a worker alone, or none). `delete-site-data.ts` runs an ordered list of named
steps behind a list of refusals. `site-archive.ts` is the pure half of an export (the format name, the manifest and its reader, the rules for entry names),
`site-archive-runner.ts` reads a site's files folder and writes the zip, and `export-site.ts` runs one export from injected
dependencies. `web3site-data-domain.ts` is the `web3siteData` channel of the Settings page
(`status`, `openFolder`, `export`, `delete`), and `web3site-data-runner.ts` builds the lists on the real machine.

**Tied to Electron**, except `site-files.ts`, `site-busy.ts`, `delete-site-data.ts`, `web3site-data-domain.ts`, `site-archive.ts`, `site-archive-runner.ts` and `export-site.ts`, which
take every dependency as a parameter and run under plain vitest. The runner is the only file that imports `electron`.
Owner stream: `shell`.

**What it depends on.** `electron` (the runner only), [`../site-storage/`](../site-storage/) (the session a site's
storage is in, and whether a hidden copy of it is open), [`../permissions/apps-domain.ts`](../permissions/apps-domain.ts)
(`originOf`, the check every domain makes of an origin), [`../route/`](../route/), [`../site-settings/`](../site-settings/), [`../verifier/`](../verifier/) (`loadChoices()`, the runner only),
[`../../broker/`](../../broker/) (the origin hash, the file system adapter) and [`../../loader/`](../../loader/) (the pin, and
`forgetServingFor`), [`../site-storage/`](../site-storage/) (the copy of a site's storage an export carries) and `adm-zip`.

**What it must never import.** [`src/renderer/`](../../renderer/) code.

## Design notes

**Delete also ends the site's offline download.** An allowed app's download goes on after its tab closes, so the first step
asks the first-visit keeper to forget the origin: its download is cancelled, and nothing it staged is pinned afterwards.

**Delete is a plan, not a function.** `deleteSiteData(plan, origin)` checks every refusal in order, then runs every
step in order. A refusal returns the words of its reason (read after "Orivon did not delete anything:") or null; the first that gives words stops everything, and the reply carries them. The page shows them, and reads the site's status again so that a site in use also shows the note. A step that throws is logged
and named in the reply, and the steps after it still run: a site half-deleted must not stay half-served. The runner
builds the plan in one place, in this order: stop its offline download, stop serving the site (its handler is retired even when its pin answered
for it, because the pin is going), forget its grants (`Broker.forgetOrigin`: grants, picked paths, registration, version
floor, remembered refusal and the site's own code grants), forget what other stores keep per site (the kinds of link
it opens, approved devices, its tunnel, its site settings), forget where the person chose it loads from (`loadChoicesStep`) and the broad grants it may keep when it loads from a server (`confirmedGrantsStep`), clear its browser storage, remove its files and kept copy
from disk, and tell the Settings page.

**Three places a later store, view or reason plugs in, each by adding one entry.**

- A store that keeps something per site adds a named step to `deleteSteps` in the runner, at the place in the order where
  it must run. A step's `name` is what a person reads after "Orivon could not delete everything:".
- A hidden view that runs a site's code without a tab of the person's adds a predicate to `ignoredViews`, so its page is
  not counted as a tab of the site. The hidden document that copies storage is the first (`isStorageDocument`).
- A reason to keep a site's files adds a refusal to `refusals`; it returns the words of the reason, or null, as the first point says.

**Browser storage is cleared with the origin, except in a partition of the site's own.** The shared session holds many
sites: `clearData({ origins: [origin] })` there removes that origin only, as the site-info popover does. A site served
from its pin (or by the verifier before its pin lands) has a partition of its own that holds nothing else, which is
cleared whole. Asking for a partition creates it, so it is asked for only when a pin is on disk or a handler served the
site this run. Each tunnel profile session that the route store names the site in is cleared by origin too, made this run or not, and the record is dropped once the storage is gone. Clearing removes the origin's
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
