# `src/packages/web3/main/`: how the browser carries and starts its own web3:// integration

**What lives here.** What the browser does so that the integration in [`../integration/`](../integration/) runs the way an installed
protocol does. Its files are embedded in the browser when it is built, pinned by their hash and served through the loader's own path
([`../../../main/shipped-bundle/`](../../../main/shipped-bundle/)); its principal is an integration principal at an origin no site can hold; and what it may use is
recorded once, as an install's answer would have been. Everything else is the installed path: its row is read by the registry like any row, its
host is started from that row, and every page it serves is answered through the active row of the scheme.

| File | Job |
|---|---|
| `index.ts` | The door: the declaration, `embeddedWeb3BundleHash`, `seedWeb3Grant` and `builtinWeb3Spec`, which is all core imports of the package |
| `assemble.ts` | Names the files (the page, its script and the EthStorage worker) and hands them to the shipped-bundle assembly; the build runs it once |
| `embedded.ts` | The one place the build leaves the bundle, read by the shipped-bundle reader: `embeddedWeb3Bundle`, which throws when the build left none, and `embeddedWeb3BundleHash`, the hash the row is judged under, which is absent when there is none |
| `host-spec.ts` | `WEB3_PRINCIPAL`, `web3HostSource` and `builtinWeb3Spec`: the `HostSpec` of the host, read from its registry row like an installed protocol's, by the shipped-bundle host spec configured for this row |
| `grants.ts` | `seedWeb3Grant`: the grant of the type and every group of the code it uses, brought up to the declaration this build ships at each start |

**Tied to Electron?** `host-spec.ts` (through the host service types) is tied to Electron; the other files import nothing from `electron` and run under plain vitest.

**What it depends on.** [`../../../main/integration-host/`](../../../main/integration-host/) (the host spec), [`../../../main/integrations/`](../../../main/integrations/) (the registry rows,
the install question's pieces), [`../../../main/shipped-bundle/`](../../../main/shipped-bundle/), [`../../../broker/policy/`](../../../broker/policy/).

**What it must never import.** The renderer; the verifier host or anything under `../../../main/verifier/`: serving reaches this row only through the registry and the router, as it reaches any row.

**Owner stream.** `integrations`.

## Design notes

**Nothing here is a privilege.** The row is a `protocol` row with a principal and a declaration, and the registry, the router, the answerer
that holds each call to the active row of its scheme, the trust code and Settings treat it by what it declares. The one place that knows it is
this folder and the line in `builtins/index.ts` that lists the row; `tests/no-privilege.test.ts` fails when a file of serving, trust or
Settings names it, or branches on a protocol row being built in.

**Its host has a network only while the person holds a server of it.** An installed protocol is started with the browser's sockets (`egress`) when its
record holds a server its declaration names and the person switched on, and this host is started the same way, from the same record, by the same function
(`hostEgress`). It declares one server, EthStorage's, as an optional need, so the record holds it off and the host starts with no sockets: it reads
Ethereum only through `context.use('ETH_NET_0_1_READONLY')` and names only through `context.use('NAMES_0_2_READONLY')`. A unit test (`bundle.test.ts`)
checks that the page script names none of the other ways to reach out (`XMLHttpRequest`, `WebSocket`, `EventSource`, `sendBeacon`, `RTCPeerConnection`
and the like), has the one `fetch` of its EthStorage reader and starts one worker, and that the worker script names no way to reach out at all. A file kept in EthStorage answers that EthStorage files are off, naming
where to turn them on, until the person turns the switch on in Settings; the host then starts again with that one server and the sockets reach it and
nothing else. The switch is drawn as an installed row's is.

**The grant is recorded at the start, not asked.** The person is not asked about something that comes with the browser, and the record is what
an install accepted as drawn would write (every group on, and each row the install question draws as off, such as EthStorage's server, off). When the declaration this build ships differs from the one the record was made for
(a use added or dropped by an update), the next start brings the record up to it as an accepted update would: a use no longer declared is
dropped, a new one is granted every group, and what the person switched off for a use that remains is kept. A use whose groups the person
turned all off stays in the record with no group, so it stays off: only a use the declaration newly names arrives on. The servers of its network
go through the merge an accepted update of an installed copy uses (`netGrantsAfter`), since a browser update is the accepted update of this row: a
server the declaration newly requires, or one that turned from optional to required, is on, a new optional one is off, an optional one the person
turned on stays on, and one the declaration no longer names is gone.

**It is judged under its code, as an installed copy of the same files is.** The registry row carries the hash the build pinned the files
under (`bundleHash`), so the identifier the providers are asked about it is `integration:<bundle hash>#web3`, the one an installed copy of
the same bundle has; a build that ships new files is unjudged until a provider judges them. A build with no embedded files (a unit test)
names no integration. The build writes the identifier beside the browser's code (`shipped-integrations/builtin-web3.json`, see
[`../../../main/shipped-bundle/`](../../../main/shipped-bundle/)). The revocation list names the row as it names any row: by its declaration or its origin.

**The build runs the page against the scheme file before it pins it.** `scripts/build/bundles/builtin-web3-bundle.ts` runs the bundled script's
`PROTOCOL_0_1` through the offline vectors of `src/standards/schemes/web3.json`, the same vectors an installed row for `web3` is held to at
install, and fails the build when one differs.
