# `src/main/libraries/`: the shared copies of libraries on this computer

**What lives here.** `library-store.ts` keeps one file for each library a pinned site or an installed integration carries,
named by the hash of its bytes (`<userData>/libraries/<sha256>.wasm`), and an index of what each is (its id, its version,
its size, when it was first kept and the origins of the sites that use it). A copy is only kept after its bytes hash to
the hash it is kept under, a crash leaves no half-written file the index names, and removing one leaves every site that
used it to load its own copy again. `libraries-subsystem.ts` starts the store for a normal window and publishes it as
`ctx.libraries`, for the loader's library route and the install runner; a private session starts none and publishes
none. `library-rows.ts` is what `orivon://integrations`, Libraries, is sent (a row for each copy, with the sites that use
it and its size) and the facts the page's `libraries` and `removeLibrary` commands read.

**Tied to Electron?** Only `libraries-subsystem.ts`, which reads `userData` and publishes into the subsystem context.
`library-store.ts` and `library-rows.ts` take their folder and clock as parameters and run under plain vitest.

`builtin-sqlite.ts` is the SQLite library Orivon ships: the pinned id, version and hash of the engine's `sqlite3.wasm`, and the
registry row that says this build ships it. The hash is the one the shim's bundler plugin states in a port's declaration
(`shimAssets()` in [`src/shim/bundler/`](../../shim/bundler/README.md)), and its test fails when the engine package changes, so a new
engine release is a decision about every port's declaration and never a silent one.

**What it depends on.** [`src/libraries/`](../../libraries/) (the reference that names a copy), [`src/integrations/`](../../integrations/) (the type of a registry row) and
[`src/loader/cache/node-storage.ts`](../../loader/cache/node-storage.ts) (`openFile`, how a stored file is read as a
loader asset).

**What it must never import.** [`src/renderer/`](../../renderer/) code, and anything that fetches: the bytes arrive from
the code that holds them.

**Owner stream.** `loader`.

## Design notes

**A shared copy saves disk and download, nothing else.** A `WebAssembly.Module` cannot cross processes, so every page
that uses a library still compiles its own. What two sites share is the copy this computer keeps for them: the store holds
one more file than a site's pin does, and each pinned site still holds and fetches its own.

**The store is where a site's file is first learned, not trusted.** A module is kept from the site's own pinned copy, and
only after its bytes hash to the hash the site declared; a copy found under a hash is served only after the site that
asks for it has shown, from its own pin, that it ships the same bytes. A site cannot declare a hash it does not carry to
find out what this computer holds, and a load takes no longer when the copy is absent.

**A private session reads and writes none of it.** Without a store in the context the loader serves every declared
module from the site's own file and the install runner keeps nothing, so a private window leaves no trace in the
profile's libraries and learns nothing of them.
