# `test/apps/integrations/sqlite-consumer/`: a site that carries SQLite through the shared library

**What lives here.** `site.mjs`, which returns the files of a Web3site shaped as a port of a Node program that opens a database
is: a bundle, the `sqlite3.wasm` beside it, and a manifest that declares that file as a `library` integration. The spec supplies
the three things only the shim knows how to make (the bundle, the wasm and the declaration), by running the shim's bundler
plugin and reading `shimAssets()`. `app-entry.mjs` is the page script it bundles: it loads the engine, opens a database in
memory, sums a column, and puts the sum and the hash of the wasm it can fetch in the page title (`sqlite ok 42 <sha256>`).

**What it depends on.** Nothing at runtime beyond the page's own files; the spec that serves it imports the shim's plugin.

**What it must never import.** Anything under `src/`.
