# `src/protocols/local-node/`: the host that runs a node on this computer, as WebAssembly

**What lives here.** What a node runs on (a Rust program built for `wasm32-wasip2`, transpiled by jco) and
everything it is handed, for every kind of node. A node serves an HTTP API on a loopback port; the protocol that
uses it reads from that endpoint and verifies what it reads, so nothing here is trusted for content. A node runs as
an installed integration's page, which holds its API's port and loads these pieces from its own bundle; the browser
neither starts nor stops it ([`../../main/verifier/page-node.ts`](../../main/verifier/page-node.ts)). [`component-source.ts`](component-source.ts)
loads jco's output from bytes a page has already checked (each file is read through [`pinned-file.ts`](pinned-file.ts)), [`node-net-policy.ts`](node-net-policy.ts) holds the limits of the sockets
a page gives a component, [`clock-lead.ts`](clock-lead.ts) and [`wall-clock.ts`](wall-clock.ts) correct a wrong clock, and [`protocol.ts`](protocol.ts) is what the shell and a node say to
each other, and the state a node is read as. The shell's side is `page-node.ts` and its neighbours.

**What a kind supplies.** A `NodeIdentity` ([`kind.ts`](kind.ts)) and nothing else here: the rest of a kind (its arguments, its config files, how it tells that it is ready) lives in its own
package, which builds them in its node's page.

```ts
interface NodeIdentity {
  readonly name: string // the resources folder and the manifest's name (resources/<name>/<name>.json), and the key a kind is found by
  readonly noun: string // how a sentence names it after "the": 'Swarm node'
}
```

Both nodes are an installed integration's page now, and their arguments are built by the pages ([`config.ts`](../../packages/ipfs/node/config.ts),
[`config.ts`](../../packages/swarm/node/config.ts)). What the person chose that a kind turns into arguments travels in the start config's
`options`, plain strings that main reads at each start, so a changed choice reaches the next start. A secret a kind needs (a key's
password) travels in the same message as `secret`, which the node's page makes or unseals at each start through the browser's secrets: it reaches the node's arguments and goes nowhere else, so it is never in the data directory in plain text, in
an environment or in a log line, and `kept: false` says it lives for this run only and what it protects dies with the run.

The environment variables `ORIVON_<NAME>_DIR` (a directory of files to run, still hash-checked) and
`ORIVON_<NAME>_LOG` (`1` prints the node's log, and writes all of the host's output to the browser's log, uncapped and uncollapsed:
[`../../main/diagnostics/README.md`](../../main/diagnostics/README.md)) follow from the name (`envName` in [`protocol.ts`](protocol.ts)).

**A page never reaches a node's port.** Main cancels every request from any tab, app or frame, in any session, to a
loopback port a local node holds, whichever spelling of loopback it uses ([`../../main/sessions/local-node-port-gate.ts`](../../main/sessions/local-node-port-gate.ts)).

**Durable.** No file here uses Electron: each takes what it needs as arguments (a channel to a parent, a directory or a source of checked bytes)
and runs under plain vitest, so a node's page and a process share them.

**What it depends on.** `orivon-shim/wasi-p2/` (the WASI 0.2 host, which is
durable), [`../../broker/policy/address.ts`](../../broker/policy/address.ts) (the address classifier the datagram rule reads), [`../../broker/route/`](../../broker/route/) (the provider type a route is read through) and [`../gateways/`](../gateways/) (the DNS-over-HTTPS query and the allowlisted fetch, which the verifier host uses too). Which addresses a node reaches is the broker's decision, by the grants below.

**What it must never import.** `electron`, and [`src/main/`](../../main/) beyond types. A component is not
app code, but nothing here may reach for a window, a session or a profile. Nothing here imports a
kind's folder, so a kind's code cannot leak into the shared host.

**Owner stream.** `ens-ipfs`.

**Why it is so** is in [`DESIGN.md`](DESIGN.md): read it only when changing a decision there.
