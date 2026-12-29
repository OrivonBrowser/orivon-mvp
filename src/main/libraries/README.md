# `src/main/libraries/`: the shared copies of libraries on this computer

**What lives here.** `library-store.ts` keeps one file for each library a pinned site or an installed integration carries,
named by the hash of its bytes (`<userData>/libraries/<sha256>.wasm`), and an index of what each is (its id, its version,
its size, when it was first kept and the origins of the sites that use it). A copy is only kept after its bytes hash to
the hash it is kept under, a crash leaves no half-written file the index names, and removing one leaves every site that
used it with its own file, which the store keeps again at the site's next load. `library-index.ts` reads and writes the
index file and keeps what the file holds that this build does not understand (see "What the index keeps" below).
`library-sweep.ts` is the start-up sweep, `library-forget.ts` works out what deleting a site does to the entries, `copy-file.ts` writes a copy to disk, `hash-names.ts` finds the hashes a text writes in every form a writer may use, `names-of-integrations.ts` applies it to
the integrations' own records, and `library-problems.ts` words what diagnostics is told. `pathOf` names the file of a held copy, which
the loader links a pinned module to. `libraries-subsystem.ts` starts the store for a normal window and publishes it as
`ctx.libraries`, for the loader's library route and the install runner; a private session starts none and publishes
none. `library-rows.ts` is what the Libraries list of `orivon://settings/integrations` is sent (a row for each copy, with the sites that use
it and its size) and the facts the page's `libraries` and `removeLibrary` commands read.

**Tied to Electron?** Only `libraries-subsystem.ts`, which reads `userData` and publishes into the subsystem context.
`library-store.ts` and `library-rows.ts` take their folder and clock as parameters and run under plain vitest.

`builtin-sqlite.ts` is the SQLite library Orivon ships: the pinned id, version and hash of the engine's `sqlite3.wasm`, and the
registry row that says this build ships it. The hash is the one the shim's bundler plugin states in a port's declaration
(`shimAssets()` of `orivon-shim`, in [`src/shim/bundler/`](https://github.com/OrivonBrowser/orivon-shim/blob/main/src/shim/bundler/README.md)), and its test fails when the engine package changes, so a new
engine release is a decision about every port's declaration and never a silent one.

**What it depends on.** [`src/integrations/`](../../integrations/) (`library-ref.ts`, the reference that names a copy, and the type of a registry row),
[`src/loader/cache/node-storage.ts`](../../loader/cache/node-storage.ts) (`openFile`, how a stored file is read as a
loader asset) and, for the index file, [`src/main/integrations/`](../integrations/README.md) (`stored-file.ts`, how a file is read and set aside, and
`kept-list.ts`, the scan of a file's text and the placement of the entries kept as written).

**What it must never import.** [`src/renderer/`](../../renderer/) code, and anything that fetches: the bytes arrive from
the code that holds them.

**Owner stream.** `loader`.

**Why it is so** is in [`DESIGN.md`](DESIGN.md): read it only when changing a decision there.
