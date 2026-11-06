# `src/main/libraries/`: the shared copies of libraries on this computer

**What lives here.** `library-store.ts` keeps one file for each library a pinned site or an installed integration carries,
named by the hash of its bytes (`<userData>/libraries/<sha256>.wasm`), and an index of what each is (its id, its version,
its size, when it was first kept and the origins of the sites that use it). A copy is only kept after its bytes hash to
the hash it is kept under, a crash leaves no half-written file the index names, and removing one leaves every site that
used it with its own file, which the store keeps again at the site's next load. `library-index.ts` reads and writes the
index file and keeps what the file holds that this build does not understand (see "What the index keeps" below).
`library-sweep.ts` is the start-up sweep, `hash-names.ts` finds the hashes a text writes in every form a writer may use, `names-of-integrations.ts` applies it to
the integrations' own records, and `library-problems.ts` words what diagnostics is told. `pathOf` names the file of a held copy, which
the loader links a pinned module to. `libraries-subsystem.ts` starts the store for a normal window and publishes it as
`ctx.libraries`, for the loader's library route and the install runner; a private session starts none and publishes
none. `library-rows.ts` is what `orivon://integrations`, Libraries, is sent (a row for each copy, with the sites that use
it and its size) and the facts the page's `libraries` and `removeLibrary` commands read.

**Tied to Electron?** Only `libraries-subsystem.ts`, which reads `userData` and publishes into the subsystem context.
`library-store.ts` and `library-rows.ts` take their folder and clock as parameters and run under plain vitest.

`builtin-sqlite.ts` is the SQLite library Orivon ships: the pinned id, version and hash of the engine's `sqlite3.wasm`, and the
registry row that says this build ships it. The hash is the one the shim's bundler plugin states in a port's declaration
(`shimAssets()` in [`src/shim/bundler/`](../../shim/bundler/README.md)), and its test fails when the engine package changes, so a new
engine release is a decision about every port's declaration and never a silent one.

**What it depends on.** [`src/libraries/`](../../libraries/) (the reference that names a copy), [`src/integrations/`](../../integrations/) (the type of a registry row),
[`src/loader/cache/node-storage.ts`](../../loader/cache/node-storage.ts) (`openFile`, how a stored file is read as a
loader asset) and, for the index file, [`src/main/integrations/`](../integrations/README.md) (`stored-file.ts`, how a file is read and set aside, and
`kept-list.ts`, the scan of a file's text and the placement of the entries kept as written).

**What it must never import.** [`src/renderer/`](../../renderer/) code, and anything that fetches: the bytes arrive from
the code that holds them.

**Owner stream.** `loader`.

## Design notes

**What the index keeps.** The index is read as untrusted text, as `installed.json`, `grants.json` and the wallet's files are (the
rules are in [`src/main/integrations/README.md`](../integrations/README.md); the scan and the placement are `kept-list.ts`). An entry this build cannot read
(another shape, a hash that is not one, a repeat of a hash, a number, a null, a list past the 256 copies the store keeps) is kept as the file has it, in its place,
through every save, and so are the keys of an entry it can read that it does not know and the members of the file it does not know. Only the entries this build
reads count against the 256 copies; the 8 MB a file may have bounds the rest, and a store whose file would pass it keeps no new copy. A file that is not an index of
this version at all (another version, text that is not JSON, no list of copies, past 8 MB) is copied beside itself and never written over: the store holds no copy,
serves none (every site brings its own), refuses to keep one, and removes nothing, not even a half-written file.

**When a copy is removed unasked.** Only when nothing is in doubt: at start for a `<sha256>.wasm` that no readable entry lists, and when the last site that used a
copy is deleted. Safety rests on the doubt, never on this build recognising every way a hash can be written. Any of these keeps the file where it is:
an entry of the index kept as written, a key of an entry or a member of the file this build does not know, an element of the `inherited` list below that it
does not read, a copy of the index set aside beside it (any file whose name begins `index.json.`, however it is called), no index at all, an index that could not
be read as a whole, and a record of the integrations (`names-of-integrations.ts`, over `installed.json`, `grants.json` and every copy set aside of either) that
this build keeps as written, cannot use, or holds a value that could encode a hash it does not read. A number, a list of numbers and a byte buffer count as such
a value, as does text in several runs or split by `/`. A stray file costs disk and a removed one can break an integration, so a doubt keeps the file.

`hash-names.ts` still reads the forms a writer may use (hexadecimal in either letter case, after `sha256:` or `sha256-`, a multihash, base64, base64url or an
integrity value, a CIDv1 of any codec or a CIDv0, JSON `\u` escapes), and a hash it finds spares that copy even when nothing is in doubt. It may spare more; it
is never the only safety. A `.wasm` or `.tmp` that is a folder is left and logged.

