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
| `feed-keys.ts` | The key of each feed, sealed by the secret store, and how many feeds a caller may have |
| `feed-limits.ts` | What a caller may stamp on a batch in a day, and the references it uploaded: two records per caller kept beside the keys |
| `feed-target.ts` | Whether a feed may be pointed at a reference: one the caller uploaded here, or one the person said yes to |
| `batch-pick.ts` | Which batch a request is stamped with, and the batches as a site sees them |
| `notifier.ts` | The notice that says why nothing was sent, shown at most once in a while for one site |
| `yes-sheet.ts` | The sheets that ask the person for their yes (to an upload, and to a feed pointed at what was not uploaded here), and the notice: pure over what they are given |
| `stats.ts`, `words.ts` | What the report and the log say; the words and the one error shape a call is refused with |
| `target.ts` | Which node one call goes to: the browser's own, or the one the person named; read once when the call begins |
| `own-node/` | The node the person named: its address rule, token, bounded requests, check and read-back (its README) |
| `install-publisher.ts` | Builds the process's publisher; the one file here that imports `electron` and the node's port |

## The order

`upload(cid)` does these, in this order, and the call ends at the first that says no:

1. The text is a base32 CIDv1. Text that is not one is `invalid`.
2. The content id is a root the caller keeps in its own space. One never imported, one another site keeps and text that is no content id are all
   `invalid`, so a site cannot probe another's space. What the caller keeps is asked of the IPFS code's `pins` as the caller itself would ask it (`../../packages/ipfs/main/kept-root.ts`): the folder was kept by whichever provider answers the store group, so no other list says it. A store that cannot say is `unavailable`, never "not kept". This is asked
   before any job of the caller and the folder is looked at: a caller that dropped the folder is refused, in the same words, and learns nothing of an
   upload of it that ended, failed or is still under way (a failure that was not handed over stays for the caller that keeps the folder).
3. The node is ready, the folder is read as a list of paths and sizes (a file of more than 4 MiB, more than 2,000 files or 500 folders, a name an
   archive cannot hold, or an archive over what the node takes in one upload is `unavailable`, in words, with nothing sent).
4. A batch of the person has room for the folder. With none (none bought, full, expired, not yet known to the network), the call is `unavailable`
   in words that send the person to the Swarm package page, a notice says the same, and nothing is scanned, asked or sent.
5. The check before publishing (`../publish-scan/`). Its verdict is the function's value, never an error that varies by reason: `exclude`,
   `ask-agent`, `dismissed`, `unscanned`. Only `ok` goes on. A check that throws has not scanned the folder and reads as `unscanned`.
6. The person's yes, on a sheet the browser draws (`yes-sheet.ts`): the site, the folder in its short form, that it goes to Swarm, the batch
   (its short form), the room the upload takes, the days left, that it stays fetchable at least until the batch expires and that it cannot be
   taken back, with a link to the sealed preview of exactly that folder. Not now is the verdict `declined`. A yes is kept per
   (caller, content id, retirements of the caller's partitions, network), so a yes to announcing on IPFS is not one to uploading to Swarm.
   Publish anyway on the check's sheet is not this yes: that sheet is the check's for every network and says nothing of Swarm, of the node (the
   browser's or the person's), of the batch or of the room, so the sheet above follows it and the storage is spent on the words it holds. The check's
   sheet was not given those facts because it would then have to know every network it gates, and the batch is only chosen after it is shown; the cost is
   a second sheet for a folder the person overrode the check on, and none for any other.
7. The batch is checked again, the files are read again (each must be the size it was listed with) and put in an archive, and the upload runs.

A call that ends while a step waits is `unavailable`, and a step that ended after it does not go on.

## Through a node of the person's own

A person who runs a Swarm node (Bee) names its API address on the Swarm package page (`own-node/`), and chooses which node publishes: the browser's
own, or theirs. The choice is read once when a call begins (`target.ts`), so a change moves the next call and not the one under way. With theirs
chosen, `upload`, `feedCreate`, `feedUpdate` and `batches` take the same steps in the same order, against their node: the batches are the ones its
`/stamps` lists, with room and days left in the same words; the sheet says in its opening sentence that the upload goes through their node and shows its address (a key-like part
hidden), because the panel draws at most four lines under the sentence and all four are the sheet's own; the yes is kept per network, so a yes for the browser's own node is not one for theirs. A call that chose theirs never falls back to the
browser's own node: with none named, or one that cannot be asked, it is `unavailable` in words about their node, and nothing is sent. Buying storage
for their node is theirs to do on it; the browser does not pay for it.

A node the person named by a name is judged by where it connected, as well as by what the name led to (`own-node/README.md`, Design notes): an answer
that came from this computer or a local network, or from no address the browser can report, is cancelled before any of it is read, and the call is told
in words that name the node. A node on this computer or a home network is typed as numbers and is not judged that way.

Their node is not believed past what can be checked. An upload's reference must be 64 lowercase hexadecimal characters (a 128-character, encrypted
reference is not accepted), and the browser then reads the files back from the node's `/chunks`, verifies every chunk against its address, and loads
the manifest the reference names: the files it reads (index and error documents, then the smallest, up to 16 files and 256 KiB) must be those that
were sent, or the upload failed. What this cannot show is that every other chunk is held, or will stay held, and the bytes of a file larger than the
bound; the report counts the read-backs by outcome (verified, unchecked, mismatch, unreadable). A feed manifest is read back the same way, for the owner
and the topic asked for, and an update's answer must be the update's own address. A feed is the same feed from either node: the key and the label
make its owner and topic, so an update signed here can be posted to either node's `/soc`. The index is kept here, not on the node, so an update through
the other node is the next index.

