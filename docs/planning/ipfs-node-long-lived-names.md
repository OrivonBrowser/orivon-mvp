# Proposal for the IPFS node: long-lived names and keeping a record somebody else signed

Status: proposed. The browser side is built and reads each of these as a feature the node advertises, so a node without them keeps working and answers `unavailable`.
The node is a separate repository; this page is the wire contract the browser expects of it, and what it does not.

## Why

A name a site publishes is a signed record. The node makes it valid 48 hours and puts it to the network again every 4 hours while it runs, and a peer of the network keeps a record
36 to 48 hours whatever validity it carries. A site that keeps its data behind a name therefore disappears from the network about two days after its publisher's browser was last open.
Two additions fix the two halves of that: a record a page asks to be valid for longer, and a record somebody else signed that this computer's node puts again for the pages that read it.

## 1. A lifetime for a record the node makes (`ipns-lifetime`)

`POST /orivon/ipns/publish` takes `{ "label", "cid", "lifetimeSeconds"? }`. With the field the node makes the record valid that many seconds from now; without it, its own default (48 hours).
It refuses a value below 1 or above 365 days with `400`. It answers `{ "name", "cid", "sequence", "validUntil", "peers" }`, `validUntil` in unix seconds, and the browser compares it with what it asked for
(a record that ends more than five minutes sooner than asked is refused as an unexpected answer). The feature word is `ipns-lifetime`, in `x-orivon-node-features` of `GET /health`.

A node that republishes the record every 4 hours keeps republishing it for its whole validity; the lifetime is the validity inside the record, not how often it is put.

## 2. Keeping a record somebody else signed (`ipns-put`)

All of these are on a node that advertises `ipns-put`.

| Route | Does |
|---|---|
| `POST /orivon/ipns/put` | Body `{ "name", "record", "republishSeconds"? }`: `name` is the IPNS key in base36, `record` the signed record, base64. The node checks the signature, that the key is the name's and that the record has not ended, keeps it in memory, puts it to the network now and again every `republishSeconds` (3600 to 86400, default 43200) while it runs and the record is valid. It never signs a record. A record of a lower sequence than the one kept is `409 { "error": "stale-sequence" }`; the node holding 32 records already is `507 { "error": "full" }`; a record that is not valid is `400` |
| `GET /orivon/ipns/kept` | The records kept: `{ "kept": [{ "name", "sequence", "validUntil", "republishSeconds", "published", "peers" }], "cap": 32 }` |
| `DELETE /orivon/ipns/kept/<name>` | Lets go of one name: `200`, or `404` when it was not kept |

What the browser relies on: the records are kept in memory only (a node that stops forgets them and the browser puts them again at the next read); the cap of 32 is shared by every caller
of the node's port, and the browser keeps at most 24 of them; a put walks the network, about 1.4 MiB of traffic each.

## What it asks beyond the above

The routes are useful only while the node runs. They sit beside the node's publishing routes, so a node answers them only when it was started for publishing. If a node that is not publishing may accept them too, and stay running
while it holds a record, a person who only reads would keep the names they read findable as well; that has a cost in running time and traffic the person chooses with a switch, and is for the node's maintainers to decide.
