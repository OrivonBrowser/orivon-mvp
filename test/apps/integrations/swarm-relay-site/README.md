# `test/apps/integrations/swarm-relay-site/`: an integration that reads Swarm for the sites that call it

**What lives here.** `files/` is the bundle of a site, served as `swarm-relay.eth`, that defines `RELAY_0_1@swarm-relay.eth`
(`standards/relay-0-1.json`) and the page that answers it (`relay.html`, `relay.js`), an integration that uses `SWARM_0_1`: `relay` reads a file
of Swarm content inside the call it answers, so the read serves the site that called the relay, and `window.relayOwn` reads it on the integration's
own behalf. Either answers the file as text, or `refused:` and the code of the refusal. A spec reads the second through the host seam's `call`.
What tells the spaces apart is what the Swarm node is asked: a read the space already holds is not asked again.

`site.mjs` returns the files, the declarations (the hash they state is worked out from the bytes) and the site as a bundle.

**What it depends on.** Nothing at runtime beyond the page's own files.

**What it must never import.** Anything under `src/`.
