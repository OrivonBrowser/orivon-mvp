# `src/protocols/verifier-host/serve/`: the loopback TLS server

**What lives here.** [`server.ts`](server.ts), the loopback TLS server that answers every host a
protocol serves (a `.eth` name, `<name>.<scheme>.orivon`, and each scheme's endpoint
`<scheme>.orivon`); its per-run self-signed certificate ([`certificate.ts`](certificate.ts)); the
per-host mount cache ([`sites.ts`](sites.ts)), with the steps its mounts record and the page loads that claim them, and the load each page's own files are counted on ([`page-load-steps.ts`](page-load-steps.ts); [`page-files.ts`](page-files.ts) says which requests are such files), and [`routed-sites.ts`](routed-sites.ts), which keeps one such cache for each route; [`buffer-budget.ts`](buffer-budget.ts), the bytes it holds whole before sending them; [`send-body.ts`](send-body.ts), which sends a verified file (read whole against a per-partition byte budget, or streamed, or checked leaf by leaf); [`retry.ts`](retry.ts), which reads a file again before the page is told it is missing; [`route-of.ts`](route-of.ts), which says which route a request travels (the tunnel the shell marked it with, or direct) and how patient it is; [`cross-check.ts`](cross-check.ts), which compares the files a site was sent with a second source's; [`error-pages.ts`](error-pages.ts); and [`gateway-offer.ts`](gateway-offer.ts), which decides when an error page offers a source set to Ask (any row, or the gateways after a node that served and could not read) and what following that link does (`../gateway-consent.ts` holds the yes, for one load and for the one row the link's `source` names). The error pages also show what a name's records say: the website its owner lists (a `url` record, as a plain link on the not-found page, never followed by the host), and a plain sentence for Arweave and torrent records, which this build cannot load.

**What it depends on.** [`../../registry.ts`](../../registry.ts) and
[`../../address.ts`](../../address.ts), [`../protocol.ts`](../protocol.ts),
[`../egress.ts`](../egress.ts) and [`../../../loader/`](../../../loader/)'s range parser,
content-type map, redirect rule and leaf function (`leaf-hash.ts`, with `fetch/content-root.ts`'s header names), and
[`../../../broker/policy/`](../../../broker/policy/)'s canonical path, leaf pattern and largest file size (`MAX_ASSET_BYTES`), reused rather than copied.

**What it must never import.** [`../../../main/`](../../../main/) beyond type-only imports, as the
parent README says.

**Owner stream.** `ens-ipfs`.

## Design notes

Why a loopback server and not `protocol.handle`, why every cache is kept per partition, how long a
name stays mounted, and why an install pins its root:
[`ADR-0030`](../../../../docs/decisions/ADR-0030-a-eth-name-is-an-origin-served-by-a-verifier.md)
section Alternatives considered and its amendments. Each limit is explained where it is defined.

**Only `GET` and `HEAD` are served, and a request that asks to switch protocols is refused.** Node's
HTTP server serves an `Upgrade` request as a plain `GET` when nothing listens for the upgrade, so
[`server.ts`](server.ts) answers it `400` before any file is opened: a page cannot open a WebSocket to
its name, and nothing of the request can reach a source that fetches from a web server.

**A name whose mount names no content root is a hosted site.** The server sends it no validator and
`cache-control: no-store`, and answers a request pinned to a root with `409`, since a pinned request to
a site with no root means the name moved. A file the server opened for its size and then did not read is
let go of at once ([`server.ts`](server.ts)'s `release`), so a source holding a connection per open does
not hold a second one for a ranged read. A request for a service worker's script (`Service-Worker: script`) to a mount whose
checks are `unchecked` or `unprotected` is answered `403`: a worker outlives the load that registered it and answers later
loads, so only bytes a check covered may become one.

**The certificate is DER-encoded here** ([`certificate.ts`](certificate.ts)), about sixty lines
over `node:crypto`; Chromium accepts it by fingerprint alone. `@peculiar/x509` would need a
process-global `reflect-metadata` polyfill, in the process that holds every untrusted parser.

**A request may name the leaf it expects, and then the file is checked before a byte is sent**
([`leaf-check.ts`](leaf-check.ts), [`ADR-0075`](../../../../docs/decisions/ADR-0075-a-published-app-is-let-in-when-allowed-and-each-file-is-checked-as-it-is-served.md)).
The server buffers that one file (taking room, as its bytes arrive, in the same budget the small-file path uses), hashes it with the loader's leaf function
under the request's canonical path and sends it only if the leaf matches, cutting a range from the buffered file. The expected leaf is on the request
and nothing is kept in the host, so a restart or a sleep loses nothing. A mismatch is a `502` with `x-orivon-failure: ddoc-mismatch`.

**Only the oldest read of a site can be refused for lack of room in the buffer budget** ([`buffer-budget.ts`](buffer-budget.ts)). A file
is held whole as its bytes arrive, so several large files read together can each hold part of the site's budget and wait for room that only a
finished file frees. Each site keeps its reads in a line, oldest first. The oldest takes its chunks past the site's limit, up to the limit plus
the largest file an app may carry (a larger file cannot be a declared one, and is answered as a mismatch without being read), though never past
the backstop every site shares; it finishes and gives its share back, and the next becomes the oldest. A read leaves the line once its file is
gathered, since that ceiling already bounds what a page that never reads can hold. A later read has no limit of its own: it waits for room or
for its turn, so a slow source of the oldest read never costs it its file. The oldest read is refused (`503`, logged) only when nothing in the
budget has moved for `LEAF_CHECK_WAIT_MS`, and a read whose client left stops waiting at once.

**A failure page for a failure that may pass offers Try again, and a person's own request for the page really tries again.** The
unavailable and not-synced pages ([`error-pages.ts`](error-pages.ts)) carry a link to their own address, styled as a button, because the pages run
no script. `sites.ts` mounts through `ProtocolRegistry.walk` in the person's load order, keys its mounts by partition, host, the person's choice for the site and the order's generation (`setOrder` starts a new one), and remembers a failed mount for `FAILURE_TTL_MS` so that a failed page's own requests do not each start the mount; a navigation
(`sec-fetch-mode: navigate` with `sec-fetch-dest` document, iframe or frame: the click, a reload, a typed address, a frame's own load) skips that memory and starts
the mount again, joining one still running, so a page of frames starts one. A subresource keeps the memory.

**The person's choice of where a site loads from reaches the server as two headers, `x-orivon-load-from` (a row of the load order) and `x-orivon-cross-check` (`1`).** The shell stamps them from the origin of the request's own URL, on a request of that site's own page or one no page started, so the loader's own fetch of a site reads the source the tab does, and strips both from every other request (a site with no choice, a frame of another site's page), so a page cannot choose for itself. The server honours them only in the site's own partition (`partitionOf` gives `https://<host>` for a top-level page and for a request no page started), so a frame of another site's page follows the person's order and that page cannot learn, from how the frame loads, which source the person chose for it. [`load-choice-of.ts`](load-choice-of.ts) reads them, taking a value that is not exactly a row of the table (or a cross-check that is not exactly `1`) for no choice. A mount is keyed by its choice (`choiceKey`), so the same site mounted under another choice is another mount; the walk tries the chosen row first, as On even when the person's order has it Off or Ask, and falls back to the order when the name has no record for that row. The shell's own requests to the host (`mount`, `provenance`) carry the same choice as `loadFrom` and `crossCheck`, which `service.ts` applies only when the request's partition is the host's own origin.

**Every answer that serves a file says how its files were served** (`x-orivon-loaded-under`: `checked`, `unchecked-https` or `unchecked-http`, by [`../../resolution/loaded-under.ts`](../../resolution/loaded-under.ts)). It is on the answer to a page load, a frame, a script or any other file, a `206`, a `304` and a `416` included, from the mount that answered and never from a request header or a source's answer; an error and a redirect carry none. The shell keeps the word of the main frame's answer for the document the tab shows, because the mount the site holds by the time a page asks may be another one, and reads the word of the later answers for the same origin, so that a document which ran a file an unprotected mount sent is no longer counted as checked. A page can read the word on its own files, which tells it nothing it could not learn from its own load.

**With the cross-check on for a site, the files its page is sent are compared with a second source's, by SHA-256, after the page has them** ([`cross-check.ts`](cross-check.ts), `LoadChoice.crossCheck`). It is off unless the person turned it on for the site, and it is the core comparing two sources without knowing either: the second source is the next candidate of the walk, after the row that served the page, on a different row that the person's order has On, so a row left on Ask is never read from, whatever the site's records. `sites.ts` makes one `CrossCheck` for each mount, and the second source is mounted by itself (`ProtocolRegistry.mountCandidate`) at the first file compared, in the page's partition; a source the walk would hold back or offer for the site (`holdUnchecked`, `holdsSiteData`) is not read for a comparison either. [`send-body.ts`](send-body.ts) hands the SHA-256 of a file it read whole and sent to `CrossCheck.compare` once the response is over and its share of the buffer budget is given back, and [`server.ts`](server.ts) hands it nothing for a range, a HEAD, a listing, a file streamed because it is past `MAX_BUFFERED_BYTES` or an install's read. A browser that already holds a file revalidates it and would be answered `304`, and a file that is not sent is not compared, so a site being compared is sent each file whole once, even to a conditional request (`CrossCheck.wants`), and answers `304` after; a file that cannot be compared is `passOver`ed, so it is not opened again for it. A comparison opens the same path on the second source, whole, reads at most `MAX_BUFFERED_BYTES` of it and hashes as it reads, so nothing is held. At most two run at once, a mount compares at most `MAX_CROSS_CHECKS` paths and each path once, and a second source that fails to mount is asked again only after `SECOND_SOURCE_RETRY_MS`. What a comparison finds, or why it could not be made, is recorded in the report that `provenanceOf` adds to the mount's provenance; a failure there never reaches the page. A background re-prove of the same bytes keeps the check the mount already has, so a difference found is not forgotten at the next re-prove.

**A mount may also be held to one record.** The shell's `mount` request can carry `only`, a record type taken by the record's own type (`contenthash` is the owner's record, `ipfs` is `content.ipfs`), and the walk keeps the first record of that type and no other; a name without one is not found. It is part of the mount's key (`choiceKey`), so a mount held to a record is never the mount a tab is served from, and it is not a header: only the shell's own requests carry it, for the update check of an installed app. The reads of the release that check found name its root (`x-orivon-content-root`), and the name's walk without the hold may lead to another one, so a request that names a root is answered first from the mount held to a record in its own partition that serves that root (`Sites.held`); a request that names no such root is mounted as before and refused when its root differs.

**A file of a page that nothing answered for is read again, twice, before the page gets an error page** ([`retry.ts`](retry.ts), [`ADR-0088`](../../../../docs/decisions/ADR-0088-every-wait-on-the-load-path-comes-from-the-route-it-travels.md)). A stylesheet that is answered `502` is a page without its colours that the browser still counts as loaded, so the read is made again from the blocks already held, after a short pause, whenever it failed because no source answered (`unavailable`). A missing path, bytes that failed their check and a format this build cannot read are not read again: they would fail the same way. The page's own document is not read again (its error page offers Try again, and a person's own request starts anew), nor is an install's read (a request that names the root it expects), which has its own Try again. Nor is a read again once the reads so far have taken the route's patience (30 s on a direct connection, stretched), since the layers below were patient already. A buffered file's reservation waits for room per chunk, not from the start of the request, since on a slow route chunks arrive minutes apart.