## Feeds

`feedCreate(label)` makes a secp256k1 key for the caller and the label, here, and seals it with the secret store (the credential vault, in a file of
its own, named by hashes). The node never holds a feed key: the browser signs every update (`../../protocols/swarm/feed-update.ts`) and the node
is handed the signed single-owner chunk, which `../../protocols/swarm/feed.ts` accepts and a changed byte does not. With no batch nothing is made.
`feedUpdate(label, reference)` writes the next index of the feed. The index is kept with the key; an update whose end is not known is marked
pending, and the next update asks the network where the feed ends rather than guess. A label another site made is `invalid`; a key this version
cannot read is left as it is and never signs. "Clear cached data" never reaches a feed key; deleting a site asks, and says the address stops
being updated.

A feed write stamps chunks on the person's batch with no sheet of its own, so three bounds stand where the upload's sheet does not (`feed-limits.ts`,
`feed-target.ts`; the numbers are provisional and named constants there):

- A caller has at most eight feeds. A ninth label is `unavailable`, in words that name the eight, and makes no key and posts nothing.
- A caller stamps at most 48 writes (a manifest or an update) on one batch in any day, kept with the keys so a restart does not reset it. The write
  after that is `unavailable`, in words that name the bound, with no mark, no index moved and nothing posted. A count this version cannot read refuses
  the write rather than start from zero.
- A feed is pointed only at a reference its caller got from a finished upload here, or at one the person said yes to on a sheet that says it was not
  uploaded from this computer and was not checked. The yes is kept per (caller, reference, network) like the upload's; Not now sends nothing, is asked again,
  and ends `feedUpdate` with `denied`. `upload` answers its Not now as the verdict `declined`, because its function has a verdict to put it in; `feedUpdate`
  has none, so its no is the rejection a wallet's Reject is, and not `unavailable`. A caller reads only the code of a rejection (the router puts one fixed
  wording on each code, so the words here never reach it), and `unavailable` says "try again later" to a caller that has just been told no, which an AI
  agent would do. A sheet that could not be shown is read as Not now, so it ends the same way. The references an upload returned are kept per caller (the
  newest 32), noted before the upload's answer is given.

## The report

`orivon://report` states uploads by how they ended, feed makings and updates by how they ended (including those past a bound, `bounded`, and those the
person said Not now to, `declined`), the verdicts, the sheet's answers (including how often a feed's target was asked about) and where the keys stand:
counts and fixed words. A block for the node the person named says which node publishes, how its last check ended, the checks by outcome,
its uploads, feed makings, updates and read-backs by outcome, and the requests by its name that were cancelled for where the name connected (by kind
alone). A content id, a reference, a feed's owner or topic, a label, a batch's number, the node's address and its token are not in it, nor in the log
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
- **A write is counted before it is made, and a count that cannot be read refuses it.** Whether a post that did not answer reached the network is not
  known, so it counts as made; the count is written before the post so a crash cannot lose it. A record of a later version is left as it is and
  stops the caller's feed writes until its feeds are removed, because a count that starts again from zero is the bound not holding. The list of
  uploaded references fails the other way: one that cannot be read vouches for nothing, so the person is asked.

**Tied to Electron?** Only `install-publisher.ts`. The rest is durable: it takes the node's requests, the check, the function that asks and the
log, so a test hands it fakes.

**What it depends on.** [`../publish-scan/`](../publish-scan/) (the check and the sheet's tab), [`../announce/yes-book.ts`](../announce/yes-book.ts),
[`../standards/model-providers/credential-vault.ts`](../standards/model-providers/credential-vault.ts) (the secret store),
[`../preview/preview-ports.ts`](../preview/preview-ports.ts), [`../shell/question/`](../shell/question/),
[`../sessions/own-node-place.ts`](../sessions/own-node-place.ts) (where their node is, for the gate that keeps pages away from it),
[`../../protocols/swarm/`](../../protocols/swarm/) (the chunk format and the feed), [`../../protocols/swarm-node/`](../../protocols/swarm-node/)
(the archive, the batches, the clock), [`../../protocols/ipfs/names.ts`](../../protocols/ipfs/names.ts).

**What it must never import.** `electron` and `../verifier/` outside `install-publisher.ts`; anything that opens a connection of its own. Nothing
here uploads a content id the caller was not shown a sheet for, or one the check did not pass, points a feed at a reference its caller neither
uploaded here nor was shown a sheet for, and nothing here signs with a key the node holds.

**Owner stream.** `broker`.
