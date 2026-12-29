# ADR-0213: EthFS files are read and stored through the person's Ethereum node, and a series is signed after one confirmation

- **Status:** accepted
- **Date:** 2026-11-05
- **Type:** architecture / security
- **Decided by:** AI recommendation accepted by default (the owner's answers on EthFS: reads and writes go through the
  browser-wide Ethereum standards, one confirmation covers a whole upload, Hoodi has no EthFS)

## Decision

`ETHFS_0_1` is an official Standard code answered by a network node of the package `orivon.ethfs`. The node opens no
connection of its own and holds no key: every read it makes is a call of `ETH_NET_0_1_READONLY` and every store a plan
handed to the `plan` group of `ETH_0_1`, both through the Standards router, for the site whose work it does.
It never names a node, so a person who orders their Ethereum nodes, or tunnels a site, orders EthFS too.

- **Read group (risk 2).** `fileExists`, `pointerOf` and `readFile`. A file is found by a storage read of the
  FileStore's `files` mapping and its bytes are held against the pointer that names them (`src/packages/ethfs/integration/library/`), so
  a node that answers other bytes is `unavailable` and never handed over. A filename answers the file as its uploader
  stored it (base64 undone, gunzipped when the name ends in `.gz`); a pointer or an `eth://` address answers the stored
  text, or the base64-decoded bytes when asked. A result is at most 4 MiB.
- **Write group (risk 6).** `uploadFile`, `uploadFolder`, `uploadStatus`, `uploadCancel`. An upload is planned in full
  first (which chunks the chain lacks, the file's pointer, a `.ethfs-folder.json` for each folder of a folder
  upload), and the call answers with the progress at once (`awaiting-confirmation`). The record that answer describes then
  shows the person **one** sheet for the whole series: the files, the number of transactions, the most gas and the most it
  can cost, the nonces. It runs apart from the call, so the planning (up to hundreds of reads of the chain) is not taken
  from the time the person has to read the sheet and sign. On Confirm exactly those transactions are signed and the
  browser sends them in order, each after the one before was mined, in the background; a person who rejects leaves the
  upload `cancelled`, and a wallet that cannot sign leaves it `failed`, with nothing sent.
- **One series at a time for an account.** A series takes the account's next nonces and is sent one transaction after the
  other over minutes, so a second series signed meanwhile would take nonces the first still holds, and a series that ends
  midway leaves nonces unsent that a later one would wait behind for ever. The wallet takes the address a site's plan is
  signed from and refuses another plan or series from it (`limit`) from the plan until the last transaction is mined, on
  the chain the person's node serves; the node tells the page so. The count the series starts from is the mined one: a light client proves
  no pending block, so a transaction the person sent from another page and that is not mined yet is not seen. A cancel
  cannot take a transaction back: while one the node was handed, or one sent, may still be mined, the upload reads
  `stopping` and the account stays held, up to the time one transaction is waited for, and a stopped upload is not
  cancelled again. A hand-over the node never answered holds the account for that time too.
