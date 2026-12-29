# `src/packages/ipfs/main/pinning/`: the pinning page's section of the bug report

**What lives here.** The browser's side of what the pinning page says of itself. The page (`../../pinning/`, the `ipfs-pinning` declaration that answers `PINNING_0_1`) tells its host, through the report door (`OFFER_REPORT`),
whether a service is set and how each of its own connect and forget calls ended, by a closed word; `pinning-section.ts` keeps what it said and states it as the package's second section of the bug report, `packages.ipfs-pinning`
(`service`: `set`, `none` or `unknown` before the page has said; `setups`: the count of each outcome). Nothing in the browser asks the service anything: a publish sends it nothing and a Delete asks it nothing. The browser holds no token,
makes no call to the service and keeps no vault: the page does, in its own session, with its own `secrets`.

| File | What it is |
|---|---|
| `pinning-section.ts` | Registers the section, takes the page's reports (one whole count for each load of the page, which it adds up) and states the section: closed words and counts, never an address, a token or a content id |

The section is apart from the node's (`../node-report/publish-section.ts`) because the node's counts can take most of the keys a section may hold.

**Tied to Electron?** No: it takes the reports the host hands it.

**What it depends on.** [`../../pinning/pinning-report.ts`](../../pinning/pinning-report.ts) (the words and the shape of a report), [`../../../../main/diagnostics/package-sections.ts`](../../../../main/diagnostics/package-sections.ts) (the guard that closes the section's keys and words).
