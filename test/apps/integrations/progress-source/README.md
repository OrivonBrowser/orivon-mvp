# `test/apps/integrations/progress-source/`: a data source for Arweave records that says what it is doing

**What lives here.** `files/` is the bundle of a site that offers one data-gathering integration, a page (`source.js`) that provides the
gather group of `DATA_GATHERING_0_1`. Its mount sends a line a person must never see as written (a direction override, markup and two
thousand characters), then counts "1 of 5 chunks" to "3 of 5 chunks", and waits for the answer of a gate address before it answers, so a
spec can keep the load open for as long as it needs to look at the loading screen. Reads come from the HTTP routes of a store.
`site.mjs` returns the files as a map, with the store's and the gate's addresses written into their configuration.

**What it depends on.** Nothing at runtime beyond the page's own files; `test/support/arw-store-fixture.ts` is the store it is pointed at.

**What it must never import.** Anything under `src/`.
