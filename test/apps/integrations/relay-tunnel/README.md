# `test/apps/integrations/relay-tunnel/`: a tunnel that is a page and relays each stream through its own sockets

**What lives here.** `files/` is the bundle of a site that offers one `tunnel` integration. Its page (`relay.js`) calls
`orivonIntegration.provideTunnel` with an opener that dials the target with `orivonIntegration.net.connect` and returns that socket's
streams, and records each target it was asked for, with the isolation token the browser gave it. `probe.js` tells what the page was
handed and what it was asked to open. `site.mjs` returns the files as a map.

**What it depends on.** Nothing at runtime beyond the page's own files; a spec serves the target it relays to.

**What it must never import.** Anything under `src/`.
