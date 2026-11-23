# `test/apps/integrations/refusing-relay-tunnel/`: a tunnel that fails the way a developer's tunnel does

**What lives here.** `files/` is the bundle of a site that offers one `tunnel` integration. Its page (`relay.js`) opens each stream
through `orivonIntegration.net`, except that the first label of the host it is asked for chooses a failure: an address no integration
may reach (`lan`, `self`), a refusal with a code and words (`refuse`, `hostile`), an error with no code (`throw`). Any other label
connects to loopback on the port asked for. `probe.js` lists what was asked. `site.mjs` returns the files as a map.

**What it depends on.** Nothing at runtime beyond the page's own files.

**What it must never import.** Anything under `src/`.