**A new index inherits the copies beside it.** When the store writes an index where none was read (the file is absent, because the person moved it away or it
never existed), the copies on disk at that moment that the index does not list are written into its `inherited` member, and no later sweep removes one. So are the
copies a write drops the doubt of: removing an entry that carried keys this build does not know writes the copies beside it into `inherited` first. The elements of
`inherited` that this build does not read stay as written through every save, and are themselves a doubt. Only a Remove by the person removes an inherited copy.

**If the Libraries page says the list cannot be read.** The file is left as it is and a copy is made beside it (`index.json.corrupt`). Every copy stays on
disk and every site brings its own. Closing Orivon and mending the file by hand leads to a start that reads it. Moving `index.json` out of the folder starts the
store with no index: nothing is removed, the copies lying there are inherited at the first copy it keeps, and the set-aside copy still names the ones it lists.
None of these removes a copy.

**What a removal does.** Removing a copy from the Libraries list drops its entry and every repeat of its hash, writes the index, and only then removes the file;
it is the person's choice, so a set-aside copy or a record of the integrations that names the hash does not stop it. The file stays only when the index just
written still names the hash in a part it keeps as written. The last use of a copy by a deleted site is judged otherwise: the site is taken out of every entry
that names the hash, a repeat of the hash that names another site is never dropped, and the copy goes only when no entry of the hash names any site, no
repeat holds keys this build does not know, and nothing is in doubt. Otherwise the file stays on disk, listed nowhere, and the Libraries page shows it (below).

**What the person and the report see.** A copy the store refuses to keep (`blocked`: the list cannot be read; `store-full`: the store holds as many copies as it
keeps, or its file would pass 8 MB) is logged with its reason, and so is a use that could not be recorded. At start, and at a refusal, `library-problems.ts`
notes the same to diagnostics, with fixed words and counts, never an address, a path or a hash: the list of problems on `orivon://report` says whether the list
could not be read, how many entries are kept as written, how many copies were left in place (of them how many by doubt, and the doubts), and whether the list is
full. The Libraries page says so in place of "Nothing here yet", and gives a way out that exists: a list that cannot be read is mended or moved with Orivon
closed; a list full of copies is freed by removing one; a list whose file is as large as it may be says that removing a library there frees little of it and that
nothing in the window empties the rest, so the way out is to close Orivon and move `index.json` out of the folder (the copies stay and are inherited).

**Copies the list does not show.** `status().unlisted` counts the files of the folder named like a copy that no readable entry lists, with the space they take,
read live. The Libraries page shows them with their count and size, never as "Nothing here yet", and offers "Remove all"; it asks twice, and the removal
(`removeUnlisted`, the page's `removeUnlistedLibraries` command) is the person's choice and the only one that removes a copy the store could not account for. A
private window offers no removal.

**A shared copy is one file on disk. A site's downloads after the answer, and the updates of a kept site, do not fetch it again.** A first visit
that cached before the answer has already downloaded the module and is only deduplicated on disk. An installed integration's bundle is
fetched without the store and kept into it after the pin, so in this build an integration holds its own copy beside the store's. A pinned
site's module is a hard link to the store's file (`cache/library-link.ts` in [`src/loader/`](../../loader/README.md)), so
the sites that declare a hash and the store hold its bytes once. The link is made in three places: when a site is
pinned, its module is replaced by a link to the held copy; when the handler of a pinned site is built and the store holds the copy, or once the store has taken the site's file in the first requests' background search; and when the files of a site that is kept or has been answered are downloaded
(its update, or its download after the person said yes), a declared module whose hash the store holds is staged as a link to
the held copy and not requested at all. A link is made only after the bytes on both sides are shown to hash to the declared
hash; where the filesystem refuses one (another volume, a filesystem without links) the site keeps its own file, or the staged
file is a copy, and nothing fails. A `WebAssembly.Module` still cannot cross processes, so every page that uses a library
compiles its own.

**Before the person answers, the site is asked for every file it declares.** Not requesting a module the site declares tells the
site that this computer holds it. So a first visit downloads the module while the question is open, and the pin then links it.
A site the person has kept can see from its own server that a declared module was not requested; the decision record says what
that costs.

**Nothing writes through a link.** A pinned file is only ever replaced by a rename (an install, a link) or removed (pruning, a
removed site), a store file is written to a temporary file and renamed into place or removed, and the files an app writes live in
a folder beside the pinned ones; no code opens a pinned or a store file for writing. Removing a site unlinks its names and leaves the store's; removing a copy from the store leaves every site's file in
place. A tool outside Orivon that edits one of these files in place would change every name of it.

**The store is where a site's file is first learned, not trusted.** A module is kept from the site's own pinned copy, and
only after its bytes hash to the hash the site declared; a copy found under a hash is served only after the site that
asks for it has shown, from its own pin, that it ships the same bytes. At a load, a site cannot declare a hash it does not
carry to find out what this computer holds, and the load takes no longer when the copy is absent.

**A private session reads and writes none of it.** Without a store in the context the loader serves every declared
module from the site's own file and the install runner keeps nothing, so a private window leaves no trace in the
profile's libraries and learns nothing of them.
