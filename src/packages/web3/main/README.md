# `src/packages/web3/main/`: the listing of the web3:// package

**What lives here.** The door of the package: `WEB3_PACKET`, the `PacketListing` that names the package (`web3`), the site it is added from (`web3.orivon.eth`), the integration ids its row holds and the publisher the build records for it.
`../../../main/preinstalled/packets.ts` lists it, and the build turns `../packet.ts` into the files of that site. The browser adds those files at the first start of a profile through the install every added
integration takes, with the question answered as it is drawn: its row is `https://web3.orivon.eth#web3`, its host is started from the profile's pinned copy, and every page it serves is answered through the active row of the scheme.
Nothing else here is the package's: core holds no row, principal or host of it.

| File | Job |
|---|---|
| `index.ts` | The door, which is all core imports of the package: `WEB3_PACKET` |
| `tests/` | What the package proves of itself: the packet's content and hash, the install that equals an Add, the scheme's vectors held offline, the scripts' reach, the provider and the health of the row, and that no core file names the row |

**Tied to Electron?** No: the door imports types only, and the tests run under plain vitest.

**What it depends on.** [`../../../main/shipped-bundle/`](../../../main/shipped-bundle/) (the packet types) and [`../integration/`](../integration/) (the declaration).

**What it must never import.** The renderer; the verifier host or anything under `../../../main/verifier/`: serving reaches this row only through the registry and the router, as it reaches any row.

**Owner stream.** `integrations`.

## Design notes

**Nothing here is a privilege.** The row is an installed `protocol` row with a principal and a declaration, and the registry, the router, the answerer that holds each call to the active row of its scheme, the trust code and Settings
treat it by what it declares. `tests/no-privilege.test.ts` fails when a file of core names the row or branches on a protocol row being built in.

**Its host has a network only while the person holds a server of it.** An installed protocol is started with the browser's sockets (`egress`) when its record holds a server its declaration names and the person switched on, and this host is started the same way,
from the same record, by the same function (`hostEgress`). It declares one server, EthStorage's, as an optional need, so the record holds it off and the host starts with no sockets: it reads Ethereum only through `context.use('ETH_NET_0_1_READONLY')` and names only
through `context.use('NAMES_0_2_READONLY')`. A unit test (`tests/packet.test.ts`) checks that the page script names none of the other ways to reach out (`XMLHttpRequest`, `WebSocket`, `EventSource`, `sendBeacon`, `RTCPeerConnection` and the like), has the one `fetch`
of its EthStorage reader and starts one worker, and that the worker script names no way to reach out at all. A file kept in EthStorage answers that EthStorage files are off, naming where to turn them on, until the person turns the switch on in Settings; the host then starts
again with that one server and the sockets reach it and nothing else. The worker is a file of the packet, started from the profile's pinned copy and from nowhere else.

**The first start records what an Add of the same files records.** The person is not asked about something the browser adds for them, and the record is what an install accepted as drawn writes (every group on, and each row the install question draws as off, such as
EthStorage's server, off): `tests/packet.test.ts` installs the packet and an Add of the same files and compares the two. A later version of the packet reaches the profile as an accepted update of an installed copy does.

**It is judged under its code, as an installed copy of the same files is.** The row carries the hash of the files the profile pinned, so the identifier the providers are asked about it is `integration:<bundle hash>#web3`; a build that ships new files is unjudged until a provider
judges them. The build writes the identifier beside the browser's code (`shipped-integrations/preinstalled-web3-web3.json`, see [`../../../main/shipped-bundle/`](../../../main/shipped-bundle/)). The revocation list names the row as it names any row: by its declaration or its origin.

**The install holds the page to the scheme file.** An installed row for `web3` is tested at install against the vectors of `src/standards/schemes/web3.json`, which the page's `PROTOCOL_0_1` answers with no server; `tests/scheme-vectors.test.ts` runs them against the
packet's script, and a vector that differed would refuse the install.
