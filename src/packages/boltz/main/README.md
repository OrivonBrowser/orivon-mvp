# `src/packages/boltz/main/`: the listing of the Boltz packet

**What lives here.** `index.ts`, the one door core imports: `BOLTZ_PAYMENT_CARRY` from `earlier-legs.ts`, and `BOLTZ_PACKET`, the listing `src/packages/preinstalled.ts` carries (the package's name, the address it is published at, the ids of the integrations it declares and
the publisher the browser reads it against). The build turns the package into the packet's files and the profile's first start adds them ([`../../../main/preinstalled/`](../../../main/preinstalled/README.md)).

`earlier-legs.ts` reads a stored leg of the Boltz swap an earlier version kept in core, with the file of swaps beside it (`payments/boltz-swaps.json`, read and never written), into the `keep`, the key and the
later step this package's leg takes; a lock that file cannot tell leaves the leg as it is, to be tried at the next start. `tests/recorded/` holds what that version wrote, one file for each state.

**Tied to Electron?** No: plain values and functions.

**What it depends on.** [`../integration/`](../integration/) the types of a listing and of a carry ([`../../../main/shipped-bundle/packet.ts`](../../../main/shipped-bundle/packet.ts)), the words of a send's end (`../../../main/payments/executors/executor.ts`), and the
invoice decoder and the Bitcoin library the record is checked with.

**What it must never import.** `electron`, or another package.

**Owner stream.** `integrations`.
