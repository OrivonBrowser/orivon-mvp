# `src/main/standards/`: the modules and decoders this process uses

**What lives here.** The process-wide registry of Standard boundary modules and the decoders compiled into the
browser. Two files, both plain TypeScript:

| File | What it is |
|---|---|
| `live-registry.ts` | the one registry of the process: it starts with the official modules, each checked against its pinned hash, offers the broker the read side, and installs and removes the modules integrations bring after checking who may define the code |
| `builtin-decoders.ts` | the decoders compiled into the browser, registered by id; `decodeFacts` answers the facts of a payload under a module's decoder, and `unavailable` for a WebAssembly one |

The format, the rules and the official modules are in
[`docs/architecture/standard-boundary-module.md`](../../../docs/architecture/standard-boundary-module.md); the
code that validates and answers questions about a module is in [`../../standards/`](../../standards/).

**Tied to Electron?** Not in this directory: both files import `node:crypto` at most and run under plain vitest.
Where they are wired into the main process, in the broker's setup, does rely on Electron.

**What it depends on.** [`../../standards/`](../../standards/) (the registry, the official modules, the built-in
decoders that live there), [`../../broker/policy/standard-code.ts`](../../broker/policy/standard-code.ts) and
`node:crypto`.

**What it must never import.** `electron`, anything under `src/wallet/`, or anything that opens a connection. A
decoder that belongs to the wallet is registered by the wallet's own wiring, by id; this directory does not know
it.

**Owner stream.** `broker`.

## Design notes

**The official modules are data, bundled.** They are JSON files imported by `src/standards/official/index.ts`, so
the bundler writes them into the main process's one file and nothing reads them from disk at run time; a unit
test bundles the registry and checks that the modules are inside it. `createLiveRegistry` throws when an official
module differs from its pin, because a changed file that nobody re-pinned is a mistake that should be loud. The
registry is made on first use and nothing calls it yet (this build), so whoever wires it into the main process
creates it at start-up, and a mismatch then stops the start.

**An official code is never replaced.** `install` refuses a module whose code Orivon ships, whoever asks, and
`uninstall` leaves it, and removing any other module follows the rule of installing it: a third party's module can define its own `CODE@definer` and nothing the browser already
means.

**The registry hands out the read side.** The installer holds the whole `LiveRegistry`; the broker and the
router are given `view`, which has no way to install.

**A WebAssembly decoder is never run here.** A third party's decoder is code; the process that bounds it by
memory and time does not exist yet, so `decodeFacts` answers `unavailable` and the confirmation shows the call
without plain facts.
