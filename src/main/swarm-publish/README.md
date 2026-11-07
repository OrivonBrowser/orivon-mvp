# `src/main/swarm-publish/`: uploading a kept folder to Swarm, and keeping a feed that points at it

**What lives here.** `upload`, `feedCreate`, `feedUpdate` and `batches` of `SWARM_0_2`'s `publish` group (a group only the browser answers:
`../standards/builtin-providers/swarm-publish.ts` is a core provider, so no installed integration is asked for it). A folder a site kept on this
computer is uploaded from this computer to the Swarm node under the storage the person bought, and a feed whose key only this browser holds gives it
a lasting address. An upload cannot be taken back and spends storage, so the order of the checks is the design, and a step that says no ends the call
with nothing sent.

| File | What it is |
|---|---|
| `publisher.ts` | `createSwarmPublisher`: the four calls, joined from the two flows below |
| `upload-flow.ts` | `upload`: the ordered checks, the person's yes, and the upload run apart from the call |
| `feed-flow.ts` | `feedCreate`, `feedUpdate` and `batches` |
| `ports.ts` | What the publisher needs of the rest of the browser, as plain functions, and the values it answers |
| `node-api.ts` | The requests made of the Swarm node: batches, `/bzz`, `/feeds`, `/soc`, `/chunks` |
| `kept-folder.ts` | A kept folder listed and read through the host's reads, within the bounds the check before publishing used |
| `uploads.ts` | The uploads running or just ended, held apart from the call that began them |
| `feed-keys.ts` | The key of each feed, sealed by the secret store |
| `batch-pick.ts` | Which batch a request is stamped with, and the batches as a site sees them |
| `notifier.ts` | The notice that says why nothing was sent, shown at most once in a while for one site |
| `yes-sheet.ts` | The sheet that asks the person for their yes, and the notice: pure over what they are given |
| `stats.ts`, `words.ts` | What the report and the log say; the words and the one error shape a call is refused with |
| `install-publisher.ts` | Builds the process's publisher; the one file here that imports `electron` and the node's port |

## The order

`upload(cid)` does these, in this order, and the call ends at the first that says no:

1. The text is a base32 CIDv1. Text that is not one is `invalid`.
2. The content id is a root the caller keeps in its own space. One never imported, one another site keeps and text that is no content id are all
   `invalid`, so a site cannot probe another's space. A host that cannot say what the caller keeps is `unavailable`, never "not kept".
3. The node is ready, the folder is read as a list of paths and sizes (a file of more than 4 MiB, more than 2,000 files or 500 folders, a name an
   archive cannot hold, or an archive over what the node takes in one upload is `unavailable`, in words, with nothing sent).
4. A batch of the person has room for the folder. With none (none bought, full, expired, not yet known to the network), the call is `unavailable`
   in words that send the person to Settings, Swarm storage, a notice says the same, and nothing is scanned, asked or sent.
5. The check before publishing (`../publish-scan/`). Its verdict is the function's value, never an error that varies by reason: `exclude`,
   `ask-agent`, `dismissed`, `unscanned`. Only `ok` goes on. A check that throws has not scanned the folder and reads as `unscanned`.
6. The person's yes, on a sheet the browser draws (`yes-sheet.ts`): the site, the folder in its short form, that it goes to Swarm, the batch
   (its short form), the room the upload takes, the days left, that it stays fetchable at least until the batch expires and that it cannot be
   taken back, with a link to the sealed preview of exactly that folder. Not now is the verdict `declined`. A yes is kept per
   (caller, content id, retirements of the caller's partitions, network), so a yes to announcing on IPFS is not one to uploading to Swarm.
7. The batch is checked again, the files are read again (each must be the size it was listed with) and put in an archive, and the upload runs.

A call that ends while a step waits is `unavailable`, and a step that ended after it does not go on.

## Feeds

`feedCreate(label)` makes a secp256k1 key for the caller and the label, here, and seals it with the secret store (the credential vault, in a file of
its own, named by hashes). The node never holds a feed key: the browser signs every update (`../../protocols/swarm/feed-update.ts`) and the node
is handed the signed single-owner chunk, which `../../protocols/swarm/feed.ts` accepts and a changed byte does not. With no batch nothing is made.
`feedUpdate(label, reference)` writes the next index of the feed. The index is kept with the key; an update whose end is not known is marked
pending, and the next update asks the network where the feed ends rather than guess. A label another site made is `invalid`; a key this version
cannot read is left as it is and never signs. "Clear cached data" never reaches a feed key; deleting a site asks, and says the address stops
being updated.

## The report

`orivon://report` states uploads by how they ended, feed makings and updates by how they ended, the verdicts, the sheet's answers and where the
keys stand: counts and fixed words. A content id, a reference, a feed's owner or topic, a label and a batch's number are not in it, nor in the log
line each outcome writes (`[swarm-publish] upload: <outcome>`). [`../diagnostics/swarm-publish-hook.ts`](../diagnostics/swarm-publish-hook.ts) is
how the report reads it.

## Design notes

- **An upload outlives its call.** A call has a minute and the network may take longer, so `upload` answers `uploading` with `sending` or `paused`
  and the same call again joins the job; a good end is remembered for ten minutes so the repeat answers the reference, and a failure is handed
  to the next call once. The node's HTTP answer comes only when every chunk is taken, so there is no count of chunks: `paused` is the clock of
  `../../protocols/swarm-node/upload-clock.ts`, never a failure while chunks may still move.
- **No chequebook is built.** The node runs without one (`../../protocols/swarm-node/README.md`, What an upload costs before a chequebook); an
  upload fails only at the ceiling or when the node says so.
- **One book of yes answers.** The announcer's `YesBook` is shared, keyed by network, so a Delete of a site that retires its partitions retires
  every yes it gave.
- **Feed keys in the vault, not the node.** The node's key and a feed's key have different owners: a node that was compromised or replaced must not
  be able to sign for a site's address.
- **The pending mark.** The index is moved only after a post is known to have landed. After a post of unknown end the mark stays, and the next
  update finds the end of the feed with `nextUpdateIndex`, which believes a remembered index only when the update before it is there and it is not.

**Tied to Electron?** Only `install-publisher.ts`. The rest is durable: it takes the node's requests, the check, the function that asks and the
log, so a test hands it fakes.

**What it depends on.** [`../publish-scan/`](../publish-scan/) (the check and the sheet's tab), [`../announce/yes-book.ts`](../announce/yes-book.ts),
[`../standards/model-providers/credential-vault.ts`](../standards/model-providers/credential-vault.ts) (the secret store),
[`../preview/preview-ports.ts`](../preview/preview-ports.ts), [`../shell/question/`](../shell/question/),
[`../../protocols/swarm/`](../../protocols/swarm/) (the chunk format and the feed), [`../../protocols/swarm-node/`](../../protocols/swarm-node/)
(the archive, the batches, the clock), [`../../protocols/ipfs/names.ts`](../../protocols/ipfs/names.ts).

**What it must never import.** `electron` and `../verifier/` outside `install-publisher.ts`; anything that opens a connection of its own. Nothing
here uploads a content id the caller was not shown a sheet for, or one the check did not pass, and nothing here signs with a key the node holds.

**Owner stream.** `broker`.
