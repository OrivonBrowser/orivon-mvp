# `test/apps/integrations/btc-node-page/`: a Bitcoin node that is a page, and a resolver beside it

**What lives here.** `files/` is the bundle of a site that offers two integrations: a network node, whose page (`node.js`) provides
`BTC_NET_0_1_READONLY` from a block explorer's Esplora routes fetched with the page's own `fetch`, and a resolver (`logic.html`) that
holds no network and no names (`resolver.js`: every name answers as one that does not exist, which passes the tests an install
runs). `probe.js`, loaded by both pages, tells what a page was handed and tries a socket, a lookup and a `fetch`, so a spec
measures the node and its sibling with the same code. `site.mjs` returns the files as a map, with the explorer's address written into
`config.js`.

**What it depends on.** Nothing at runtime beyond the page's own files; `test/support/esplora-fixture.ts` is the explorer it is pointed at.

**What it must never import.** Anything under `src/`.
