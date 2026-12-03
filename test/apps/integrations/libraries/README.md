# `test/apps/integrations/libraries/`: the shared library two sites declare

**What lives here.** `files/add.wasm`, a WebAssembly module with no imports that exports `add`, and `site.mjs`, which builds the
files of a Web3site that declares it as a `library` integration (`lib.add@1.0.0`, the hash worked out from the bytes) and
loads it the way a page does: it fetches the module, hashes the bytes it was given, instantiates them and puts the result in
the page title (`library ok 42 <sha256>`). `librarySiteAFiles()` and `librarySiteBFiles()` are two such sites, labelled `library-a` and
`library-b`, with addresses of their own: they declare the same library by the same hash, so the specs can show that the module is kept once
and served to both. `BUILD.md` says how the module was written and lists its hash; `SHA256SUMS` is the same
line for `sha256sum -c`.

**The component that links a library.** `component-site.mjs` builds the files of a second site, served as `library-component.eth`, from
`files/component/`: a standard that defines `LIBHASH_0_1@library-component.eth`, a `library` declaration (`lib.hash@0.1.0`, whose
module `libs/lib-hash.wasm` is a SHA-256 component that imports no interface) and a `crypto` integration with `hosting: "component"`
(`logic/consumer.wasm`, a component whose world imports `orivon:lib/hash@0.1.0`) that answers `digest`, `hex` and `twice` by handing the
bytes it is asked about to the library. Each module has jco's output beside it (`libs/lib-hash.p2/`, `logic/consumer.p2/`). `BUILD.md`
says how both were made and lists their hashes.

**What it depends on.** Nothing at runtime beyond the page's own files.

**What it must never import.** Anything under `src/`.