- **The series is signed by the plan group of `ETH_0_1`.** `sendPlan` takes at most 256 transactions
  (`{ to, data, gas }`, at most 960,000 bytes of data in all) and answers the plan's id; `planStatus` and `planCancel`
  answer it to the caller and the site it works for and no one else, and the signed bytes never leave the wallet. Any
  caller that was given the group may ask, for the site it works for, and the browser's own callers are denied it. What
  fences it is what the plan signs: the wallet reads every transaction to be signed and refuses the plan unless the
  whole of it is storage (data contracts and the FileStore's calls), so a plan that carried a transfer would ask the
  person nothing. The sheet is built from the unsigned bytes of every member, the members are prepared before the person is
  asked, and nonces run from the account's count. Nothing the sheet did not show can be signed.
- **Chains.** Ethereum and its test networks Sepolia and Holesky, with the other chains that hold the FileStore at its
  one address. Hoodi has no FileStore: the node refuses it with a plain reason in the log, and the page is told
  `invalid`.
- **Limits.** A series is at most 256 transactions and 960,000 bytes of data (the signing call's arguments are held to
  1 MiB), a folder at most 256 files with its manifests, one upload at a time for an account and sixteen kept records for each
  site. A single file therefore stores up to about 700,000 bytes (base64 and the transaction around each chunk take a
  third more), more when gzip shrinks it. A name ending in `.gz` is stored only through the `gzip` option, which adds
  the suffix, because `readFile` reads such a name as gzip; a folder stores no compression, so it takes no such name.
  The record of an upload lives in memory, is answered to its own site alone, and is forgotten an hour after it ended.
- **Debuggable.** A refusal, a failed step and an error of this browser each write one line to the browser's output
  (`ethfs: <function> refused as <code> (<reason>)`, `ethfs: upload <id> stopped at step n of m ...`), which
  `orivon://report` reads. The page sees the router's fixed wording; the plain reason is in the log.

## Context

EthFS stores a file as chunks that are contract code and a File contract that lists them; the FileStore maps a
filename to the File. Reading it is a handful of Ethereum reads, but storing a folder is dozens of transactions: asking
for each would make a folder upload a hundred questions, and asking for none would let a page spend the person's money.
The Ethereum standards the browser already has (`ETH_NET_0_1` for the node, `ETH_0_1` for the account) are the only
place a node is chosen and a key is used, so EthFS has to sit on top of them rather than beside them.

## Alternatives considered

- **Sign each transaction with its own sheet.** Rejected: a folder of 20 files is 40 to 60 sheets, and a person
  confirming that many stops reading them. One sheet that shows the series' totals is a stronger question.
- **Sign whatever plan a caller hands over.** Rejected: a series signed after one question is only safe when the browser
  knows what it is. A page could present a list of transfers as a file upload. The wallet signs only what it reads as
  storage, and no function hands signed bytes back.
- **Pin the EthFS node to a node of its own.** Rejected: the person's order of Ethereum nodes, the tunnel of a site
  and the verified path of `ETH_NET_0_1` would all be bypassed, and the privacy page would need a new row.
- **Persist uploads and resume after a restart.** Deferred, not needed to be correct: a transaction not yet sent is
  not signed work worth keeping, and the pointers are deterministic, so uploading the same folder again sends only what
  is missing.
- **Draw the sheet inside the upload call.** Rejected: a call has 60 seconds for everything, so the planning (hundreds of
  reads of the chain for a large folder) shortens the time to read the sheet, and the sheet closing under the person
  throws away the signatures already made.
- **Start a later series from the highest nonce a running one holds.** Rejected: an earlier series that fails or is
  cancelled midway leaves its unsent nonces as a gap, and the later series never mines. The later one waits until the
  earlier ends.
- **Treat a reverted chunk as a failure.** Rejected: a chunk's address is the hash of its bytes, so a chunk another
  upload already created reverts when deployed again and the code at its address is exactly what was wanted. A chunk
  that reverted and has its code is stored; a file that reverted is a failure.

## Reasoning

One sheet over exactly the signed bytes keeps the property that matters (the person saw what was signed) at the price
of a longer sheet. Sitting on `ETH_NET_0_1` and `ETH_0_1` keeps the number of places that choose a node or use a key at
two. Because a chunk's pointer commits to its bytes, the same plan is the same transactions, so a lost upload costs the
gas of what was sent, not a mess.

## Consequences

- The Ethereum node the person uses sees the filenames, chunks and pointers read, as it sees any read of theirs, and
  the transactions sent. `docs/privacy/outbound-requests.md` has the Ethereum row; EthFS adds no destination.
- Data stored on Ethereum is public and permanent. The sheet says so in a row, and a filename in the FileStore is
  taken for ever: a name that already holds another file is refused before anything is signed (`taken`).
- A series sent after the call answers can fail halfway (a node down, a nonce taken by another send). The record says
  which steps were mined; sending again re-plans against the chain and signs only the rest, with a new sheet.
- A quit of the browser loses the record of a running upload, not the transactions already sent.
- `eth://` as an address a page opens, and a name resolving to an EthFS file, are other work; this node answers the
  code only.

## Reversibility

- **Cost to reverse:** moderate. The module is a JSON file and a provider; a page that asks for the `plan` group
  loses it if it is removed. A page that stored files has the files, which are on the chain.
- **What would make us revisit:** a plan that signs something other than storage (it would need its own reading and its
  own sheet), a FileStore deployed at another address on a chain people use, or uploads that must survive a restart.
