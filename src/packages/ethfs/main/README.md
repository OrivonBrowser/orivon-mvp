# `src/packages/ethfs/main/`: the listing of the eth:// package

**What lives here.** The door of the package: `ETHFS_PACKET`, the `PacketListing` that names the package (`ethfs`), the site it is added from (`ethfs.orivon.eth`), the integration ids its row holds and the publisher the build records for it.
`../../preinstalled.ts` lists it before `web3`, and the build turns `../packet.ts` into the files of that site. The browser adds those files at the first start of a profile through the install every added integration takes, with the question
answered as it is drawn: its row is `https://ethfs.orivon.eth#eth`, its host is started from the profile's pinned copy, and every page it serves is answered through the active row of the scheme. Nothing else here is the package's: core holds
no row, principal or host of it.

| File | Job |
|---|---|
| `index.ts` | The door, which is all core imports of the package: `ETHFS_PACKET` |
| `tests/` | What the package proves of itself: the packet's content and hash, the install that equals an Add, the order before `web3`, the script's reach, and that no core file names the row or the package |

**Tied to Electron?** No: the door imports types only, and the tests run under plain vitest.

**What it depends on.** [`../../../main/shipped-bundle/`](../../../main/shipped-bundle/) (the packet types) and [`../integration/`](../integration/) (the declaration).

**What it must never import.** The renderer; the verifier host or anything under `../../../main/verifier/`: serving reaches this row only through the registry and the router, as it reaches any row.

**Owner stream.** `integrations`.

## Design notes

**Nothing here is a privilege.** The row is an installed `protocol` row with a principal and a declaration, and the registry, the router, the answerer that holds each call to the active row of its scheme, the trust code and Settings treat it by what
it declares. `tests/no-privilege.test.ts` fails when a file of core names the row or the package. The Ethereum node row and its provider are the node's and stay out of that scan until the node joins a package.

**Its host has no network.** The declaration names no server, so the host starts with no sockets: it reads Ethereum only through `context.use('ETH_NET_0_1_READONLY')`, as each call was handed that code. `tests/packet.test.ts` checks that the page script
names none of the ways to reach out (`fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `sendBeacon`, `RTCPeerConnection` and the like).

**The first start records what an Add of the same files records.** The person is not asked about something the browser adds for them: `tests/packet.test.ts` installs the packet and an Add of the same files and compares the two. A later version of the
packet reaches the profile as an accepted update of an installed copy does.

**It is judged under its code, as an installed copy of the same files is.** The identifier the providers are asked about it is `integration:<bundle hash>#eth`; a build that ships new files is unjudged until a provider judges them, and a page it serves is
never rated above the package.
