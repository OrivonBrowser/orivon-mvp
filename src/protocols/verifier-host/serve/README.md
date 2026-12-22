# `src/protocols/verifier-host/serve/`: the loopback TLS server

**What lives here.** [`server.ts`](server.ts), the loopback TLS server that answers every host a
protocol serves (a `.eth` name, `<name>.<scheme>.orivon`, and each scheme's endpoint
`<scheme>.orivon`); its per-run self-signed certificate ([`certificate.ts`](certificate.ts)); the
per-host mount cache ([`sites.ts`](sites.ts)), how long one mount may take ([`mount-deadline.ts`](mount-deadline.ts)) and when a page whose content did not arrive tries again ([`reload-schedule.ts`](reload-schedule.ts)); [`buffer-budget.ts`](buffer-budget.ts), the bytes it holds whole before sending them; [`retry.ts`](retry.ts), which reads a file again before the page is told it is missing; [`shell-relay.ts`](shell-relay.ts), which hands a request for a host the shell serves from a copy it keeps to the shell and writes its answer back; [`route-of.ts`](route-of.ts), which says which route a request travels (the tunnel the shell marked it with, or direct) and how patient it is; [`error-pages.ts`](error-pages.ts); and [`gateway-offer.ts`](gateway-offer.ts), which decides when an error page offers "Load through public gateways" and what following that link does (`../gateway-consent.ts` holds the yes, for one load).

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
section Alternatives considered and its two amendments. Each limit is explained where it is defined.

**The certificate is DER-encoded here** ([`certificate.ts`](certificate.ts)), about sixty lines
over `node:crypto`; Chromium accepts it by fingerprint alone. `@peculiar/x509` would need a
process-global `reflect-metadata` polyfill, in the process that holds every untrusted parser.

