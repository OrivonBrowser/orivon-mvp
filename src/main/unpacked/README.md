# `src/main/unpacked/`: integrations loaded from a folder on this computer

**What lives here.** The pieces that let a developer load an integration from a folder as the install loads one from a site, without the folder
ever being a site. The folder is read once into memory and served to the install at an origin no site can hold
([`../../integrations/unpacked-origin.ts`](../../integrations/unpacked-origin.ts), under `unpacked.invalid`), so what runs is the pinned copy taken at
one moment and never the live folder. Adding a folder and reloading it are the install and the update the integrations directory already runs: this
directory swaps only where the files come from, who is said to publish them and how the question names them, and records which folders were added.
Two files outside this directory import it: the install's subsystem (`../install/integration-install-subsystem.ts`), which builds the one runner of a window that keeps a profile and publishes it in a slot (`../registry-unpacked.ts`), and the page's commands (`../integrations/unpacked-commands.ts`), which hold its type and never build one. No request carries anything that reaches the install's own entry points: a page, a message or a test hook cannot ask for it, and only the Unpacked view's commands reach the runner, through the slot.

| File | Job |
|---|---|
| `unpacked-install.ts` | `createUnpackedInstall`: `add(path, caller, signal)`, `reload(origin, caller, signal)`, `remove(origin, caller, signal)`, `list()`, `folders()` (the folders the list draws a card for, with no folder read: what a row's site and a count need) and `lastOutcome(origin)`. An add of a folder with no rows is the install question; an add of one that has rows is a reload; a reload of a folder whose rows are gone installs it afresh. A reload reads what the folder declares now (`folder-changes.ts`) and takes three steps. An entry the folder no longer declares is removed once the person presses Remove in a question of its own (the update path refuses to move files under an entry the folder dropped, so these go first). The entries already loaded move by `integration-updates.ts`'s `reload`: nothing is asked when only code changed, and the update question is asked when a declaration widened. An entry the folder gained is installed by the install, which asks the install question for those entries alone; an entry that did not change keeps what it was allowed. An entry the install would refuse stops the reload before any step, so a folder that fails the install's checks leaves what runs as it was. A step the person declines, or a check that fails after an earlier step, leaves that step done and the words say so; the next reload takes up the rest. The count a loaded outcome carries is every entry the folder holds, and the last try's `changes` says what a reload added, updated and removed. The result is a `FolderOutcome` (`loaded`, `unchanged`, `cancelled` or `refused`, with the words and the check's detail for the developer); a refusal is noted for a report (`unpacked-refused:<code>`, its note's id kept as `problem` of the folder's last outcome) and shown on the folder's card while the folder is as it was refused. A reload that finds nothing to move for the very files tried settles them, so the card reads as loaded and not changed. The folder's record is written only after the install succeeds. A folder whose first add was refused (its real path resolved, so it has an origin) is kept in memory with its path, never in the store: `list()` ends with its card (state `refused` with the try's words and detail, no integration, the hash only when the files could be hashed), `folders()` names it so Reload (which tries again from that path), Remove (which forgets it and its last try), Show folder, Copy log and Report this problem work as for any card, and a relaunch forgets it. A cancelled try, or a load, lets the entry go |
| `folder-changes.ts` | `changesOf`: the entries a folder declares now against the ones installed from it (gained, dropped, changed declaration); `declaresWhatIsLoaded`, which keeps a card from saying it is as loaded while the folder declares more or less than what is installed; the removal question and the words of a reload's result. Pure |
| `unpacked-runner.ts` | `unpackedRunnerDeps`: the install's own deps with the parts a folder swaps. The manifest and the files come from the folder's memory (`../shipped-bundle/files-fetch.ts`), the bundle store pins the folder's files, nobody is said to publish them (`unobservable`, so no later look compares a publisher), no provider has rated them, the question names the folder (`source`), and `unpacked: true` lets the plan accept the folder's origin. The site's update look and the site's extensions are removed. Nothing else is replaced |
| `folder-read.ts` | `readFolder(path)`: the real path, the files (`folder-files.ts`), the origin made from the path, the manifest and the bundle hash of the listed files, or why the folder is refused, in words for the person who made it |
| `folder-files.ts` | `readFolderFiles(realPath)`: the files of a folder by canonical path, or why it is refused. A symbolic link or a file that is neither a file nor a folder is refused, a name that starts with a dot is left out (but the `.well-known` folder at the top), a name no site could serve is refused, and the folder may hold no more than the bundle's own caps allow (`MAX_BUNDLE_ENTRIES`, `MAX_BUNDLE_BYTES`, `MAX_ASSET_BYTES`) |
| `unpacked-store.ts` | `createUnpackedStore`: `<profile>/integrations/unpacked.json`, `{ version: 1, folders: [{ origin, path, bundleHash, addedAt }] }` for the folders that loaded (a refused first add is no row, so a profile that never loaded a folder has no file), read when first asked and written only when it changes. A file it cannot use is copied beside itself, as the integrations stores do; with no profile folder (a private window) it is in memory only |

## How the page reaches it

The Integrations page's domain (`../integrations/integrations-domain.ts`) dispatches every `unpacked.*` request to `../integrations/unpacked-commands.ts`. The runner is the slot's, read at each
ask; the setting is `developer.unpackedIntegrations` (off by default), which the commands read and `unpacked.setOn { on }` writes: that request is the one way the page turns it on or off, and the
settings service does the writing, so the Settings page and a report see the same value. A change of the setting raises the page's change event, so an open page redraws.

| Request | Answer |
|---|---|
| `unpacked.list` | `{ on, folders: [{ origin, path, basename, host, bundleHash?, declarations: [{ id, name, providerId }], state, lastOutcome? }] }` (`bundleHash` is absent for a folder whose files could not be hashed; `name` is the integration's own name, the one its rows in the Installed list wear); `{ on: false, folders: [] }` while it is off or in a window that holds no folders |
| `unpacked.add` | opens the folder picker over the window of the tab that asked, then the runner's `add`: `{ kind: 'loaded', origin, ids, bundleHash, words }`, `unchanged`, `refused` (with `words` and the check's `detail`) or `cancelled` when the picker was closed or the question was |
| `unpacked.reload { origin }`, `unpacked.remove { origin }` | the runner's `reload` (the same outcome shapes) and `remove` (`{ ok: true }`, or `{ ok: false, reason }`) |
| `unpacked.showFolder { origin }`, `unpacked.report { origin }` | the file manager at the folder's own path, and the report page at the note of the last refusal (the plain form when none was noted) |
| `unpacked.log { origin }` | `{ ok: true, copy }`: the text "Copy log" copies |
| `unpacked.setOn { on }` | `{ ok: true }`, or `{ ok: false, reason: 'failed' }` when the setting did not take the value |

**The card.** The Unpacked view draws one card per folder. Its title is the name of the integration the folder declares (the names of its declarations when it holds
several, each once, joined by commas); a folder that declares none, such as one refused before its manifest was read, is titled with its own name, because nothing else
names it. The folder's path is the first detail line (`Unpacked` and the path), so two folders whose sites both sit in a `site/` folder are told apart by where they are, and a line of a
report is matched to its card by the host the card shows (the report keeps that host whole, [`../diagnostics/`](../diagnostics/README.md)). Reload and Remove show
that they are working until the request ends: the pressed button reads `Reloading...` or `Removing...` and is marked busy, and every button of the card is disabled meanwhile, so
a second press cannot start a second request. Remove is worded as it is on every row of the page (`Remove`, then `Press again to remove`).

While the setting is off every request but `unpacked.list` and `unpacked.setOn` answers `{ kind: 'unavailable', words: 'Unpacked integrations are off' }`, and with it on in a window that holds no folders (a private window), `{ kind: 'unavailable', words: 'Unpacked integrations are not available in this window' }`. An origin that is no folder the list holds (written down, or refused at its first add) answers `wrong-state`, and a request that names none `invalid-request`. The snapshot of `list` carries `unpacked: { on, count }`, and each row of a folder's integration draws `Unpacked · <folder name>` where a site is drawn. The update watch never asks the network about a folder (`../install/watch-paused.ts`); a reload is the only look at one.

The words that name a folder in a question and in a row (`UNPACKED_SOURCE_FACT`, `unpackedOriginLine`, `unpackedSite`) are in
[`../integrations/unpacked-words.ts`](../integrations/unpacked-words.ts), so the install and update questions and the page's rows draw them without
importing this directory. The files the bundle hash covers, and the files served as a site, are not here either: `../shipped-bundle/listed-files.ts` and
`../shipped-bundle/files-fetch.ts`, which the pre-installed sites use as well.

An integration loaded from a folder never runs in a private window (`allowedInPrivateWindows` in [`../../integrations/registry-model.ts`](../../integrations/registry-model.ts)),
and the plan refuses its origin unless the deps made here say a folder is being installed (`install-plan.ts`). The one place `unpacked: true` is set is `unpacked-runner.ts`.

**Tied to Electron?** No: none of these files imports `electron`, and they run under plain vitest.

**What it depends on.** [`../../integrations/unpacked-origin.ts`](../../integrations/unpacked-origin.ts) (what an unpacked origin is),
[`../../broker/policy/`](../../broker/policy/) (the bundle caps, the canonical path and the principal), [`../../broker/adapters/atomic-write.ts`](../../broker/adapters/atomic-write.ts),
[`../../loader/fetch/manifest-at-root.ts`](../../loader/fetch/manifest-at-root.ts) (reads the manifest from the folder's files),
[`../integrations/`](../integrations/) (`install-runner.ts` and `integration-updates.ts`, which this directory drives, and `stored-file.ts` and `kept-stores.ts`, how a small JSON file is read, set aside and reported),
[`../shipped-bundle/`](../shipped-bundle/), [`../consent/`](../consent/) (the caller of a question), [`../shell/question/`](../shell/question/) (the type of a question, for the one that asks to remove), [`../diagnostics/`](../diagnostics/) (`noteProblem`).

**What it must never import.** `electron`, the renderer, the preload, IPC, `../install/` or `../integrations/install-entry-points.ts`: nothing here is
reachable from a page or a message. It may import `../integrations/install-runner.ts` and `integration-updates.ts`, since those are what it drives, and
`../integrations/install-plan.ts` and the entry points that carry a request into the install must never import it.

**Owner stream.** `integrations`.
