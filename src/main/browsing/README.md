# `src/main/browsing/`: what the address bar and tab strip are made of

**What lives here.** `omnibox.ts` (URL or search), `typed-address.ts` (what typed text opens: `omnibox.ts` read with the developer names, the names outside DNS and the ENS gateway rule), `load-target.ts` (what a link or redirect loads at), `local-file-input.ts` (what names a file on this computer: a typed path or `file:` address, and the check a store keeps one under; `omnibox.ts` itself still refuses `file:`), `bookmarks.ts` (the bookmark store: the tree in memory and `bookmarks.json` on disk),
`bookmark-tree.ts` (the tree and every operation on it, pure), `bookmark-import.ts` (whole trees in and out in one
operation), `bookmark-file.ts` (reading and writing the file, pure),
`bookmarks-domain.ts` (what the Bookmarks page may ask, each field checked), `bookmarks-undo.ts` (what a delete in it can take back),
`bookmarks-html-export.ts` (the Netscape bookmark file, pure) and `bookmarks-export-runner.ts` (the save dialog and the write),
`favicon.ts` (which icon a tab shows, and the capture), `favicon-fetch.ts` (the fetch and its T12 gate), its pure byte-sniffing half `favicon-format.ts` (a tab's icon as a `data:` URL) and `favicon-timeout.ts` (how long a fetch may take),
`search-engines.ts` (the built-in Web2 engines, their keywords and suggestion addresses, the Web3 engines, the template rule, and the accessors that read the engines open in the registry once it hands them in with `useEngineSource`: the Web2 and Web3 lists, the check of a chosen engine, an engine's suggestion address), `search-resolve.ts` and
`search-current.ts` (which engine a typed search goes to: the Web3 engine or the Web2 one by `search.mode`, with keywords working in both; pure), `search-engine-store.ts` (the engines open in the registry, then the ones a person keeps in
`search-engines.json`; its rules are in `search-engine-rules.ts` and the starting site engines in `site-engines.ts`),
`favicon-cache.ts` (the icons already fetched), `bookmark-types.ts` (the node, bar item and import shapes, types only), `site-trust.ts` (the Web3 Score page and the
toolbar shield's data, and `servedUnprotected`, whether a plain-HTTP server alone stands behind a page's files), `site-loading.ts` (what the site-info popover offers about where a site loads from: the person's choice for it and the rows that could load it; pure), `shown-name.ts` (the name a page is shown at, in the form a provider lists names in), `scheme-content.ts` (the content an address of a scheme an integration serves names outright, for a page's score and marks and for a page's install: the claim's `identity`, the form its record type fixes, and the integration's own spelling of the name, asked only for a spelling that is no content id's own), `site-home.ts` (what decides whether a judged level counts at a page: where it is shown for an evaluation that lists names, and for one that lists none where the content's manifest says it lives, `ADR-0056`), `score-provider-client.ts` (asks one Web3 Score provider, `ADR-0054`, for a website's bucket or for the `connection` bucket of an installed integration's pinned content), `score-filter-lists.ts` (fetches the `filters.json` of each provider that is on and whose block list is on, keeps it in memory, asks again once a day and joins the lists into the one matcher the gate cancels by), `score-filter-enforcer.ts` (which page requests a list may cancel, and the count of what it cancelled for each tab), `score-filter-switch.ts` (the setting that holds the ids of the providers whose block list is off), `provider-marks-lists.ts` (fetches the `marks.json` of each provider that is on, keeps it in memory, asks again once a day, and hands `site-trust.ts` the set to resolve a verdict's look from; `install-score-marks.ts` starts it after the first window), `mixed-score-client.ts` (asks each provider that is on through a client of its own and mixes the answers, `ADR-TBD-several-web3-score-providers-are-mixed`), `operation-score.ts` (the lowest score the providers give the contract an operation calls, for its confirmation), `contract-copy-read.ts` (the `evmcode:` identifier of that contract's code, read through the light client from proven answers alone), `page-score-lookup.ts` (what
`orivon.trust.websiteScore` answers, `ADR-0058`) and `install-page-reads.ts` (builds that lookup at startup and publishes it with the mark lookups the same page reads, and installs the reader behind `orivon.fetch` (`../page-fetch/`); `index.ts` calls it once). `site-trust.ts` is pure: its caller,
[`../permissions/site-info-controller.ts`](../permissions/site-info-controller.ts), hands it the
pin, pin coverage, a `.eth` name's evidence and the developer overrides, so it never reaches for
the loader, the verifier or `../dev/` itself.

**Tied to Electron.** `favicon-fetch.ts` and `score-provider-client.ts` import `electron`, only
dynamically and only for `net.fetch`: outside a real Electron process the package's entry point is
a path string.

**What it depends on.** [`../../broker/policy/`](../../broker/policy/) (`address.ts`,
`origin.ts`; `pin.ts`, `connect.ts` types; `principal.ts`, to tell the id of a site's search engine), [`../../broker/adapters/atomic-write.ts`](../../broker/adapters/atomic-write.ts)
(`writeFileAtomicAsync`, `bookmarks.ts`'s own write), [`../../trust/`](../../trust/),
[`../../loader/electron/resolve.ts`](../../loader/electron/resolve.ts),
[`../integrations/builtins/scores.ts`](../integrations/builtins/scores.ts) (`scoreSourcesOf`, which marks a source `listed` when its row's origin is one the build's list pairs with a package, by which `mixed-score-client.ts` tells such a provider apart and shows it by the name it publishes),
[`../../protocols/builtin.ts`](../../protocols/builtin.ts),
[`../../wallet/eth/code-shape.ts`](../../wallet/eth/code-shape.ts) (the hash of a code's shape, for `contract-copy-read.ts`), [`../standards/routed-proven-read.ts`](../standards/routed-proven-read.ts) (the type of a proven read, which `contract-copy-read.ts` is handed, and which network a chain number is),
[`../../standards/content-id.ts`](../../standards/content-id.ts) (`canonicalContentId`, `site-trust.ts` and `page-score-lookup.ts`), [`../../protocols/verifier-host/protocol.ts`](../../protocols/verifier-host/protocol.ts) (`PROTOCOL_WRITTEN_NAME`, the shape of a name a row is asked about, `scheme-content.ts`) and [`../../standards/record-type.ts`](../../standards/record-type.ts) (`matchIdentifier`, `shown-name.ts`),
`../../broker/transport/token-bucket.ts` and `../../broker/errors.ts`
(`page-score-lookup.ts`'s rate limit and its `limit` refusal),
`../verifier/name-evidence.ts` (types),
`../route/verifier-name-guard.ts` (`favicon-fetch.ts` and `score-provider-client.ts` ask whether the session's proxy would carry a name the verifier serves before they fetch it), `node:crypto`,
`node:fs/promises`, `node:path`, `node:stream`.

**What it must never import.** `../shell/tabs.ts`: `favicon.ts` has no
dependency on tab-collection state, which keeps it importable under plain vitest.

**Owner stream.** `shell`. Maintenance only.

[`DESIGN.md`](DESIGN.md) holds why the code here has its shape.
