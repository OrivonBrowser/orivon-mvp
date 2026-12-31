# `src/protocols/verifier-host/`: the process that serves every protocol's pages

**What lives here.** The verifier host: an Electron utility process that runs every protocol's
providers ([`protocols.ts`](protocols.ts)), walks the person's rows for a name, an address or a record (each row's reader is its package's integration, asked through main), checks what a row reports against what the record names, and serves the result to
tabs from a loopback TLS server ([`serve/`](serve/)). Every untrusted parser (CCIP-Read answers,
DNS-over-HTTPS JSON, a row's reply) runs here, never in
the main process.
[`ADR-0030`](../../../docs/decisions/ADR-0030-a-eth-name-is-an-origin-served-by-a-verifier.md) is
the design.

**Tied to Electron.** Disposable. [`entry.ts`](entry.ts) is the utility-process entry and the one
file that imports `electron`; [`service.ts`](service.ts) takes Electron's `net` and the parent port
as arguments, so everything else runs under plain vitest.

Why some of it is shaped as it is: [`DESIGN.md`](DESIGN.md).

**What it depends on.** [`../resolution/`](../resolution/),
[`../gateways/`](../gateways/) (the fetch types, the block cache, the hedged race and the cooldown record, reused rather than copied), [`../../standards/`](../../standards/) (the identity a record names); from [`../../loader/`](../../loader/) the range parser, the content-type
map and the redirect rule, and from [`../../broker/policy/`](../../broker/policy/) the address
classifier, all reused rather than copied; from [`../../integrations/reserved.ts`](../../integrations/reserved.ts) the test of a reserved
namespace. Nothing here writes the profile.

**What it prints.** Main pipes the host's output into its own log, so a bug report holds it: at most 60 lines a minute, a line it
prints again and again once with a count ([`../../main/diagnostics/README.md`](../../main/diagnostics/README.md)). `ORIVON_VERIFIER_LOG=1`
writes every line, as `ORIVON_<NAME>_LOG` does for the other hosts.

**What it must never import.** [`src/main/`](../../main/) beyond type-only imports: main starts it
and talks to it over [`protocol.ts`](protocol.ts), and nothing else.
[`../../main/verifier/`](../../main/verifier/) is its other side. The exception runs the other way: main imports the leaf files
`local-rpc-fetch.ts` and `typed-address.ts`, each a rule it and the host apply alike.

**No chain is read here.** A chain's light client is its package's page's: the page loads the client's build from the packet's files and starts it when a read of the chain comes. The host keeps no part of the client: its failover, clock, factories and checkpoint rules are the package's own.

**The host asks for no local node.** It holds none and posts nothing to main for one: a package's reader that reads from a node wakes it through the package's own page or reaches its endpoint itself.

| File | What it is |
|---|---|
| `entry.ts`, `service.ts`, `protocol.ts` | the utility-process entry, the service over it, and the messages between main and the host |
| `protocols.ts`, `serve/` | the providers, and the loopback TLS server tabs load from |
| `gateway-consent.ts`, `provenance-limits.ts`, `partition-key.ts` | the person's yes for a row set to Ask, the caps on what a reply says, and a profile space's opaque key |
| `serve/error-pages.ts`, `serve/shell-relay.ts` | the error and held pages, and a host the shell serves from a copy it keeps |
| `tunnel-protocols.ts`, `routed-fetch.ts`, `tunnel-reads.ts`, `serve/routed-sites.ts` | a tunnel's own set of protocols and mounts |
| `serve/route-of.ts`, `serve/route-listeners.ts`, `serve/tunnel-decided.ts` | which route a connection arrived on |
| `name-chain.ts`, `name-chains.ts`, `integration-names.ts`, `integration-resolver.ts`, `node-asker.ts`, `names-rows.ts`, `walk-listing.ts` | walking the person's rows for a name, each asked through main |
| `name-records.ts`, `dnslink-values.ts`, `name-owner-protocol.ts`, `address-records.ts` | a page's lookup of a name, DNSLink values, and address records |
| `live-name-paths.ts`, `integration-guard.ts`, `requests-road.ts`, `host-spelling.ts` | the name router's sets, the forms of written names, and the guards on the host's own lookups and requests |
| `code-call-protocol.ts`, `protocol-call-protocol.ts`, `scheme-claim-protocol.ts`, `load-notices-protocol.ts` | the shapes of the messages for calls, claims and load steps |
| `scheme-rows.ts`, `scheme-row.ts`, `protocol-asker.ts`, `scheme-answerer.ts`, `serve/protocol-site.ts`, `serve/protocol-answer.ts`, `call-turns.ts`, `integration-source.ts`, `pace.ts` | pages of a scheme an integration claims, and the turns and deadlines of its calls |
| `record-source.ts`, `url-fence.ts`, `served-type.ts`, `direct-fetch.ts` | a record that names a web server, and the fence every URL passes |
| `record-fetch.ts`, `code-reads.ts`, `code-order.ts` | a principal's code and a page reading content by its record |
| `local-rpc-fetch.ts`, `typed-address.ts` | the two leaf files main imports |
| `serve/page-load-steps.ts`, `serve/load-progress-post.ts`, `serve/page-files.ts`, `requests-in-flight.ts` | a page load's steps and files, and cancelled requests |
| `serve/server.ts`, `serve/sites.ts` | the server and its kept mounts |
| `fixture-resolver.ts` | a test build's fixture names (none in a release build) |

How each behaves is in [`DESIGN.md`](DESIGN.md#how-the-host-behaves-in-full).

**Owner stream.** `ens-ipfs`.

**Why it is so** is in [`DESIGN.md`](DESIGN.md): read it only when changing a decision there.
