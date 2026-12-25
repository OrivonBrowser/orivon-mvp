# `src/protocols/verifier-host/serve/`: design notes

Why things here are as they are. The map of the directory is [`README.md`](README.md); a decision is read here only when it is being changed.

## Every page the verifier writes in place of content says so in `x-orivon-verifier-page`, and nothing else does

[`error-pages.ts`](error-pages.ts)'s `errorPageHeaders` is the one place the headers of such a page are made (every error page, and the page that says a scheme opens only from a site), and [`gateway-offer.ts`](gateway-offer.ts)'s `answerConsent` sets the same header, as `consent`, on both of its answers. The value is the page's kind, so a reader that is not a tab (`orivon.fetch`) tells a page from a site's content, and the interstitial's kind with it. A site cannot write it: an integration's answer passes `protocol-answer.ts`'s allow-list, which drops every header it does not name, and a file of an app the shell serves has headers the shell chose. The plain-text refusals of the connection itself (`400`, `405`, `409`, `421`, `500`, `503`, and the `403` for a worker script) and the redirects that move an address to its origin carry none: they are statuses, not pages, and a reader takes them as the status they are.

## A page's file its client closed is cancelled, never failed

The files a page asks for after its document are counted on the load of that document ([`page-files.ts`](page-files.ts) says which requests they are), and each ends served, failed or cancelled, once. A tab that reloads (the reload that follows a first visit's grant) closes the requests it still had open, and nothing about those files went wrong. Counted failed, they put "5 failed" on the loading cover of a site where nothing failed, at the moment the person decides whether to trust it.

[`server.ts`](server.ts) therefore counts a file as cancelled when the client closed the connection before the answer was sent whole and this server did not cut it first. [`client-left.ts`](client-left.ts) holds the two halves of that: `cutOff` marks every connection this side ends (a client that does not take a buffered body within the deadline, a streamed body that breaks), and `clientLeft` reads a closed connection that was not marked and whose answer did not finish. A response that ended after its connection was destroyed reads as finished to Node (`writableFinished` is true), so `watchResponse` notes the `finish` event itself.

The rule looks at who closed the request, not at whether the body was complete:

- A path the site does not hold, a block that does not match its address, a read that timed out and a response its client never read before the deadline stay failed.
- A failure found while the client was still there stays failed, whatever the client does after.
- A failure found after the client had gone is the client's: nothing was waiting for the answer, and what the read did to fail is not known to be the site's.

A cancelled file is counted apart (`PageFiles.cancelled`) rather than taken out of `asked`, because the counts of a load only grow: main drops a message in which one went down, as an older one arriving late. The words of the loading cover and the counts of a report leave cancelled files out of every number, so a reload reads as neither fetched nor failed.

## A page's entity tag names the row, the identity and the state the mount read

[`answer-headers.ts`](answer-headers.ts)'s `entityTagOf` makes the tag a row's page is kept under: `<row handle>/<identity>@<version>`, or `<row handle>/<identity>#<token>` for a row that names no version. A `304` is answered from the tag alone, before the row is asked, so everything that decides whether a kept page is still the page has to be in it.

A name's page whose bytes rest on an installed source's word (a reader's check, or none) and that no claim or integration tagged is `<row handle>/<root>`: its root is what the name says, and two sources of one record report the same, so without the handle the bytes one sent would be validated under the other.

- **The row handle**, the handle of the row whose mount served the page. An identity is only text a row chose, so two rows (a copy of a row, or one that took another's identity on purpose) can give one, and a tag made from the identity alone would validate the first row's bytes under the second row after the person changed the scheme's row.
- **The identity** is what the tag names the address by, so it stays the same while a name's content moves (a Swarm feed). It is no hash of content, so a score is never filed under it for content that moves.
- **The version** is the row's word for which state of the identity the mount read (a mount answer's `version`). It tells two updates of one identity apart in the tag, and it is also what a page's score is filed under for such content (`content-evidence.ts`), counted only while the word of the row that read it counts.
- **The token**, for a row that names no version: the host draws one for each mount, so a later mount is never answered `304` from the copy an earlier one served, whatever the row's identity. That costs the browser a fetch of the page after each mount (the host holds one for 2 minutes), never a page of the wrong version or files from two. A token two mounts shared would let one mount's cached page answer another mount's request. A version and a token take different separators (`@` and `#`), so a version that looks like a token is not taken for one.

## A cross-check's second source is mounted with no space of the page's

The comparison mounts once the page has its response, and main stamps a mount for a page's space only while it has that page's load in flight (`src/main/verifier/mount-check.ts`), so a row an integration declares (the Swarm node) was denied a mount in the page's partition. The comparison hashes bytes and keeps nothing for the site, so it is mounted with no space (`mountCandidate` without a `partition`): the row is asked under a key made for that mount alone, and nothing is stamped, kept or told to the sender.

## The certificate is DER-encoded here

[`certificate.ts`](certificate.ts) is about sixty lines over `node:crypto`; Chromium accepts the certificate by fingerprint alone. `@peculiar/x509` would need a process-global `reflect-metadata` polyfill, in the process that holds every untrusted parser.

## A claimed scheme's service worker installs on the declared tree's leaf, never on an integration's word

A worker outlives the load that registered it and answers later loads. The pages of a claimed scheme rest on the word of the integration that read them (`ServedFrom.checkedBy`: a reader that hashes every block says it did), so that word is never what lets a script become a worker. `workerRefusal` ([`leaf-check.ts`](leaf-check.ts)) therefore refuses a `Service-Worker: script` request under a claimed scheme unless it names the leaf the app's declared tree gives that script; the server then hashes the file against it before a byte is sent, as it does every file of such a page, and a file that differs is the `502` `ddoc-mismatch` the shell turns into its warning.

The leaf is the shell's: [`../../../loader/serve/live-serve.ts`](../../../loader/serve/live-serve.ts) stamps it, only for an app the person allowed, from the tree read at the first visit and kept with the consent. A website's own page, which has no such handler before the person allows it, names none, and a page cannot give the browser's own registration request a header. The tree is read through the same integration that serves the script, so the leaf says the script is the file the person allowed, not that the integration was honest: the check is no stronger than a page's and no weaker. The reader's word counts as a page's does (not rated Level 1 by a provider the person has on), asked of main afresh for a worker, which outlives the answer the host keeps for a page's files. A mount no check covered (`unchecked`, `unprotected`) refuses a worker whatever leaf is named.

## A claimed scheme's hold lifts on a reader's check only while its word counts

A site that holds a grant given while its files were checked is held back from a page an integration serves (`schemeHold`), because the integration's bytes travel over https and no hash of the host's own covers them. A row that hashes every block itself and reports the identity the address names makes the walk say `verified` and name the row (`ServedFrom.checkedBy`). That check lifts the hold only while the reader's word counts, since a reader's word is believed only up to the reader's own level: `mountClaimed` asks main about the row that checked the page (`wordLiftsHold`, only when a hold is on and a row checked), through `readerCountsNow`, the question [`server.ts`](server.ts) asks for the word a document loads under, and `schemeRecord` throws the hold unless the answer is a yes. A reader the person's Web3 Score providers rate Level 1, an ask that failed, a table built with no way to ask, and a mount stopped meanwhile (which cuts the ask short) are a word that does not count, so a page its own reader checked at that rating is held as one nothing checked is, and the hold names the row that checked the page and says its rating is what keeps it up.

A mount keeps the record it made while it is fresh (`SITE_TTL_MS`) and while it is served as it is proved again (`STALE_SERVE_MS`), and nothing in the record says how the reader is rated now. So each document asks main afresh for its word, as it does for every claimed page, and when the answer is no, `reheldOnWord` throws the hold again for a page the scheme's own mount made, whatever the mount kept: the next document is held, with the question, and not served from the record that lifted the hold. The files of a document already on screen take the answer main gave a few seconds ago and are served as before, saying `unchecked-https`. A rating that rises lifts the hold again at the next document. The main process's own rule, that nothing is held for an integration rated Level 4, is unchanged: that page is not held, and a reader whose word counts lifts the hold.

**A failure that passes by itself loads its page again by itself.** A `ResolutionError` that carries `retryInMs` (a name resolver that ran out of time, while what it was doing goes on behind the call) gives its page a `<meta http-equiv="refresh">` for just after that time, never sooner than 3 s. No script is needed, the policy above allows it, and reloading the same address adds no history entry.

**A mount's deadline is for silence, not for total time** ([`mount-deadline.ts`](mount-deadline.ts)). Proving the name and the first of the content share the 45 s of a direct connection; after that each arrival of content bytes gives 45 s more, up to 135 s in all (a slower route stretches both). A wait for a starting node does not count against the 45 s. A source that gives nothing ends the mount when it always did. The gatherers say nothing of this: the pool of sources and the node link report to the mount through the async context ([`../mount-progress.ts`](../mount-progress.ts)).

**A page for content that did not arrive loads again three times, after 5, 20 and 60 s, and then stops** ([`reload-schedule.ts`](reload-schedule.ts)), so a forgotten tab asks no more. Only a tab's own document reloads; a failure that will not pass (a node switched off or not running, content proved wrong or absent) never does, and a page that offers public gateways does only when its time ran out.

## The reads of a remembered name start beside its proof, and the proof decides alone

The host keeps, for each top-level-domain name, the records its last proved load gave and the row that served them (`ProvedName`); main keeps them between runs and holds what it is told to the shapes of a record. A mount that a page load the person started asks for (a tab's document or an app loader's first look, never a file, a frame or a fetch) starts the walk of them beside the proof ([`early-walk.ts`](early-walk.ts)) with `checkedOnly`, on that row alone, and only while the walk would try it first: a row the person has put before it is never skipped. The walk hears no consent, lists no step and tells no row. It is adopted only when the proof's records point at the same things, said by the same party (a record's block and the nodes it was read through move with every proof, and are taken from the proof), and the order, the tunnels and the claims are as they were; else it is stopped. The walk refuses a source nothing checked; whether a reader's own word counts is judged where the page is shown, as for any load, so the walk ahead does not ask. A mount held for the person's permissions, one a yes to another row is waiting on, one with a choice of its own, a re-prove, an update check and a load kept in no space read nothing ahead. Only a page load writes what is remembered, so that what a file takes tells a page nothing about where the person has been and a page can neither fill nor empty the list; a Delete or a Clear holds against a load under way. `SERVE_BEFORE_PROOF_MS` is 0; above it, a young remembered record is served at once and `sites.ts`' own re-prove runs behind it.

**A relayed request the shell has no answer for ends on a page when it opens one** ([`shell-relay.ts`](shell-relay.ts)). A connection cut before the head reads as a server that sent nothing, which tells a person
neither why nor what to do, so a navigation is answered with the error page of a site that could not be loaded, with Try again. A file of a page has nobody to read one, and an answer already begun cannot become
another: both are cut, and the page sees a failed load.

## Which loads may install a service worker

A worker outlives the load that registered it, and the source that served it. `workerRefusal` ([`leaf-check.ts`](leaf-check.ts)) refuses the script (`403`) for any load that is not `checked`: checks `unchecked` or `unprotected`, a reader whose word does not count, or a name pointed at by a node or resolver that did not prove its answer. A source that declares no identity it hashes (an Arweave or torrent source) only says which content it sent, so it installs none unless the request names a leaf of the app's declared tree and the file hashes to it, as under a claimed scheme.

## A download of followed content names its version

A request for followed content (a feed, whose root stays the same while the content moves) also names the version it reads (`x-orivon-content-version`). It is answered from a mount that stands at that version and refused with a `409` otherwise, so that every file of one download is from the one update that was judged.
