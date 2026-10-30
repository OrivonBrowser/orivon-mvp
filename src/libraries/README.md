# `src/libraries/`: what names a shared library

**What lives here.** The grammar of a library's id (`lib.<name>@<semver>`), the `LibraryRef` that names one copy of it
(`id`, `version`, `sha256`) and the function that reads one from a declaration (`library-ref.ts`). A library is a WebAssembly
module with no state and no grants, shared by hash between the Web3sites and integrations that carry it; where the
copies are kept and how a page is served from them is [`src/main/libraries/`](../main/libraries/) and
[`src/loader/serve/library-route.ts`](../loader/serve/library-route.ts). The design is in
[`integrations.md`](../../docs/architecture/integrations.md), section Registry (the `library` row).

**What it depends on.** [`src/contracts/`](../contracts/), and nothing else.

**What it must never import.** `electron`, `node:*`, `src/main/`, `src/loader/`, or anything that performs I/O. Hashing
a module is done where its bytes are read.

**Tied to Electron?** No: pure data and decisions.

**Owner stream.** `loader`, as for [`src/integrations/`](../integrations/).

## Design notes

**The hash decides what runs; the id is only what a person reads.** Two sites that declare the same id with different hashes
name two different copies, and a site that declares a hash the person already holds is served that copy whatever it calls it.
