# `src/main/libraries/`: the shared copies of libraries on this computer

**What lives here.** `library-store.ts` keeps one file for each library a pinned site or an installed integration carries,
named by the hash of its bytes (`<userData>/libraries/<sha256>.wasm`), and an index of what each is (its id, its version,
its size, when it was first kept and the origins of the sites that use it). A copy is only kept after its bytes hash to
the hash it is kept under, a crash leaves no half-written file the index names, and removing one leaves every site that
used it with its own file, which the store keeps again at the site's next load. `library-index.ts` reads and writes the
index file and keeps what the file holds that this build does not understand (see "What the index keeps" below), and
`named-by-integrations.ts` tells the store's sweep which hashes the integrations' own records write. `pathOf` names the file of a held copy, which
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
`unread-rows.ts`, the scan of a file's text and the placement of the entries kept as written).

**What it must never import.** [`src/renderer/`](../../renderer/) code, and anything that fetches: the bytes arrive from
the code that holds them.

**Owner stream.** `loader`.

## Design notes

**What the index keeps, and what the sweep removes.** The index is read as untrusted text, as `installed.json` and `grants.json` are (the rules are in
[`src/main/integrations/README.md`](../integrations/README.md), section on what `grants.json` holds). An entry this build cannot read (another
shape, a hash that is not one, a list past the 256 copies the store keeps) is kept as the file has it, in its place, through every save, and so are the
keys of an entry it can read that it does not know and the members of the file it does not know. A kept entry counts as one of the 256 copies. An entry
that repeats an earlier hash, or a number, true, false or null, is left out. A file that is not an index of this version at all (another version, text
that is not JSON, no list of copies, past 8 MB) is copied to `index.json.corrupt` and never written over: the store holds no copy, serves none (every
site brings its own), refuses to keep one, and removes nothing, not even a half-written file, until the person mends the file or removes it.

At start the sweep removes a `<sha256>.wasm` only when all of these hold: the index was read; no readable entry names it; no entry kept as written
writes its hash anywhere in its text (in either letter case); and no record of the integrations writes it (`named-by-integrations.ts` scans the text of
`installed.json` and `grants.json` and of their `.corrupt` copies, whatever this build can make of them). When in doubt it keeps the file, because a
stray file costs disk and a removed one can break an integration: it keeps every unjudged copy while a kept entry writes no hash at all (it may name
a copy in a way this build does not know), while a file of the integrations is there and cannot be read, and while there is no index to judge by.
Removing a copy through the Libraries list or by deleting its last site drops its entry and leaves its file when a kept entry names it. The log
(which `orivon://report` carries) says how many entries are kept as written and how many copies are left in place, split into those a kept entry names,
those an integration record names and those spared by doubt.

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
