# `test/apps/integrations/series-site/`: a site that sends a series of Ethereum transactions

**What lives here.** `files/` is a page with a box for a series (JSON, bytes as hexadecimal text), a button that calls `sendSeries` and
buttons that call `seriesStatus` and `seriesCancel` with the id the page kept. Each press asks the browser for the `series` group of
`ETH_0_1` afresh, so a grant the person gave, kept or took back is the one the next press meets, and each call adds a line to `#answers`: the
answer as JSON, or the code of the error it was refused with. The id of the last series is kept in the page's own storage, so a page opened
again after its tab closed reads the series it began. `site.mjs` returns the routes of a loopback server that serves it.

**What a spec does with it.** `test/integrations/e2e-eth-series.test.ts` serves `seriesRoutes()`, registers the origin as a Web3site that holds
nothing, so its first call draws the question that names the Account which answers (the spec picks the fixture Account, whose device it plays in the
background, and Allow on this site or Only this time), and drives the page against a small Ethereum chain on loopback
(`test/support/series-chain-fixture.ts`) that a spec holds, releases and changes by the transactions it mines. A site that only reads a series
(`seriesStatus`, `seriesCancel`) may instead be granted the `series` group directly.

**What it depends on.** Nothing at runtime beyond its own files.

**What it must never import.** Anything under `src/`.
