# `src/packages/swarm/publisher/`: uploading a kept folder to Swarm, and keeping a feed that points at it

**What lives here.** `upload`, `feedCreate`, `feedUpdate` and `batches` of `SWARM_0_2`'s `publish` group, as plain TypeScript for a Chromium page: the Swarm package's node
page will answer the group once the standard no longer marks it as one the core answers itself; until then the browser's own code builds this publisher and answers
(`../main/publishing/README.md`). A folder a site kept on this computer is uploaded to the Swarm node under the storage the person bought, and a feed whose key only the
browser holds gives it a lasting address. An upload cannot be taken back and spends storage, so the order of the checks is the design, and a step that says no ends the
call with nothing sent. Everything the publisher needs of what runs it is handed in (`ports.ts`): the node, the folder a site keeps (one seam, `readKeptFolder`), what
must say yes before an upload (`confirmUpload`) and before a feed is pointed at a reference not uploaded here (`confirmTarget`), the secrets' vault, and what makes the
errors (`useErrorMakers`, since a page makes its errors with the host it runs on).

| File | What it is |
|---|---|
| `publisher.ts` | `createSwarmPublisher`: the four calls, joined from the two flows below |
| `upload-flow.ts` | `upload`: the ordered steps, what must say yes, and the upload run apart from the call |
| `feed-flow.ts` | `feedCreate`, `feedUpdate` and `batches` |
| `ports.ts` | What the publisher needs of what runs it, as plain functions, and the values it answers |
| `node-api.ts` | The requests made of the Swarm node: batches, `/bzz`, `/feeds`, `/soc`, `/chunks` |
| `kept-folder.ts` | The seam to the folder a site keeps (`readKeptFolder`, answering "not readable" in words until something that can is handed in), and a folder listed and read through it within the bounds the check before publishing used |
| `uploads.ts` | The uploads running or just ended, held apart from the call that began them |
| `feed-keys.ts` | The key of each feed, sealed through the vault, and how many feeds a caller may have |
| `feed-limits.ts` | What a caller may stamp on a batch in a day, and the references it uploaded: two records per caller kept beside the keys |
| `feed-target.ts` | Whether a feed may be pointed at a reference: one the caller uploaded here, or one `confirmTarget` says yes to |
| `batch-pick.ts` | Which batch a request is stamped with, and the batches as a site sees them |
| `page-vault.ts` | The secrets the publisher keeps (a feed's key, a site's write counts, the token of the node the person named): sealed by the package's `secrets`, kept as ciphertext in the node page's own storage under `vault/`, and held for the run only where nothing seals |
| `stats.ts`, `words.ts` | What the report and the log say; the words, the one error shape a call is refused with and the makers of those errors |
| `target.ts` | Which node one call goes to: the browser's own, or the one the person named; read once when the call begins |
| `own-node/` | What of the node the person named is plain: its words, token, bounded answers and read-back (the rest, `../main/publishing/own-node/README.md`) |

**Tied to Electron?** No: plain TypeScript for a Chromium page, with no `electron` and no `node:*`. It takes the node's requests, the folder's reader, what says yes, the
vault and the log, so a test hands it fakes.

**What it may import.** Core's generic machinery (`../../../protocols/`, `../../../contracts/`, `../../../main/publish-scan/limits.ts`) and the package's own `integration/page-store.ts` and `node/secret.ts`.
**What it must never import.** `electron`, `node:*`, another package, and `../main/` (the browser's tied half of this package): nothing here uploads a content id the
caller did not keep, or one `confirmUpload` held back, points a feed at a reference its caller neither uploaded here nor `confirmTarget` said yes to, or signs with a key the node holds.

The order of an upload's steps, the node of the person's own, the feeds and their bounds, what the report says and the design notes are in [`DESIGN.md`](DESIGN.md).
