# `src/main/builtin-web3/`: how the browser carries and starts its own web3:// integration

**What lives here.** What the browser does so that the integration in [`../../builtin-web3/`](../../builtin-web3/) runs the way an installed
protocol does. Its files are embedded in the browser when it is built, pinned by their hash and served through the loader's own path
([`../shipped-bundle/`](../shipped-bundle/)); its principal is an integration principal at an origin no site can hold; and what it may use is
recorded once, as an install's answer would have been. Everything else is the installed path: its row is read by the registry like any row, its
host is started from that row, and every page it serves is answered through the active row of the scheme.

| File | Job |
|---|---|
| `assemble.ts` | Names the files (the page, its script and the EthStorage worker) and hands them to the shipped-bundle assembly; the build runs it once |
| `embedded.ts` | The one place the build leaves the bundle, and the throw when it left none |
| `host-spec.ts` | `WEB3_PRINCIPAL`, and `builtinWeb3Spec`: the `HostSpec` of the host, read from its registry row like an installed protocol's |
| `grants.ts` | `seedWeb3Grant`: the grant of the type and every group of the Ethereum code it reads through, recorded once when no record exists |

**Tied to Electron?** `host-spec.ts` (through the host service types) is tied to Electron; the other files import nothing from `electron` and run under plain vitest.

**What it depends on.** [`../integration-host/`](../integration-host/) (the host spec), [`../integrations/`](../integrations/) (the registry rows,
the install question's pieces), [`../shipped-bundle/`](../shipped-bundle/), [`../../broker/policy/`](../../broker/policy/).

**What it must never import.** The renderer; the verifier host or anything under `../verifier/`: serving reaches this row only through the registry and the router, as it reaches any row.

**Owner stream.** `integrations`.

## Design notes

**Nothing here is a privilege.** The row is a `protocol` row with a principal and a declaration, and the registry, the router, the answerer
that holds each call to the active row of its scheme, the trust code and Settings treat it by what it declares. The one place that knows it is
this folder and the line in `builtins/index.ts` that lists the row; `tests/no-privilege.test.ts` fails when a file of serving, trust or
Settings names it, or branches on a protocol row being built in.

**Its host has no network.** An installed protocol that holds its type's grant is started with the browser's sockets (`egress`). This host is
started without them: it reads Ethereum only through `context.use('ETH_NET_0_1_READONLY')` and names only through `context.use('NAMES_0_2_READONLY')`, and the build checks that its scripts name no way to
reach out beyond the one `fetch` of its EthStorage reader, which has no socket to use here. So a file kept in EthStorage answers that EthStorage
files are off until this host can be handed a network the way an installed row's is. The switch for the type's grant is recorded and drawn as an
installed row's is.

**The grant is recorded at the start, not asked.** The person is not asked about something that comes with the browser, and the record is what
an install accepted as drawn would write (every group on). A switch the person turns off in Settings is kept: no later start writes over a record.

**The build runs the page against the scheme file before it pins it.** `scripts/builtin-web3-bundle.ts` runs the bundled script's
`PROTOCOL_0_1` through the offline vectors of `src/standards/schemes/web3.json`, the same vectors an installed row for `web3` is held to at
install, and fails the build when one differs.
