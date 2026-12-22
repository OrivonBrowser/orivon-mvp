# `src/protocols/car/`: a CAR as a writer makes it

**What lives here.** [`car-write.ts`](car-write.ts), the one place a CAR (v1) is written: `carHeader` names the roots in dag-cbor's canonical key order, and `carOf` follows it with each block as the length
of its CID and bytes, its CID and its bytes, root first. A reader that checks every block against its CID, as a node's import does, takes what this writes. It knows no protocol and holds no block: the
caller hands it the CIDs and the bytes. Its callers are the IPFS package's kept copies ([`../../packages/ipfs/node/kept-copies.ts`](../../packages/ipfs/node/kept-copies.ts)) and the AI agent's CAR of a folder
([`../../packages/agent/integration/codes/folder-car.ts`](../../packages/agent/integration/codes/folder-car.ts)); the reader of a CAR's header is [`../../packages/ipfs/library/car-root.ts`](../../packages/ipfs/library/car-root.ts).

**Not tied to Electron.** Durable. Pure over the bytes it is given.

**What it depends on.** `multiformats` (the `CID` type) only.

**What it must never import.** `electron`, `src/main/`, `src/loader/`, `src/broker/`, any `node:*` module, and any package: a package's CAR code that is not about the format stays in the package.

**Owner stream.** `ens-ipfs`.
