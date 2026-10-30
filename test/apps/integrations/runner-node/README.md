# `test/apps/integrations/runner-node/`: a network node that is a page and has a runner

**What lives here.** `files/` is the bundle of a site whose page, `node.js`, provides `ETH_NET_0_1_READONLY` from a fixed chain and keeps
a status of its own (blocks synced, peers, disk used), and whose declaration names a second page, `runner.html`, that draws it. The two
speak on the `node-runner` BroadcastChannel and on nothing else: the runner asks (`hello`, `pause`, `resume`) and the node answers with
its status, so what reaches the runner proves that the runner and the node's host share one session. `window.nodeState()` in the node and
`window.runnerState()` in the runner tell what each heard. `site.mjs` returns the files as a map, and as the files of a site that offers
the node with its runner; `NODE_STATUS` is the words the runner draws for the node's fixed status.

**What it depends on.** Nothing at runtime beyond the pages' own files.

**What it must never import.** Anything under `src/`.
