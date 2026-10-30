# `test/apps/integrations/libraries/`: the shared library two sites declare

**What lives here.** `files/add.wasm`, a WebAssembly module with no imports that exports `add`, and `site.mjs`, which builds the
files of a Web3site that declares it as a `library` integration (`lib.add@1.0.0`, the hash worked out from the bytes) and
loads it the way a page does: it fetches the module, hashes the bytes it was given, instantiates them and puts the result in
the page title (`library ok 42 <sha256>`). [`../library-a/`](../library-a/) and [`../library-b/`](../library-b/) are two such
sites, with addresses of their own. `BUILD.md` says how the module was written and lists its hash; `SHA256SUMS` is the same
line for `sha256sum -c`.

**What it depends on.** Nothing at runtime beyond the page's own files.

**What it must never import.** Anything under `src/`.
