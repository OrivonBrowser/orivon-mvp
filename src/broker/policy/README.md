# `src/broker/policy/`: pure decision functions

**What lives here.** The security-critical decisions, as pure functions: capability matching,
private-address classification, path confinement, origin derivation, the update decision table.

**What it depends on.** [`src/contracts/`](../../contracts/), types only, and `tldts` (a public-suffix lookup). `pin.ts` also reads the
record types (`standards/record-types/`) and `IDENTITY_TEXT` (`protocols/resolution/`).

**What it must never import.** **`electron`, `node:fs`, `node:net`, `node:dns`, or anything
that performs I/O.** This is what lets `createBroker({ dial, resolve, now, fs, keychain })` run
every capability test against stubs, with no Electron and no network
([`../index.ts`](../index.ts)'s header). An I/O step a decision needs is injected, as `paths.ts`'s
`realpath` is. An `electron` import here means the function does two jobs: put the effect one level up.

**Durable.** No Electron and no I/O, so it outlives a change of the engine beneath it.

**Owner stream.** `broker`, build step 2.

**Why it is so** is in [`DESIGN.md`](DESIGN.md): read it only when changing a decision there.
