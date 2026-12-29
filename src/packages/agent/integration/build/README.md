# `src/packages/agent/integration/build/`: the agent builds a site from its workspace, in WebAssembly

**What lives here.** The two tools that make a site, `new_site` and `build`, and everything a build is made of: the worker that
runs the bundler, the page's side of that worker, the resolver that decides what an import may name, the templates a site starts
from and the curated set of packages it may use. A site is a folder of the agent's workspace ([`../workspace/`](../workspace/)).
`new_site` writes a template into a folder that holds nothing. `build` bundles the folder into a `dist/` inside it with
[esbuild](https://esbuild.github.io/) compiled to WebAssembly, in a worker with no network, and replaces what `dist/` held whole
or not at all. Storing the result for preview, scanning it and publishing it are other work.

| File | Job |
|---|---|
| `tools.ts` | `new_site` and `build`: read the folder, ask the worker, plan the output, write `dist/` in one transaction, count the ending |
| `templates.ts` | The sites a person can start from: a static page and a client-side app (provisional) |
| `site-config.ts` | Reads `site.json`, the one file that says which file of the folder is bundled |
| `resolve.ts` | Pure: what an import may name (a file of the folder, a package of the set, nothing else) and the words of each refusal |
| `run.ts` | One build over the bundler it is handed: every resolve and every load is answered here, so the bundler reads nothing by itself |
| `output.ts` | Pure: what goes to `dist/` (copied files and the bundler's output) and the bounds on it |
| `curated-set.ts` | The packages a site may import, each a file pinned by its SHA-256 with the reason it is there, and the check at load |
| `esbuild-module.ts` | The bundler's module as the worker carries it (gzip in base64), the pinned reference that names it, and the load that refuses a module that is not the pinned one |
| `verify.ts` | SHA-256 as lower-case hexadecimal, the one hash every part of the build is held to |
| `worker.ts` | The build worker's script: unpacks and checks its parts the first time, then answers one request at a time |
| `protocol.ts` | The messages between the page and the worker, and the parsers that read each as untrusted data |
| `client.ts` | The page's side: starts the worker when a build needs one, runs builds one at a time, ends the worker when a build takes too long |
| `spawn.ts` | The one place the hidden page starts a worker |
| `counts.ts` | How builds ended and which templates were used, as counts for a bug report |
| `bounds.ts` | Every number: time, output bytes, output files, problems named |

**Tied to Electron?** No. Plain TypeScript for a Chromium page and its worker; the resolver, the output plan and the client run
under plain vitest, and the build runs there over the real bundler. The Vite plugin that gives the worker its data lives in
[`../../../../../scripts/build/bundles/agent-build-data.ts`](../../../../../scripts/build/bundles/agent-build-data.ts). Durable.

**What it depends on.** [`../workspace/`](../workspace/) (the path rules, the store, the tool type), [`../../../../integrations/library-ref.ts`](../../../../integrations/library-ref.ts)
for the reference that names the bundler's module, and two packages carried inside the worker's script: `esbuild-wasm` (MIT)
and `preact` (MIT). Both are JavaScript and WebAssembly; neither is a native module.

**What it must never import.** `electron`, anything under `../../../../main/`, or a module that reaches the network. Nothing here
names `fetch`, a socket, `importScripts` or a second worker; the one `new Worker` of the agent is in `spawn.ts`, and a test
fails the build when another script of the bundle holds one.

**Owner stream.** `integrations`.

## Design notes

**The page and the worker have no network, and each part of that is held by something that fails when it breaks.** There are five
layers, from the outside in. (1) The agent's session is sealed: a request to anything but the agent's own origin is cancelled in
the session, whoever made it, a worker included (`sealVerdict`; [`../../../../main/integration-host/`](../../../../main/integration-host/)).
(2) Every file the agent serves carries a policy that allows a connection only to itself and to `data:` and `blob:`, and a worker
only from itself or `blob:`. (3) The worker's script names no way out: the bundle test searches its text for `fetch(`, `XMLHttpRequest`,
`WebSocket`, `EventSource`, `sendBeacon`, `importScripts`, `new Worker`, `SharedWorker`, `RTCPeerConnection` and `WebTransport`, and
`scripts/build/bundles/agent-build-data.ts` cuts the two spans of the bundler's own source that named them (a worker of its own and a download of
its module) and stops the build when a new version of the bundler names another. (4) The worker reads nothing beside itself: the
bundler's module and the packages of the set are text inside its script, and the bundler is run in the worker's own thread. (5) The
resolver answers every import from the files the page handed over, so a path that leaves the folder, an address and a package outside
the set are refused before any file is read. A `data:` or `#` reference in the `url()` of a style sheet is left as written: neither is fetched. The first two are the browser's, tested by the specs of the sealed agent; the last
three are tested here (`tests/resolve.test.ts`, `tests/run.test.ts`, `src/packages/agent/tests/bundle.test.ts` and
`build-worker.test.ts`) and in the real shell (`src/packages/agent/e2e/e2e-builtin-ai-agent-build.test.ts`, where a worker the page starts
is refused every way out and the loopback server it tries sees nothing).

**The bundler's module is carried as data in the worker's script, and named by a library reference, not served as a file.** A
module served beside the worker would have to be fetched, and a worker that names `fetch` cannot be told from one that could reach
anywhere. So the module is gzipped, written as base64 into the script, and the script is one of the pinned files of the agent's
bundle. `ESBUILD_LIBRARY` (`lib.esbuild@0.28.2` and the SHA-256 of `esbuild.wasm`) names it in the form a library reference has,
and the worker unpacks it, hashes it and compiles it only when the hash is that one; a module that does not match is never run and
a build says the bundler could not start. An update of `esbuild-wasm` changes the hash, and a test fails until the reference names
the new one. The module is 14 MB of WebAssembly, 3.7 MB gzipped and 5 MB as base64, so the browser's main chunk carries about 5 MB
more text than it did, and the worker's script is read only when the page starts the worker for a first build. The manifest of the
agent's bundle does not declare the module as a library: a declared library is served to a page by
hash through the library route, which the agent's host does not use because it would be a request.

**The curated set is two files of one package, provisional.** `preact` and `preact/hooks` are single ES modules with no
dependencies besides each other, small enough to ship in the worker's script, with a JSX factory the bundler can target without
configuration. A heavier library, a package that needs Node's resolution rules, or one with many files would grow the worker's
script and ask for resolution the resolver does not do. Each entry of `CURATED_SET` is a file of an installed package, its
SHA-256 and the reason it is there. The hashes are checked when the bundle is built (the build stops on a file that differs), again
in the worker when it starts, and a package whose file fails there is refused by name while a build that does not use it still
works. A new package needs a reason in `why` and a use the practice tests show a model reaches for.

**A site starts from one of two templates, provisional.** The static page is HTML and CSS with nothing to bundle, for the plain
page most requests are. The client-side app is a component written in JSX with `preact`, bundled into one script, for a page that
changes as the person uses it. Both carry a `site.json`; the model may edit it, and a folder without one is built by copying.

**The bounds are named constants, and each one has a test.** A build takes at most `MAX_BUILD_MS` (30 s, the worker's start
included: past it the worker is ended and the next build starts a fresh one), writes at most `MAX_BUILD_OUTPUT_FILES` (40) files
and `MAX_BUILD_OUTPUT_BYTES` (1 MiB), and names at most `MAX_BUILD_PROBLEMS` (5) problems of `MAX_PROBLEM_CHARS` (400) characters.
What is written is also held to the workspace's own bounds, so a `dist/` the workspace cannot hold fails the build with the
workspace's words and writes nothing.

**A build writes nothing unless it succeeds, and takes the checkpoint before it writes.** `dist/` is replaced by one transaction of
the store (`replaceFolder`): the step's checkpoint is taken first when the step has not taken one, the files that are not named go,
the ones that are written are, and the folder is the old one or the new one and never both. A restore to that checkpoint takes the
output away. A build that leaves `dist/` as it was (the same files) writes no checkpoint and says nothing changed.

**What a build reports is a count.** `new_site` counts the template and `build` counts how it ended, in two groups of the
workspace's counters; the hidden page leaves them in the usage cookie, in a fixed form, and a bug report
states them. A folder name, a file, a package or a word of a site is never counted.
