# `test/apps/integrations/bad-eth-node-page/`: a network node that fails its tests

**What lives here.** `files/` is the bundle of a site whose page, `node.js`, claims `ETH_NET_0_1_READONLY` and answers where the standard has
a node refuse: any string is an address to it, and any range of logs is one it will scan. The tests an install runs for the code expect a
refusal of each, so the install turns it away. `site.mjs` returns the files as a map, and as the files of a site that offers the page as a
network node.

**What it depends on.** Nothing at runtime beyond the page's own files.

**What it must never import.** Anything under `src/`.
