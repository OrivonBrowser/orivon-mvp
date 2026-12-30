# `src/packages/unstoppable/integration/`: the resolver of Unstoppable Domains' names

**What lives here.** The reads of five chains and the script the browser runs in a hidden page. It only reads: no key, no signing, no broadcast.

| File | What it is |
|---|---|
| `declaration.ts` | The `name-resolution` declaration, with every server it may reach, and the manifest of the site |
| `host.ts`, `pages.ts` | The script that provides `NAMES_0_1` through `window.orivonIntegration`, its page and the icon |
| `resolver.ts` | `NAMES_0_1`: the home chain first, then Ethereum for a name Polygon does not hold |
| `endings.json`, `endings.ts` | The endings by the chain that holds their names, cut by [`scripts/data/unstoppable-endings/`](../../../../scripts/data/unstoppable-endings/README.md) |
| `servers.ts` | The servers of each chain, and `agreed`: what two of them say alike |
| `evm.ts` | The one call that reads a name on Polygon, Base, Sonic or Ethereum: `getData` of Unstoppable Domains' `ProxyReader` |
| `solana.ts` | The accounts that hold a name on Solana, derived from its labels, and what they say |
| `ethereum.ts` | The same call on Ethereum, through the person's nodes |
| `records.ts` | The keys read, and what they say of a site |
| `name.ts` | The name a host stands for |

**The order of records** is Unstoppable Domains' own for browsers: Swarm and IPFS content by the holder's `browser.preferred_protocols`, the older key `ipfs.html.value` when `dweb.ipfs.hash` names nothing, then the address the name forwards to, which is opened as an `https` record is. A value is free text its holder wrote, so one that names no whole site is no record. A name that holds only `dns.*` records says why it does not open: no certificate can tie a server to it.

**Solana.** The program publishes no document of its accounts beyond its interface. A name's token is derived from `[1, "sld", sha256(ending), sha256(label)]`, its properties from `[1, "domain_properties", token]` and a record from `[1, "record", version, token, sha256(key)]`, where the version is in the properties and rises when the records are cleared, beside the time the name ends: an expired name is nobody's. Real accounts in `tests/replies.json` hold the derivation. A public server answers for ten accounts at once at most.

**Why a page and not a Worker.** A Worker holds no grant.

**Not tied to Electron.** Durable. **What it must never import.** `electron`, `node:*`, `src/main/` or another package.
