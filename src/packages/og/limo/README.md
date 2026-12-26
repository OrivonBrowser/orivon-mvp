# `src/packages/og/limo/`: og.limo's own address for a `.og` name

**What lives here.** The second `name-resolution` integration of the package `orivon.og` (`<origin>#og-limo`, "OG.LIMO websites"). Some `.og` sites are published by og.limo and have no record on Ethereum; this resolver asks og.limo for the address it keeps for such a name. It answers `NAMES_0_1` for `.og`, stands below the first resolver in the person's order and is turned off or removed alone.

| File | What it is |
|---|---|
| `declaration.ts` | The declaration: a hidden page, the Ethereum read code and one server, `og.limo:443` |
| `pages.ts`, `host.ts` | The page and its script |
| `resolver.ts` | Which names are asked about, the registry read that comes first, and the answer |
| `managed.ts` | The request to og.limo and the reading of what it answers |

**What it answers.** Only one label under `.og`, letters and digits with hyphens inside, 32 at most. It reads the registry's owner of the name through the person's Ethereum nodes, with proof. Unless the 2022 wrapper or the OG.LIMO wrapper holds the name it answers nothing and sends nothing, so og.limo hears only names it can serve. Then `GET https://og.limo/api/ipfs-site?name=<label>.og`, with no cookie, no referrer and no redirect followed, within 8 seconds and 4 KB. An answer about the name asked with `managed` null is nothing; with an IPFS or IPNS address with no path it is one `ipfs` record; anything else, or no answer, fails the look-up with its reason.

**It is never proven.** The answer is one server's unsigned word, so `provenance.proven` is false and the page information says the name is not proven. That the name has a wrapper is proven; what the site is, is not. The page information names this resolver as the one that chose the record; its line for the name is worded after the Ethereum node the owner was read from (`src/main/verifier/resolver-rows.ts`, `carriedWords`), as for every resolver the build carries whose answer is unproven.

**Why a declaration of its own.** The first resolver holds no network access and keeps none: the person can turn this one off alone, and a resolver that opens its own connection is not asked in a tunnel's tab. A name the first resolver finds nothing for therefore ends, in such a tab, on the browser's words that `.og` names do not open through a tunnel yet.

**Why a page and not a Worker.** A Worker holds no grant.

**What it may import.** `../integration/`, `../../../contracts/`, `../../../standards/record-reading.ts` and `../../../protocols/resolution/`. **What it must never import.** `../main/`, `electron`, another package.

**Tied to Electron?** No.
