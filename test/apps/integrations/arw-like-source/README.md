# `test/apps/integrations/arw-like-source/`: data sources for Arweave records that are pages

**What lives here.** `files/` is the bundle of a site that offers two data-gathering integrations, each a page (`source.js`) that provides
the gather group of `DATA_GATHERING_0_1` from the HTTP routes of a store, fetched with the page's own `fetch`: `index.html` is the source
that answers truthfully, `liar.html` the one that says every site it loads is another's. `site.mjs` returns the files as a map, with the
store's address written into their configuration, and lists the liar first so that the load order tries it first.

**What it depends on.** Nothing at runtime beyond the page's own files; `test/support/arw-store-fixture.ts` is the store it is pointed at.

**What it must never import.** Anything under `src/`.
