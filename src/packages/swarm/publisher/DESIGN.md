# `src/packages/swarm/publisher/`: how an upload and a feed are decided

## The order

`upload(id)` of `SWARM_0_4` (`staged-upload.ts`) does these, in this order, and the call ends at the first that says no. The person's yes is not among them: the browser's gate asks it before the call reaches the page, at every upload, and
what the page publishes is the page's to check.

1. The id names an archive the caller's own space began and sent whole (`staged.ts`). One never begun, one another space began, one sent already and text that is no id are all `invalid`, so a site cannot probe another's space; an archive
   whose pieces have not all come is `unavailable`, in words that say to send the rest.
2. The archive is a folder the node takes: a tar that reads, with files that are links, names an archive cannot hold, a file of more than 4 MiB, more than 2,000 files or 500 folders or 16 levels, or more than the node takes at once, is
   `unavailable` or `invalid`, in words, with nothing sent.
3. The node of the call is ready. The call's node is fixed when the upload begins: a change of the person's choice moves the next upload and not this one.
4. The package's own check of the files (`check-staged.ts`) passes. Its verdict is the function's value, never an error that varies by reason: `exclude` with the paths to leave out, `ask-agent` with the kinds of a finding that has no
   file of its own, `unscanned`. A check that throws has not scanned the files and reads as `unscanned`.
5. A batch of the node has room for the files. With none (none listed, full, expired, not yet known to the network), the call is `unavailable` in one short line that says what to do; with a node of the person's own the words are about their node.
6. The upload runs.

A call that ends while a step waits is `unavailable`, and a step that ended after it does not go on.

## Through a node of the person's own

A person who runs a Swarm node (Bee) names its API address on the Swarm package page (`own-node/`), and chooses which node publishes: the browser's own, or theirs. The choice is read once when an upload begins
(`staged-upload.ts`) or a feed call begins (`target.ts`), so a change moves the next call and not the one under way. With theirs chosen, an upload takes the same steps in the same order against their node: the batches are the ones its
`/stamps` lists. A call that chose theirs never falls back to the browser's own node: with none named, or one that cannot be asked, it is `unavailable` in words about their node, and nothing is sent. The feeds this process still answers
for the older codes run on the browser's node, so with theirs chosen they are `unavailable` in the same words. Buying storage for their node is theirs to do on it; the browser does not pay for it.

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

`feedCreate(label)` makes a secp256k1 key for the caller and the label, here, and seals it through the vault (the package's `secrets` seal it
in the page's storage, under ids that are hashes). The node never holds a feed key: the browser signs every update (`../../../protocols/swarm/feed-update.ts`) and the node
is handed the signed single-owner chunk, which `../../../protocols/swarm/feed.ts` accepts and a changed byte does not. With no batch nothing is made.
`feedUpdate(label, reference)` writes the next index of the feed. The index is kept with the key; an update whose end is not known is marked
pending, and the next update asks the network where the feed ends rather than guess. A label another site made is `invalid`; a key this version
cannot read is left as it is and never signs. "Clear cached data" never reaches a feed key; deleting a site asks, and says the address stops
being updated.

A feed write stamps chunks on the person's batch with no sheet of its own, so three bounds stand (`feed-limits.ts`,
`feed-target.ts`; the numbers are provisional and named constants there):

- A caller has at most eight feeds. A ninth label is `unavailable`, in words that name the eight, and makes no key and posts nothing.
- A caller stamps at most 48 writes (a manifest or an update) on one batch in any day, kept with the keys so a restart does not reset it. The write
  after that is `unavailable`, in words that name the bound, with no mark, no index moved and nothing posted. A count this version cannot read refuses
  the write rather than start from zero.
- A feed is pointed at a reference the person said yes to on a sheet that says it was not uploaded from this computer and was not checked, or one noted as uploaded by its caller (`feed-limits.ts` keeps the list; an
  upload is the node's page's now and notes nothing here, so every reference is asked about). The yes is kept per (caller, reference, network); Not now sends nothing, is asked again,
  and ends `feedUpdate` with `denied`. `feedUpdate` has no verdict to put its no in, so its no is the rejection a wallet's Reject is, and not `unavailable`. A caller reads only the code of a rejection (the router puts one fixed
  wording on each code, so the words here never reach it), and `unavailable` says "try again later" to a caller that has just been told no, which an AI
  agent would do. A sheet that could not be shown is read as Not now, so it ends the same way.

## The report

`orivon://report` states feed makings and updates by how they ended (including those past a bound, `bounded`, and those the
person said Not now to, `declined`), the verdicts, the sheet's answers (including how often a feed's target was asked about) and where the keys stand:
counts and fixed words. A block for the node the person named says which node publishes, how its last check ended, the checks by outcome,
its uploads, feed makings, updates and read-backs by outcome, and the requests by its name that were cancelled for where the name connected (by kind
alone). A content id, a reference, a feed's owner or topic, a label, a batch's number, the node's address and its token are not in it, nor in the log
line each outcome writes (`[swarm-publish] upload: <outcome>`). [`../../../main/diagnostics/swarm-publish-hook.ts`](../../../main/diagnostics/swarm-publish-hook.ts) is
how the report reads it.

## Design notes

- **An upload outlives its call.** A call has a minute and the network may take longer, so `upload` answers `uploading` with `sending` or `paused`
  and `uploadStatus` with the same id joins the job; a good end is remembered for ten minutes so a rejoin answers the reference, and a failure is told to each call that asks after it. The node's HTTP answer comes only when every chunk is taken, so there is no count of chunks: `paused` is the clock of
  `../../../protocols/swarm-node/upload-clock.ts`, never a failure while chunks may still move.
- **No chequebook is built.** The node runs without one (`../../../protocols/swarm-node/README.md`, What an upload costs before a chequebook); an
  upload fails only at the ceiling or when the node says so.
- **One book of yes answers.** The announcer's `YesBook` is shared, keyed by network, so a Delete of a site that retires its partitions retires
  every yes it gave, the one that points a feed at a reference among them.
- **Feed keys in the vault, not the node.** The node's key and a feed's key have different owners: a node that was compromised or replaced must not
  be able to sign for a site's address.
- **The pending mark.** The index is moved only after a post is known to have landed. After a post of unknown end the mark stays, and the next
  update finds the end of the feed with `nextUpdateIndex`, which believes a remembered index only when the update before it is there and it is not.
- **A write is counted before it is made, and a count that cannot be read refuses it.** Whether a post that did not answer reached the network is not
  known, so it counts as made; the count is written before the post so a crash cannot lose it. A record of a later version is left as it is and
  stops the caller's feed writes until its feeds are removed, because a count that starts again from zero is the bound not holding. The list of
  uploaded references fails the other way: one that cannot be read vouches for nothing, so the person is asked.
