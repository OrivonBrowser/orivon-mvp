# ADR-TBD: EthFS files are read and stored through the person's Ethereum node, and a series is signed after one confirmation

- **Status:** accepted
- **Date:** 2026-11-05
- **Type:** architecture / security
- **Decided by:** AI recommendation accepted by default (the owner's answers on EthFS: reads and writes go through the
  browser-wide Ethereum standards, one confirmation covers a whole upload, Hoodi has no EthFS)

## Decision

`ETHFS_0_1` is an official Standard code answered by a built-in network node (`builtin:ethfs`). The node opens no
connection of its own and holds no key: every read it makes is a call of `ETH_NET_0_1`, every signature a call of
`ETH_0_1`, both through the Standards router as its own principal (`internal:ethfs`), for the site whose work it does.
It never names a node, so a person who orders their Ethereum nodes, or tunnels a site, orders EthFS too.

- **Read group (risk 2).** `fileExists`, `pointerOf` and `readFile`. A file is found by a storage read of the
  FileStore's `files` mapping and its bytes are held against the pointer that names them (`src/protocols/ethfs/`), so
  a node that answers other bytes is `unavailable` and never handed over. A filename answers the file as its uploader
  stored it (base64 undone, gunzipped when the name ends in `.gz`); a pointer or an `eth://` address answers the stored
  text, or the base64-decoded bytes when asked. A result is at most 4 MiB.
- **Write group (risk 6).** `uploadFile`, `uploadFolder`, `uploadStatus`, `uploadCancel`. An upload is planned in full
  first (which chunks the chain lacks, the file's pointer, a `.ethfs-folder.json` for each folder of a folder
  upload), then the person is shown **one** sheet for the whole series: the files, the number of transactions, the most
  gas and the most it can cost, the nonces. On Confirm exactly those transactions are signed, and the call answers with
  the progress; the browser then sends them in order, each after the one before was mined, in the background.
- **The series is signed by the plan group of `ETH_0_1`.** `signTransactions` takes at most 256 transactions
  (`{ to, data, value, gas, chainId }`) and answers their signed bytes. It sits in a group no page can be given
  (browser-only), and the provider refuses every caller but `internal:ethfs`, which for its part may call nothing else
  of `ETH_0_1`. The sheet is built from the unsigned bytes of every member, the members are prepared before the person is
  asked, and nonces run from the account's count. Nothing the sheet did not show can be signed.
- **Chains.** Ethereum and its test networks Sepolia and Holesky, with the other chains that hold the FileStore at its
  one address. Hoodi has no FileStore: the node refuses it with a plain reason in the log, and the page is told
  `invalid`.
- **Limits.** A series is at most 256 transactions and 960,000 bytes of data (the signing call's arguments are held to
  1 MiB), a folder at most 256 files with its manifests, three running uploads and sixteen kept records for each site.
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
- **Let a page call `signTransactions`.** Rejected: a series signed after one question is only safe when the browser
  planned it. A page could present a list of transfers as a file upload. The group is browser-only and the one caller
  allowed is the EthFS principal.
- **Pin the EthFS node to a node of its own.** Rejected: the person's order of Ethereum nodes, the tunnel of a site
  and the verified path of `ETH_NET_0_1` would all be bypassed, and the privacy page would need a new row.
- **Persist uploads and resume after a restart.** Deferred, not needed to be correct: a transaction not yet sent is
  not signed work worth keeping, and the pointers are deterministic, so uploading the same folder again sends only what
  is missing.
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

- **Cost to reverse:** moderate. The module is a JSON file and a provider; the `plan` group of `ETH_0_1` is
  browser-only, so removing it changes no page. A page that stored files has the files, which are on the chain.
- **What would make us revisit:** a second consumer of `signTransactions` (it would need its own principal and its own
  check), a FileStore deployed at another address on a chain people use, or uploads that must survive a restart.
