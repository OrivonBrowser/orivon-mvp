# `src/broker/grants/`: what the user actually agreed to

**What lives here.** The ledger of manifests and grants per origin or integration principal, its
persistence, and the hash that names a holder's storage on disk: the whole hash for a directory,
its first 32 digits for a session folder (`origin-hash.ts`'s `hashedPartitionName`), and what a holder has
spent today of a metered group.

**What it depends on.** [`src/contracts/`](../../contracts/), [`../policy/`](../policy/),
[`../adapters/atomic-write.ts`](../adapters/atomic-write.ts), and
`node:fs`/`node:path`/`node:crypto`.

**What it must never import.** `electron`, [`../handles/`](../handles/) or
[`../transport/`](../transport/). This directory is *consulted by* those; an edge the other way
would let a transport detail decide what a grant means.

**Tied to Electron?** No. `node-ledger-storage.ts`, `node-code-grant-storage.ts` and `node-meter-storage.ts` are the only files that
touch disk, through Node.

**Owner stream.** `broker`.

## The rule this directory exists to hold

**A capability check reads the GRANTS, never the manifest.** The manifest is what an app
declared; the grant is what a person approved (`open-questions.md` A18). `GrantLedger` holds
both, apart, so the narrowing happens in one place: the capability entry points.

**Why it is so** is in [`DESIGN.md`](DESIGN.md): read it only when changing a decision there.
