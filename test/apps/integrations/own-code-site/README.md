# `test/apps/integrations/own-code-site/`: a site that defines a standard of its own

**What lives here.** `files/` is the bundle of a site, served at a `.eth` name a spec picks, that defines `QUOTE_0_1@<its host>` (a
standard whose one group, `read`, has one function, `price`) and brings the node that answers it (`node.html`, `node.js`). Its page
script, `app.js`, asks for the code when a spec posts it a message and leaves what came of the ask on `window.__state`. `site.mjs`
returns the site as a bundle for a host: the module and the node are written for that host, since a code may be defined only by the
site it names, and the hash the declaration states is worked out from the module's bytes. The node may be marked to run on the fly, may call `provide` only after a pause, and the standard's deadline for `price` may be set, to ask a node whose host is still starting.

**What it depends on.** Nothing at runtime beyond the page's own files.

**What it must never import.** Anything under `src/`.
