# `test/apps/integrations/score-site/`: a site that offers integrations

**What lives here.** `site.mjs` builds the files an IPFS site holds when it offers integrations: a Web3 Score provider, a
catalogue, a search engine and a standard it defines, each declared in the manifest of the site. The same file builds the
files of the second site two of its integrations point at (a `provider.json` and one bucket file for each output, and the catalogue's feed). The install
specs in [`test/integrations/`](../../../integrations/) publish the site at a `.eth` name, add what it offers, change what it
declares and read what the browser kept.

**What it depends on.** Nothing at runtime beyond the page's own files.

**What it must never import.** Anything under `src/`: the standard's module is handed in by the spec.
