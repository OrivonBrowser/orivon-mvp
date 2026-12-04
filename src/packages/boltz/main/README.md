# `src/packages/boltz/main/`: the listing of the Boltz packet

**What lives here.** `index.ts`, the one door core imports: `BOLTZ_PACKET`, the listing `src/main/preinstalled/packets.ts` carries (the package's name, the address it is published at, the ids of the integrations it declares and
the publisher the browser reads it against). The build turns the package into the packet's files and the profile's first start adds them ([`../../../main/preinstalled/`](../../../main/preinstalled/README.md)).

**Tied to Electron?** No: a plain value over `../integration/declaration.ts`.

**What it depends on.** [`../integration/`](../integration/) and the type of a listing ([`../../../main/shipped-bundle/packet.ts`](../../../main/shipped-bundle/packet.ts)).

**What it must never import.** `electron`, or another package.

**Owner stream.** `integrations`.
