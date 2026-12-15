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
