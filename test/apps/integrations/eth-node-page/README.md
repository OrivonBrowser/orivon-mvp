# `test/apps/integrations/eth-node-page/`: a network node that is a page

**What lives here.** `files/` is the bundle of a site whose page, `node.js`, provides `ETH_NET_0_1_READONLY` from a static map of one
chain (chain id, head, two balances, one nonce) and refuses a range of logs wider than it scans, as the standard's tests ask of a node. A few addresses that are no account make it behave for a spec: hold a call open until
the browser withdraws it, ask for the score of a site inside the call it is answering (once as the call, once on its own behalf, and once
for a site that never answers), say what it was handed, and refuse with `invalid`. `window.nodeState()` tells what happened to the page.
`site.mjs` returns the files as a map, and as the files of a site that offers the page as a network node using `WEB3_SCORE_0_1`.

**What it depends on.** Nothing at runtime beyond the page's own files.

**What it must never import.** Anything under `src/`.
