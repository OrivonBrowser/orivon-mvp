# `src/packages/swarm/node-protocol/`: what the Swarm node is made of, as plain files

**What lives here.** What the Swarm package and core's shared pieces use of Orivon's Swarm light node (Rust, `wasm32-wasip2`, by jco), which runs in the page of
[`../`](../) (arguments, YAML, data directory, readiness, chain import and keystore: its `node/`). Here:
[`node-key.ts`](node-key.ts) makes the keystore of a data directory, [`key-files.ts`](key-files.ts) names the key's files (it stays apart because
`node-key.ts` imports it and a page that writes the node's arguments loads no Node module), [`chain-mapper.ts`](../node/chain-mapper.ts) (in the package's `node/`) maps the node's chain reads to calls,
[`storage-plan.ts`](storage-plan.ts), [`upload-plan.ts`](upload-plan.ts) and [`upload-clock.ts`](upload-clock.ts) are what a person reads of storage and publishing, [`site-tar.ts`](site-tar.ts) is the archive a folder is posted as,
and [`protocol.ts`](protocol.ts) is its name and the notices the browser and the verifier host exchange. The node serves Bee's HTTP API on a loopback port; the Swarm protocol reads chunks from
that endpoint and verifies every one of them, so nothing here is trusted for content. Core finds the endpoint at the loopback port the installed
declaration lists ([`page-node.ts`](../../../main/verifier/page-node.ts)).

**Durable.** Every file here takes what it needs as arguments and runs under plain vitest; the page it runs
in ([`../integration/`](../integration/)) is plain TypeScript for Chromium. The main process's side is
[`../main/`](../main/) (`node-subsystem.ts`).

**What it depends on.** [`../../../protocols/local-node/`](../../../protocols/local-node/) (the protocol types) and
[`wasi-p2/`](https://github.com/OrivonBrowser/orivon-shim/tree/main/src/shim/wasi-p2/) of `@orivon/shim` (`jco-output.ts`, which names the node's one import of the browser).

**What it must never import.** `electron`, and [`src/main/`](../../../main/) beyond types.

**Owner stream.** `ens-ipfs`.

Why the code here has its shape, what the node's options do and what each pinned address is for: [`DESIGN.md`](DESIGN.md).
