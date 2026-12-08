# `src/packages/swarm/publisher/`: what the Swarm package keeps for the sites that publish through it

| File | What it is | Tied to Electron? |
|---|---|---|
| `page-vault.ts` | The secrets the publisher keeps (a feed's key, a site's write counts, the token of the node the person named): sealed by the package's `secrets`, kept as ciphertext in the node page's own storage under `vault/`, and held for the run only where nothing seals | No: plain TypeScript for a Chromium page |

**What it may import.** Core's generic machinery and the package's own `integration/page-store.ts` and `node/secret.ts`. **What it must never import.** `electron`, `node:*` and another package.
