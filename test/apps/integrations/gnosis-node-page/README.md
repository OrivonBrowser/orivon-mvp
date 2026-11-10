# `test/apps/integrations/gnosis-node-page/`: a Gnosis node that is a page

**What lives here.** `files/` is the bundle of a site whose page, `node.js`, provides `GNOSIS_NET_0_1_READONLY` from a static map of
one chain (chain id, head, one nonce, four balances) and refuses what the standard's tests ask of a node: an address that is none, and a
range of logs wider than it scans. It holds no code, no contract and no receipt, and answers `unavailable` to a read of them.

Three of its four balances are held in a form the standard does not allow: a decimal string, a leading zero, an empty `0x`. The node
gives each as it holds it, so a spec watches what the browser does with a provider whose answer is in the wrong form.

`site.mjs` returns the files as a map, as the files of a site that offers the page as a network node, and the accounts and balances the
page holds.

**What it depends on.** Nothing at runtime beyond the page's own files.

**What it must never import.** Anything under `src/`.
