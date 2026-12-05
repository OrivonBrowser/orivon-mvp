# `test/apps/integrations/store-node/`: an integration that stores data on Ethereum for the sites that ask it

**What lives here.** `files/` is the bundle of a site, served as `store.eth`, that defines `STORE_0_1@store.eth`
(`standards/store-0-1.json`) and the page that answers it (`node.html`, `node.js`): a network node that declares no socket kind and uses `ETH_0_1_PLAN`, the one group it calls.
`store` hands the plan it was given to `sendPlan` inside the call it answers, so the ask serves the site that called the node; `status` and
`cancel` read and stop it by the id. `window.storeOwn` asks `sendPlan` on the node's own behalf, which the browser denies: a plan is paid only for a site. Each answers the progress as JSON in `text`,
or `refused:` and the code of the refusal. A spec reads `storeOwn` through the host seam's `call`.

`site.mjs` returns the files, the declarations (the hash they state is worked out from the bytes; `net` names the servers of a node that has
connections of its own, which it then declares as a socket kind) and the site as a bundle.

**What it depends on.** Nothing at runtime beyond the page's own files.

**What it must never import.** Anything under `src/`.