**A host the shell serves from a copy it keeps is the shell's to answer for its own site, whatever the method** ([`shell-relay.ts`](shell-relay.ts), [`../../../main/verifier/README.md`](../../../main/verifier/README.md)
has the shell's half). `handle` asks the relay right after it has found the host to be one a protocol serves, before the method, the leaf, the mount or anything else of the server's own is looked at: the host is in the set main last sent
(`ToHost` `shell-serves`; `HostConfig.shell.origins` at the start), the request is the site's own (`isOwnSiteRequest`, [`../../../loader/fetch/own-site-request.ts`](../../../loader/fetch/own-site-request.ts): the top-level page the shell stamped on it is the host's own, even for a sandboxed frame the browser marks cross-site; or no page started it and the browser marked it `Sec-Fetch-Site` `none` or `same-origin`; or it is a top-level navigation, `Sec-Fetch-Mode: navigate` with `Sec-Fetch-Dest: document`, from any site, so a link from another site opens the kept copy. A page cannot forge the stamp or the Fetch Metadata, and another site's page asking for the host, whatever the browser marks its request, is answered as it always was, so no page can time the host to learn the app is kept), and the request does not carry `x-orivon-own-read` with the run's secret (`HostConfig.shell.ownReadToken`, compared in constant time).
With no secret configured nothing is relayed, because a request could not be told from the shell's own read and a live-served handler would be sent back its own. A relayed request is posted as `relay-request` (id, method,
address, headers as pairs, without `host`, the connection's own headers, a body's `content-length` and the mark), and nothing of a request body is carried. The shell's `relay-head`, `relay-body` and `relay-end` are written to the
socket as given, status and headers and bytes; the headers that belong to a connection (`connection`, `keep-alive`, `transfer-encoding`, `upgrade`, `te`, `trailer`, `proxy-connection`) are the one thing left out, and `treat-as-public-address; frame-ancestors 'self'` is added as a
`content-security-policy` of its own, as it is to every answer this server writes, and `x-orivon-shell-answered: 1` (`loader/fetch/content-root.ts`; one the shell's headers carried is dropped), the mark by which the shell tells a document it answered from one the network gave, so a page served from loopback never gains a local page's reach (A252) and only its own origin frames it, whatever policy the shell's answer carries. The address is the request's own host: a target that reads as another one (`/\other.eth/x`) is a `400`. After each piece the socket took, the relay posts
`relay-wrote` with its length: that is what lets the shell send more, so what waits in the host is never more than the window (`RELAY_WINDOW_BYTES`), however large the file or slow the client. `res`
closing before the answer ended posts `relay-abort`. A head that is not a status of 200 to 599 with header pairs, a body that is not bytes, an end before a head, or no word from the shell for `RELAY_IDLE_MS` (progress on the socket counts as a word) cuts the
client's connection and posts `relay-abort`; a `relay-error` cuts it with nothing posted, since the shell already stopped. More than `MAX_RELAYS` requests at once are answered `503`.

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
no script. `sites.ts` remembers a failed mount for `FAILURE_TTL_MS` so that a failed page's own requests do not each start the mount; a navigation
(`sec-fetch-mode: navigate` with `sec-fetch-dest` document, iframe or frame: the click, a reload, a typed address, a frame's own load) skips that memory and starts
the mount again, joining one still running, so a page of frames starts one. A subresource keeps the memory.

**A failure that passes by itself loads its page again by itself.** A `ResolutionError` that carries `retryInMs` (a light client still syncing, or failed and waiting for its next attempt, or one that could not start for want of a checkpoint)
gives its page a `<meta http-equiv="refresh">` for just after that time, never sooner than 3 s. No script is needed, the policy above allows it, and reloading the same address adds no history entry. The times are the light client's
and the checkpoint fetch's own schedules, which back off (to 5 minutes and more), so a tab left in the background asks the loopback server no oftener than they try, and the reload starts no request to any server that the schedule
would not: a load tries a failed client at once only when its last attempt ended more than 5 s ago, and the page comes back just after the scheduled one began. A load that finds the client syncing waits for it in the request.

**The light client's first sync is waited for before a mount's deadline starts** (`ProtocolRegistry.ready`, [`sites.ts`](sites.ts)), so a slow sync leaves the whole deadline to the proof and the content.

**A file of a page that nothing answered for is read again, twice, before the page gets an error page** ([`retry.ts`](retry.ts), [`ADR-0088`](../../../../docs/decisions/ADR-0088-every-wait-on-the-load-path-comes-from-the-route-it-travels.md)). A stylesheet that is answered `502` is a page without its colours that the browser still counts as loaded, so the read is made again from the blocks already held, after a short pause, whenever it failed because no source answered (`unavailable`). A missing path, bytes that failed their check and a format this build cannot read are not read again: they would fail the same way. The page's own document is not read again (its error page offers Try again, and a person's own request starts anew), nor is an install's read (a request that names the root it expects), which has its own Try again. Nor is a read again once the reads so far have taken the route's patience (30 s on a direct connection, stretched), since the layers below were patient already. A buffered file's reservation waits for room per chunk, not from the start of the request, since on a slow route chunks arrive minutes apart.

**A mount's deadline is for silence, not for total time** ([`mount-deadline.ts`](mount-deadline.ts)). Proving the name and the first of the content share the 45 s of a direct connection; after that each arrival of content bytes gives 45 s more, up to 135 s in all (a slower route stretches both). A wait for a starting node does not count against the 45 s. A source that gives nothing ends the mount when it always did. The gatherers say nothing of this: the pool of sources and the node link report to the mount through the async context ([`../mount-progress.ts`](../mount-progress.ts)).

**A page for content that did not arrive loads again three times, after 5, 20 and 60 s, and then stops** ([`reload-schedule.ts`](reload-schedule.ts)), so a forgotten tab asks no more. Only a tab's own document reloads; a failure that will not pass (a node switched off or not running, content proved wrong or absent) never does, and a page that offers public gateways does only when its time ran out.
