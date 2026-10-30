# `test/apps/integrations/dashboard-fixture/`: a site that offers a dashboard

**What lives here.** `site.mjs` builds the files of an IPFS site that declares one `dashboard` integration. Its page (`home.html`
and `home.js`) asks the browser for `INTEGRATION_LIST_0_1` and writes what it was given and what it learned into the page, so a spec
reads it from the tab. The page also links to a plain page of another site (`awaySiteFiles`), to prove a link leaves the sealed session. The specs in [`test/integrations/`](../../../integrations/) publish the site at a `.eth` name, add the
dashboard, choose it and open a new tab.

**What it depends on.** Nothing at runtime beyond the page's own files.

**What it must never import.** Anything under `src/`.
