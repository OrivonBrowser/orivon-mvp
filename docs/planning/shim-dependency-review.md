# Shim dependency review: queue item 3.1's core polyfills

**What this is.** This repository has zero runtime dependencies today (`package.json`'s
`dependencies` is `null`). Every package below would be the first, which is stop condition 4 in
`.claude/unattended-build-queue.md`: an owner gate, not something a build
lane can decide on its own. This document is the review that gate asks for, and the batched
question it produces is parked in lane P3-1's log rather than asked eight separate times.

**Method.** Rather than trust [`compatibility-matrix.md`](compatibility-matrix.md) Table 3's
six-module list (plus the FreeTube recon's `zlib`/`util`
correction) as a closed set, this review re-derived need from the real, live dependency tree of
`webtorrent@3.0.21` (the current npm `latest`, published 2026-07-27) and its own dependencies,
fetched from the public registry and read directly (`unpkg`). Every "confirmed" row below has a
file and line behind it, not an inference from documentation.

**Headline finding: the real webtorrent tree is leaner than the floor list assumed.** webtorrent
3.x is a from-scratch rewrite that avoids several Node builtins its predecessor needed:
`streamx` (its own stream implementation, not Node's `stream`) and `uint8-util`'s `hash()` (using
WebCrypto, not Node's `crypto`) both sidestep builtins the matrix listed. But two things the
floor list did **not** name turned up instead: `bittorrent-dht`'s RPC transport
(`k-rpc` -> `k-rpc-socket@1.11.1`) needs real `dns.lookup`, not just `net.isIP` (the already-known
finding, still true, confirmed at `k-rpc-socket`'s `index.js:3,162`); `dns` is a new, unfiled
gap, noted at the end of this document rather than folded into the package list below, because no
pure-JS polyfill answers it: it needs actual resolution, which is a broker capability question,
not a shim question.

## The table

| Package | Polyfills | Version | License | Downloads/wk | Last publish | Maintenance | Pure JS | Own transitive deps | `check:natives` |
|---|---|---|---|---|---|---|---|---|---|
| `buffer` | `Buffer` | 6.0.3 | MIT | 149M | 2020-11-23 | Stale by date, but the de facto standard (bundled by webpack, browserify, Vite's own commonjs interop) | Yes | 2 (`base64-js`, `ieee754`) | Pass |
| `events` | `events` (`EventEmitter`) | 3.3.0 | MIT | 63M | 2021-02-27 | Stale by date, standard (webpack 5's own default) | Yes | 0 | Pass |
| `path-browserify` | `path` | 1.0.1 | MIT | 40M | 2020-03-03 | Stale by date, standard (webpack 5's own default) | Yes | 0 | Pass |
| `stream-browserify` | `stream` | 3.0.0 | MIT | 18M | 2020-04-16 | Stale by date, standard | Yes | 2 (`inherits`, `readable-stream`) | Pass |
| `crypto-browserify` | `crypto` | 3.12.1 | MIT | 7.9M | 2024-10-22 | Actively maintained | Yes | 11 (the `browserify-*`/`create-*` family; each individually small and mature) | Pass |
| `os-browserify` | `os` | 0.3.0 | MIT | 7.1M | 2017-04-20 | Stale, smallest ecosystem footprint of the set | Yes | 0 | Pass |
| `browserify-zlib` + `pako` | `zlib` (deflate/gzip only) | 0.2.0 / 3.0.1 | MIT / (MIT AND Zlib) | 19M / n/a | 2017-06-03 / 2026-07-06 | `browserify-zlib` stale; its `pako` dependency pin (`~1.0.5`) predates the actively-maintained `pako` on the registry today | Yes | 1 (`pako`) | Pass |
| `util` | `util` | 0.12.5 | MIT | 37M | 2022-10-16 | Maintained | Yes | 5 (`inherits`, `is-arguments`, `is-generator-function`, `is-typed-array`, `which-typed-array`) | Pass |

All eight are pure JavaScript (no `binding.gyp`, no `prebuilds/`, no native build tooling in any
install script) and pass a local `check:natives`-shaped check on a scratch install. None is
rejected on Rule 8 grounds; every rejection below is a Rule 6 or evidence argument instead.

## Per-package verdict

**`buffer`, `events`, `path-browserify`: recommend approve.** Each has a confirmed, direct,
live caller: `bencode` (used by every BitTorrent wire-format package in the tree) reads
`Buffer` via `safe-buffer`; `k-bucket` and `k-rpc-socket` both `require('events')`, and
webtorrent's own `index.js` opens with `import EventEmitter from 'events'`; that same file also
has `import path from 'path'`. No cheaper alternative exists: these are exactly what the
Node module shape requires, and the packages are the packages every other browser-targeting
bundler already ships as the answer.

**`crypto-browserify` + `stream-browserify`: recommend approve, as a pair.** `bittorrent-
protocol`'s `mse.js` (protocol encryption, still shipped in the current `5.0.9`) opens with
`import crypto from 'crypto'` and uses it for Diffie-Hellman key exchange and SHA-1, confirmed
directly in its source. `stream-browserify` is needed transitively, not directly:
`crypto-browserify`'s `Hash` extends `cipher-base`, which extends `stream.Transform`. This
matches [`orivon-electron`](../../.claude/skills/orivon-electron/references/renderer-bundling.md)'s own spike findings
from 2026-08-25 exactly, on a materially newer webtorrent release: the same requirement
survived the 3.x rewrite. **Presented to apps under the name `crypto`, this package is not
distinguishable from Orivon's own identity cryptography by an app author reading `require`
calls**; see `security-model.md` T26 for the boundary reasoning and the naming gap this
approval leaves open.

**`util`: recommend defer the package; build it by hand instead.** The only confirmed live
caller in the whole tree is `k-rpc-socket`'s `util.inherits(RPC, events.EventEmitter)`: one
function. Taking the npm package to answer one function pulls four more packages
(`is-arguments`, `is-generator-function`, `is-typed-array`, `which-typed-array`) that nothing in
this tree calls. `util.inherits` is a frozen API (Node itself deprecated it in favour of ES6
classes years ago, so its shape will not change under this shim), which makes hand-writing it
safe rather than merely cheap; see `src/shim/polyfills/util.ts`, built as part of this lane, with
its correctness verified in `src/shim/polyfills/tests/util.test.ts` against real Node's own
`util.inherits`, not against this review's idea of what it should do. **This is a Rule 6
judgment call, not a rejection of the package on any technical ground**. If a real caller needs
more of `util` later, the honest fix is extending this file, or revisiting this row, not
silently growing a hand-rolled `util` into a second implementation of the npm package.

**`os-browserify`: recommend defer.** Unlike the other five, no direct or transitive live
caller turned up while tracing webtorrent's real tree in this pass. It stays on the floor
because [`compatibility-matrix.md`](compatibility-matrix.md) Table 3 names it and this review is
not the authority to remove a row that document owns. But approving a dependency against zero
confirmed callers is the exact anticipated-surface mistake
[`src/shim/README.md`](https://github.com/OrivonBrowser/orivon-shim/blob/main/src/shim/README.md) requirement 1 warns about (the `net.isIP`
incident). Recommend revisiting when Phase 3.2/3.3 or Phase 5.1's real run surfaces an actual
caller, at which point the package is also the cheapest answer (0 transitive deps, trivial
surface). This is a sequencing recommendation, not a rejection.

**`browserify-zlib` + `pako`: recommend defer, and flag a real gap underneath it.** No
confirmed live caller in the Node lane (`webtorrent`'s tree, traced directly). The
The FreeTube recon finding that flagged `zlib` is FreeTube's **main process**
(`brotliDecompress`, for Invidious API responses), and FreeTube's renderer, the half that
would actually run inside an Orivon app tab, imports zero Node builtins at all (recon's own
headline finding). Whether that main-process handler ever needs a renderer-side equivalent is a
porting question `unattended-build-queue.md` decision 10 puts out of scope for this round
("the run builds the platform, not porting FreeTube"). Separately, and worth recording regardless
of the caller question: **`browserify-zlib` predates Node's brotli support entirely** (published
2017; Node added `zlib.brotliDecompress` in 2018) and wraps a pinned, old `pako` range that
supplies gzip/deflate only. Approving it today would not close the brotli gap the recon flagged
in the first place: a real brotli need would mean evaluating a WASM codec (for example
`brotli-wasm`, a `wasm-bindgen` build of the reference Rust implementation) as a separate
decision, not extending this package.

## Rejected alternatives

- **A bundler-provided polyfill plugin** (e.g. `vite-plugin-node-polyfills`), instead of naming
  each builtin's replacement individually. Rejected: it pulls its own opaque dependency set for
  all of Node's builtins at once rather than the eight actually needed, is harder to audit
  package-by-package under Rule 6, and diverges from the precedent already proven in this repo:
  [`orivon-electron`](../../.claude/skills/orivon-electron/references/webtorrent-and-node-deps.md)'s week-0 spike verified the
  individual-polyfill approach end to end (a full encrypted BitTorrent handshake, DHT resolution)
  and this review's live registry check confirms the same packages still answer the same real
  calls today.
- **`brotli-wasm` for `zlib`, approved now.** Considered and not recommended yet; see the
  `browserify-zlib` verdict above. Recording it here because it is the concrete answer if the
  owner wants brotli support decided now rather than deferred.

## What this review does not decide

**`dns`: a new, unfiled gap, not a package question.** `k-rpc-socket` (underneath
`bittorrent-dht`, underneath `webtorrent`) calls `dns.lookup(peer.host, ...)` for any DHT peer
whose address arrives as a hostname rather than an IP literal. This is not answerable by a
pure-JS polyfill: real DNS resolution needs either the runtime's own resolver or a broker
capability, and today's `orivon.net` capability (`src/contracts/`) has no such entry. Flagging
this for the owner alongside the parked question below, and for whichever lane builds
`net`/`dgram` (queue item 3.2) or reviews the broker's capability surface. This lane is not
proposing a fix, only recording where the real call graph actually leads.

## Status

**Resolved 2026-09-10: all eight packages in the table above were approved**, the wider set
rather than this review's own five-package recommendation. The reason is continuity of an
unattended overnight run, not a disagreement with the evidence above: a lane discovering at 3am
that it needs `os` or `zlib` would otherwise stop and wait. Paying for two dependencies with no
confirmed caller (`os-browserify`, `browserify-zlib` + `pako`) is judged cheaper than losing a
night. This review's tracing of the real `webtorrent@3.0.21` dependency tree stands unchanged:
the same evidence, weighed differently on Rule 6.

Landed in `stream/shim-03-approved-deps`: all eight added to `package.json`'s `dependencies`
(previously `null`) at the versions in the table above, `src/shim/module-map.ts`'s rows flipped
from `pending-dependency` to `ready`. Two riders survive the approval and are recorded where a
future reader will actually hit them, not just here:

- **The `zlib` row's approval does not close the brotli gap.** `browserify-zlib` predates Node's
  own brotli support and supplies gzip/deflate only, via its pinned `pako` dependency. A real
  brotli need is still a separate WASM-codec decision (`brotli-wasm` is the concrete answer this
  review recorded above); see `module-map.ts`'s `zlib` row for the same note in the place a
  contributor is more likely to read it.
- **The `util` package was approved and, at first, deliberately not wired in**, on the Rule 6
  reasoning above: one confirmed caller, of one function.
- **Revisited 2026-09-22: the `util` package is wired in, with local corrections.** Ported code
  calls far more of `util` than `inherits` (`promisify`, `inspect`, `format`, `types`,
  `deprecate`, `debuglog`), and readable-stream itself reads `util.debuglog` and `util.inspect`,
  so the one-function premise no longer held; hand-writing `format`, `inspect` and the `types`
  predicates would have been a second implementation of the package (`code-guidelines.md`
  Rule 3). `src/shim/polyfills/util.ts` now stands on the package and replaces only what it gets wrong
  or predates: `promisify` keyed on Node's registry symbol, Node's `setPrototypeOf` form of
  `inherits`, `isDeepStrictEqual`, and the platform's `TextEncoder`/`TextDecoder`. The cost is
  about thirty small pure-JS transitive packages in any bundle that imports `util`
  (`src/shim/README.md`, "`polyfills/util.ts` stands on the `util` package, and corrects it";
  `decision-log.md` `d-0074`).

`dns` is unchanged by this approval: still a broker-capability question
(`k-rpc-socket` needs real `dns.lookup`), not a package this review could answer, and not
addressed in this lane.

## Later additions

A dependency added after the review above gets one row here, with the same columns, and the
alternatives it beat.

| Package | Provides | Version | License | `.wasm` | Last publish | Maintenance | Pure JS or WebAssembly | Own transitive deps | `check:natives` |
|---|---|---|---|---|---|---|---|---|---|
| `@sqlite.org/sqlite-wasm` | `node:sqlite` (`src/shim/sqlite/`) | 3.53.4-build1, pinned exactly | Apache-2.0 (SQLite itself is public domain) | `sqlite3.wasm`, 868,907 bytes (403,423 gzipped) | 2026-09-08 | Published by the SQLite project's own WebAssembly effort, one release per SQLite release | WebAssembly plus JavaScript glue | 0 | Pass |
| `readable-stream` | the shim's `stream`, inside `@orivon/shim` | 4.8.0 | MIT | None | 2026-10-08 | Node's own streams, published by the Node.js project | Pure JS | 5 (`abort-controller`, `buffer`, `events`, `process`, `string_decoder`) | Pass |
| `amaro` | TypeScript type stripping for `module.stripTypeScriptTypes` | 1.1.4, pinned by the shim | MIT | Inlined in its JavaScript | 2025-09-28 | Maintained by the Node.js project; Node strips types with it | WebAssembly plus JavaScript glue | 0 | Pass |
| `acorn` | JavaScript parser, for `vm`, `module` and `repl` | 8.15.0, pinned by the shim | MIT | None | 2025-06-08 | Maintained, the parser most bundlers build on | Pure JS | 0 | Pass |
| `acorn-walk` | walks `acorn`'s syntax tree | 8.3.5, pinned by the shim | MIT | None | 2026-02-19 | Same project as `acorn` | Pure JS | 1 (`acorn`) | Pass |
| `@noble/ciphers` | ciphers of `crypto` and the TLS engine | 2.5.0 | MIT | None | 2026-12-08 | Maintained, audited family | Pure JS | 0 | Pass |
| `@noble/curves` | elliptic curves of `crypto` | 2.5.2 | MIT | None | 2026-12-22 | Maintained, audited family | Pure JS | 1 (`@noble/hashes`) | Pass |
| `@noble/post-quantum` | post-quantum keys and signatures of `crypto` | 0.8.1 | MIT | None | 2026-12-22 | Maintained, same family | Pure JS | 2 (`@noble/curves`, `@noble/hashes`) | Pass |
| `fast-png` | PNG reading and writing for `nativeImage` | 8.0.0 | MIT | None | 2025-12-18 | Maintained | Pure JS | 2 (`fflate`, `iobuffer`) | Pass |
| `jpeg-js` | JPEG reading and writing for `nativeImage` | 0.4.4 | BSD-3-Clause | None | 2022-06-07 | Stale by date, widely used | Pure JS | 0 | Pass |

**Why this package rather than `sql.js` or `wa-sqlite`.** `node:sqlite`'s `DatabaseSync` is
synchronous and a database must be a real file with page-level I/O, so each commit is durable
and a large database is never rewritten whole. `@sqlite.org/sqlite-wasm` is the official build:
its C API is synchronous and it exposes a JavaScript VFS interface (`sqlite3.vfs.installVfs`,
the `sqlite3_vfs` and `sqlite3_io_methods` struct bindings) over which the shim's VFS is
written. `sql.js` keeps its database in a private in-memory filesystem and persists by exporting
the whole image, so every commit would rewrite the file. `wa-sqlite` has a VFS interface too,
but its API is shaped as promises, which a synchronous `DatabaseSync` cannot wait on.

**The pin is exact** because the shim leans on the package's internals: `tests/engine-surface.test.ts`
checks every member `engine-types.ts` names, and fails by name on an upgrade that drops one. The
package's `node` export condition selects a build only Node can run; a bundle for an app must
resolve it with the `browser` or `import` condition.

