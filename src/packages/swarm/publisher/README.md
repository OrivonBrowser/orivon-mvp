# `src/packages/swarm/publisher/`: uploading a folder a site handed over to Swarm, and keeping a feed that points at it

**What lives here.** What the Swarm node's page does with the files a site hands it (`staged.ts`, `staged-upload.ts`, `check-staged.ts`) and what the browser still does for the older codes' `feedCreate`, `feedUpdate` and `batches`
(`publisher.ts`, `feed-flow.ts`), as plain TypeScript for a Chromium page. A site sends a folder as one archive in pieces, which the page holds in memory for the space that sent it; the person said yes at the browser's gate before `upload`
runs, so the page checks the files itself and sends them to the node under a batch with room, apart from the call that asked. A feed whose key only the browser holds gives a site a lasting address. An upload cannot be taken back and
spends storage, so the order of the checks is the design, and a step that says no ends the call with nothing sent. Everything the feed flow needs of what runs it is handed in (`ports.ts`): the node, what must say yes before a feed
is pointed at a reference not uploaded here (`confirmTarget`), the secrets' vault, and what makes the errors (`useErrorMakers`, since a page makes its errors with the host it runs on).

| File | What it is |
|---|---|
| `publisher.ts` | `createSwarmPublisher`: the three feed calls the browser answers |
| `staged.ts` | The archive a site hands over in pieces: the uploads held in memory for each space, and the archive read within the bounds an upload takes |
| `staged-upload.ts` | `upload` and `uploadStatus` of what a site handed over: the ordered steps and the upload run apart from the call |
| `check-staged.ts` | The package's own check of the files, before anything is sent |
| `feed-flow.ts` | `feedCreate`, `feedUpdate` and `batches` |
| `ports.ts` | What the publisher needs of what runs it, as plain functions, and the values it answers |
| `node-api.ts` | The requests made of the Swarm node: batches, `/bzz`, `/feeds`, `/soc`, `/chunks` |
| `uploads.ts` | The uploads running or just ended, held apart from the call that began them |
| `feed-keys.ts` | The key of each feed, sealed through the vault, and how many feeds a caller may have |
| `feed-limits.ts` | What a caller may stamp on a batch in a day: a record per caller kept beside the keys. No record is kept of the references an upload made, so every reference a feed is pointed at is asked about |
| `feed-target.ts` | Whether a feed may be pointed at a reference: what `confirmTarget` says yes to, for every reference |
| `batch-pick.ts` | Which batch a request is stamped with, and the batches as a site sees them |
| `page-vault.ts` | The secrets the publisher keeps (a feed's key, a site's write counts, the token of the node the person named): sealed by the package's `secrets`, kept as ciphertext in the node page's own storage under `vault/`, and held for the run only where nothing seals |
| `stats.ts`, `words.ts` | What the report and the log say; the words, the one error shape a call is refused with and the makers of those errors |
| `target.ts` | Which node one call goes to: the browser's own, or the one the person named; read once when the call begins |
| `own-node/` | What of the node the person named is plain: its words, token, bounded answers and read-back (its README says how the node is kept and dialled) |

**Tied to Electron?** No: plain TypeScript for a Chromium page, with no `electron` and no `node:*`. It takes the node's requests, the folder's reader, what says yes, the
vault and the log, so a test hands it fakes.

**What it may import.** Core's generic machinery (`../../../protocols/`, `../../../contracts/`, `../../../main/publish-scan/`, which `check-staged.ts` reads the rules of) and the package's own `integration/page-store.ts` and `node/secret.ts`.
**What it must never import.** `electron`, `node:*`, another package, and `../main/` (the browser's tied half of this package): nothing here uploads an archive another space began or one the check held back, points a feed at a reference `confirmTarget` did not say yes to, or signs with a key the node holds.

The order of an upload's steps, the node of the person's own, the feeds and their bounds, what the report says and the design notes are in [`DESIGN.md`](DESIGN.md).
