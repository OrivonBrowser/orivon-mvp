# `test/apps/integrations/ethfs-site/`: the EthFS Web3site

**What lives here.** `files/` is a copy of the site `apps/ethfs/site/` of the ports repository: the page that uploads files and folders to EthFS,
shows the tree of what was uploaded, lists real files already on Ethereum and opens any of them by pointer, name or `eth://` address. It talks to
the browser only through `ETHFS_0_1`. `site.mjs` returns the files as a map with the manifest the site carries (`.well-known/orivon.json`, which
declares the code it uses and a copy of the integration that answers it for this site alone), and as the routes of a loopback server.

**What a spec does with it.** `e2e-ethfs-site.test.ts` serves `ethfsRoutes()` from a loopback server, registers the origin as a Web3site granted
`ETHFS_0_1`, and drives the page: it opens an example by pointer, uploads a folder through the browser's single sheet, and reads the tree back
from a chain that runs the FileStore's and the factory's calls. A spec that serves the site by a name uses `ethfsSiteFiles()`.

**The chain a spec runs on.** The spec uses the modelled loopback chain (`startEthfsChain`), which runs the factory's and the FileStore's calls but not their bytecode; the same flow on a real chain (Sepolia) is practice test PT-IX-13d-1, and the devnet spec `e2e-ethfs-anvil.test.ts` covers the real contracts for the library.

**Refreshing the copy.** `files/` is `apps/ethfs/site/` of the ports repository. Copy that folder over it after a change there; the library
inside (`files/library/ethfs-library.js`) is made from `src/packages/ethfs/integration/library/` by `apps/ethfs/build/bundle-library.mjs` in the ports repository, and
records on its second line a hash of the sources it was made from. `src/packages/ethfs/integration/library/tests/site-library.test.ts` recomputes that hash and fails when the
library changed after the copy was made, and when the refusals the site's own EthFS tells the browser differ from the built-in's.

**What it depends on.** Nothing at runtime beyond its own files.

**What it must never import.** Anything under `src/`.
