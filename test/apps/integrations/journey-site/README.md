# `test/apps/integrations/journey-site/`: a site that brings one integration of four types

**What lives here.** `site.mjs` builds the files of a site whose manifest declares a network node, a data source, a Web3 Score provider
and a name resolver, so a single install covers a journey across types. The three that run as pages reuse the scripts of other fixtures
under entries of their own (`files/node.html`, `files/source.html`, `files/names.html`): the Ethereum read node of
[`node-pages/eth/`](../node-pages/eth/), the Arweave source of [`arw-like-source/`](../arw-like-source/) and the `.fixturens` resolver of
[`fixturens-resolver/`](../fixturens-resolver/). `probe.js` of [`node-pages/btc/`](../node-pages/btc/) is loaded by all three, so a spec reads
what each page was handed and what it stored with the same code. The score provider is not a page: it is the address the spec publishes.

**What it depends on.** The fixtures named above, read as files; nothing at runtime beyond the pages' own files.

**What it must never import.** Anything under `src/`.
