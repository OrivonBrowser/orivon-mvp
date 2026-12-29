# `src/loader/cache/`: writing and pruning what's on disk

**What lives here.** `storage.ts` (the `LoaderStorage` interface), `node-storage.ts` (the
`node:fs` implementation), `rename-over.ts` (the rename both of its writes use), `install.ts` (commits staged files, pin and
DDOC), `library-link.ts` (makes a pinned library module the shared copy, by a hard link) and `pin-format.ts` (the one-time rewrite of the stored pins to the current form,
and the wait every write of a pin or a pending consent makes while it runs).

**What it depends on.** [`../../contracts/`](../../contracts/),
[`../ddoc-declaration.ts`](../ddoc-declaration.ts) and [`../leaf-hash.ts`](../leaf-hash.ts).
`install.ts` and `library-link.ts` also import [`../library-modules.ts`](../library-modules.ts);
`install.ts` imports [`../fetch/undeclared-assets.ts`](../fetch/undeclared-assets.ts);
`../fetch/` imports only this folder's types back, so the value dependency between the two runs
one way, through `install.ts`.

**What it must never import.** `orivon-shim`, as the parent README says.

## Design notes

**The stored pins are rewritten once, all or none.** `pin-format.ts` reads and translates every pin and pending consent still in schema 1 (and the bundle store's pins and kept trees) first, which writes nothing: a content id
that fits no form stops the run there, at every start, until that app is updated, installed again or removed. It then stages a `<file>.next` beside each, reads each back, and renames them over their files behind the marker
`apps/pin-format.json`, each only when its file still holds what the `.next` was made from (a file written or removed since is staged again or left); a failure before the rename removes every `.next` and changes nothing, a
crash after it is finished at the next start, and a profile that says `done` is never read again. The listings read `pin.json` and `pending.json` only, so the marker and the `.next` files are no record to this build or to an earlier one.
The decision is in `docs/decisions/ADR-0267-an-installed-apps-pin-names-its-content-by-identity-and-record-type.md`.

An install writes only the files whose bytes on disk differ, each by one atomic rename
(`install.ts`'s `install`, `node-storage.ts`'s `writeAtomically`). Pruning compares paths folded
for macOS and Windows spellings and removes only directories it emptied itself
(`node-storage.ts`'s `pruneAssets` and `removeEmptyAncestors`). A crash part-way through an
install recovers as [`../electron/README.md`](../electron/README.md) describes under "When the
cached bundle fails verification".

**Why an install never prunes: the next start does.** A single-page app still running the
previous bundle lazily `import()`s its old hashed chunks, and pruning at install turned each into
a 404. Superseded files stay on disk and servable for the rest of the process
(`../electron/serve.ts`'s `retainedAssets`), each checked against the leaf it was pinned with,
once per file identity ([`../serve/asset.ts`](../serve/asset.ts)). A path both pins declare is
overwritten, so only its new bytes exist: the entry document and any unhashed file, which the
reload fetches anyway. `pruneRestoredApps` (`../electron/restore.ts`) prunes to the pin the start served, and clears any staging
a crash left, once the next start has ended: no start serves a superseded file, and an app whose pin moved meanwhile is left for the start after. The one file an
install does remove is one that stands where the new version needs a folder, or a folder where it
needs a file (`make-room.ts`): both cannot exist, and a manifest that lists both is refused.

**What stops a download is the disk, not a size.** `room()` (`disk-room.ts`) is what the disk has free less 1 GiB, and half of what is free on a
disk nearly full, so a small app still fits. It is read once, when a download begins: two at once could each count on the same
space, and the gibibyte left is what they would eat into before a write fails.

**A library module is linked, never copied over, and nothing writes through the link.** `stageCopy` stages a file as a
hard link to an existing one (a copy where the filesystem refuses links) and `linkAsset` replaces a pinned file by a
link to one, by a rename that happens only if the pinned file is still the one that was checked. A staged or
pinned file is only renamed into place or deleted, never opened for writing, so a write to one name cannot reach another
name of the same file ([`src/main/libraries/`](../../main/libraries/README.md) says what is shared and when).
