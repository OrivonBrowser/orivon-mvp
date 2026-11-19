# `src/main/unpacked/`: integrations loaded from a folder on this computer

**What lives here.** The pieces that let a developer load an integration from a folder as the install loads one from a site, without the folder
ever being a site. The folder is read once into memory and served to the install at an origin no site can hold
([`../../integrations/unpacked-origin.ts`](../../integrations/unpacked-origin.ts), under `unpacked.invalid`), so what runs is the pinned copy taken at
one moment and never the live folder. This directory holds the reading and the record; no runner installs from a folder yet, and no file outside
this directory imports it.

| File | Job |
|---|---|
| `folder-files.ts` | `readFolderFiles(realPath)`: the files of a folder by canonical path, or why it is refused. A symbolic link or a file that is neither a file nor a folder is refused, a name that starts with a dot is left out (but the `.well-known` folder at the top), a name no site could serve is refused, and the folder may hold no more than the bundle's own caps allow (`MAX_BUNDLE_ENTRIES`, `MAX_BUNDLE_BYTES`, `MAX_ASSET_BYTES`) |
| `unpacked-store.ts` | `createUnpackedStore`: `<profile>/integrations/unpacked.json`, `{ version: 1, folders: [{ origin, path, bundleHash, addedAt }] }`, read when first asked and written only when it changes. A file it cannot use is copied beside itself, as the integrations stores do; with no profile folder (a private window) it is in memory only |

The files the bundle hash covers, and the files served as a site, are not here: `../shipped-bundle/listed-files.ts` and
`../shipped-bundle/files-fetch.ts`, which the pre-installed sites use as well.

**Tied to Electron?** No: none of these files imports `electron`, and they run under plain vitest.

**What it depends on.** [`../../integrations/unpacked-origin.ts`](../../integrations/unpacked-origin.ts) (what an unpacked origin is),
[`../../broker/policy/`](../../broker/policy/) (the bundle caps and the canonical path), [`../../broker/adapters/atomic-write.ts`](../../broker/adapters/atomic-write.ts),
[`../integrations/`](../integrations/) (`stored-file.ts` and `kept-stores.ts`, how a small JSON file is read, set aside and reported),
[`../diagnostics/`](../diagnostics/) (`noteProblem`).

**What it must never import.** `electron`, the renderer, the preload, IPC, `../install/` or anything on the path a request travels into the install
(`../integrations/install-runner.ts`, `install-plan.ts`, `install-entry-points.ts`): nothing here is reachable from a page or a message.

**Owner stream.** `integrations`.
