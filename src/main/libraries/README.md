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

**Which copies the sweep removes.** At start a `<sha256>.wasm` that no readable entry lists is removed only when nothing else accounts for it. It stays when the
index writes its hash anywhere (an entry kept as written, a key kept of an entry, a member of the file, or the `inherited` list below), when any file beside the
index whose name begins `index.json.` (the copies set aside, whatever they are called) writes it, and when a record of the integrations writes it
(`names-of-integrations.ts` reads `installed.json` and `grants.json` and every copy set aside of either). A hash is written in any form `hash-names.ts` reads:
hexadecimal in either letter case, after `sha256:` or `sha256-`, as a multihash (`1220` and the digest), as base64, base64url or an integrity value, as a
CIDv1 of any codec or a CIDv0, or spelled with JSON `\u` escapes. Every copy stays while a part kept as written, a record or a set-aside copy holds a value long
enough to encode a hash in a form this build does not read, however many hashes it reads beside it, while one of them cannot be read at all (a folder of that
name, past 8 MB, not text) and while there is no index file, since nothing then says which copies were listed. A stray file costs disk and a removed one can
break an integration, so a doubt keeps the file. A `.wasm` or `.tmp` that is a folder is left and logged.

**A new index inherits the copies beside it.** When the store writes an index where none was read (the file is absent, because the person moved it away or it
never existed), the copies on disk at that moment that the index does not list are written into its `inherited` member, and no later sweep removes one. Only a
Remove by the person of that copy does.

**If the Libraries page says the list cannot be read.** The file is left as it is and a copy is made beside it (`index.json.corrupt`). Every copy stays on
disk and every site brings its own. Moving `index.json` out of the folder starts the store with no index: no copy is removed, the copies lying there are
inherited at the first copy it keeps, and the set-aside copy still names the ones it lists. Mending the file by hand leads to a start that reads it. None of
these removes a copy.

**What a removal does.** Removing a copy from the Libraries list, or the last use of it by a deleted site, drops its entry and every repeat of its hash, writes
the index, and only then removes the file. The file stays when the index just written still names the hash in a part kept as written; a deleted site's last use
also leaves it when a set-aside copy names it or a part kept holds a value this build cannot read.

**What the person and the report see.** A copy the store refuses to keep (`blocked`: the list cannot be read; `store-full`: the store holds as many copies as it
keeps, or its file would pass 8 MB) is logged with its reason and by whoever asked. At start, and at a refusal, `library-problems.ts` notes the same to
diagnostics, so the list of problems on `orivon://report` says whether the list could not be read, how many entries are kept as written, and how many copies were
left in place, of them how many by doubt. The Libraries page says so in place of "Nothing here yet".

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
