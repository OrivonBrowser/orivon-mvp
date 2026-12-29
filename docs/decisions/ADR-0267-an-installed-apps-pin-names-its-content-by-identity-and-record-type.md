# ADR-0267: An installed app's pin names its content by identity and record type

- **Status:** proposed
- **Date:** 2026-12-11
- **Type:** architecture
- **Decided by:** AI recommendation for the shape; the owner for moving the pins already on disk (2026-12-15): every stored pin is rewritten once at the first start of the version that holds this decision, all or none and reported, and a Swarm pin reads as followed content until an install of its record finds out
- **Builds on:** [`ADR-0266-a-record-type-says-how-a-names-records-of-it-read.md`](ADR-0266-a-record-type-says-how-a-names-records-of-it-read.md) (the record types and the identifier forms a pin's identity is checked against), [`ADR-0009`](ADR-0009-the-bundle-hash-is-an-app-s-content-identity.md) (the pin)

## Decision

The note a pin keeps of where an installed app's files came from (`PinRecord.content`) is generic. Its shape, schema 2 of the pin file, is
`{ identity, type, via, record?, block?, pointersVerified, answeredBy?, resolver?, reader?, followed? }`: `identity` is the content's own identifier,
`<prefix>:<value>`, in a form of the record type `type` that the type's data says a record fixes; `via` is how the name led to it
(`content`, `key`, `dnslink`); `record` is the record type whose text record the name was installed from, absent for the owner's contenthash;
`followed` is the word `true` when the identity stays the same while its content moves (a feed's) and the bundle was followed to the latest
version its reader found, so that the identity is not the content's own hash: absent, the identity is the content's own hash.
Memory and disk hold one shape. This build takes the `cid` form of `identity` alone; the shape already holds another form, and taking one is a later
decision. The readers that want the content id take `contentCid(content)`, the value of that form.

A pin of schema 2 is read strictly: `type` is a record type the build defines, `identity` is printable text of at most 128 characters that matches a
form of that type its record fixes, `via` is one of the three words and one the type's data supports (a key needs the type to spell one, a DNSLink the
type to have a namespace), `record` is a record type with a text key, and `followed`, when present, is the word `true` and never sits beside
`via: 'key'`: a pin that holds it in any other form or beside a key is refused whole, and so is a pin of schema 1 that holds it. A pin of schema 1 is
read as it always was, with the checks it always had
(a content id of its own pattern, four words for the way, two for the record), and its words are translated to the generic shape by one data
file beside the pin reader (`src/broker/policy/pin-format-1.json`), which is read for no pin written since. Every pin this build writes is schema 2.
Schema 2 took `followed` before its first release; a field added to the shape after a release bumps the schema.
A pending consent keeps its own schema number and reads its `content` the same way, by that number and never by the words the content holds.

`orivon.integrations.installed` words a package's `source` as `<scheme>://<content id>` when the browser's own integrations serve a scheme for content of
the pin's record type (the first such claim, in the order the schemes were claimed; the packets the build adds count as the browser's own, and a claim any other site offered is never taken), and as the origin of the
site that offered the package otherwise, which its contract already allows. The pin it reads is the one the integrations' bundle store keeps for that site.

## Context

The pin named its content by network: the content id, and one of four words (`ipfs`, `ipns-key`, `dnslink`, `swarm`) for how the name led there, and
`ipfs` or `bzz` for the text record. Every reader of the pin (the update check, the evidence words of a page kept offline, the installed list, the
comparison of two installs) matched those words, so the core could not stop naming those networks while the pin said them. The record types
already say, as data, what content of each kind is and how its identifier is spelled; the pin can name content the same way.

## Alternatives considered

- **Keep writing the old shape beside the new one**, so an older Orivon sees no change. It lost because the old network words would stay in every pin
  and in the core's reader, which is the dependency this removes.
- **Keep the pin as it is and map its words at each reader.** It lost because it leaves one table per reader, each of which has to know the words.

## Reasoning

One shape on disk and in memory means a reader cannot meet a pin in a form it did not expect, and the strict reading of schema 2 refuses anything
the record types' data does not support. The data is the browser's: no site's record and no integration chooses a type or a form, so the pin one
app keeps cannot change what another site pins or loads, and each pin file is read alone, from its own bytes. Schema 1 keeps its own, narrower
checks, so a pin written before loads exactly as it did and is never held to rules it was not written under.

## Consequences

- **An older Orivon on a profile this build wrote.** It cannot parse a schema 2 pin. At start it finds no offline copy of an installed app and lists
  none; at the app's next visit it reads the pin as one with a blank hash, so it asks the update question (never a weaker answer), and on yes
  fetches the app from its name and writes a schema 1 pin, which this build reads. A quiet offer it cannot read is offered again. It deletes no pin
  and no app file, with two exceptions, each bounded:
  - A pending consent it cannot read is no consent: its listing of the pending consents at start deletes that `pending.json`, so the app's
    first-visit question is asked again.
  - The integrations' bundle store (`integrations/bundles/<site hash>/`, one folder for each site that offered integrations) pins through the same
    loader, so this build writes its `pin.json` in schema 2 too. An earlier build that has this store settles each site at start: it reads no pin,
    and when the records name a tree kept beside it (`kept/<digest>/`, an earlier bundle that a record still names) it puts that tree back over the
    current `code/`, `ddoc.json` and `pin.json`, which are removed. That happens only for a site whose records name two bundles.
- The schema 1 reading, and `pin-format-1.json`, are removed in a later release; after that a schema 1 pin takes the update question too.
- Reading a schema 1 pin yields content that is not checked against the record types' forms (it was never held to them); the strict reading of a
  pin this build writes is where that check lives.
- The new shape adds a way for a pin to name content of a type other than the two that exist now, with no further change to the file.

## The one-time rewrite

At the first start of this version, before any installed app is served again, every stored pin, pending consent and kept tree still in schema 1 is rewritten to schema 2, once, all or none. The files are the apps'
(`apps/<origin hash>/pin.json` and `pending.json`) and the integrations' bundle store's (`integrations/bundles/<site hash>/pin.json` and, for each earlier tree a record still names,
`integrations/bundles/<site hash>/kept/<digest>/pin.json`); the one marker, `apps/pin-format.json`, serves both. Nothing is read from the network, and a file already in schema 2 is left as it is.

- **Judge.** Every file still in schema 1 is read and translated first, which writes nothing: through the same reader the loader uses, `schema` becomes 2 and `content` takes the strict shape; every other field stays as it
  was. A content id that fits no form of its type (a schema 1 pin took up to 201 characters, a form of a record type is bounded to 128 in all) stops the run here, after every file has been read, so that a run that
  cannot finish costs reads only. The marker says `failed` with the number of tries and `unfit`, the log says how many files of each kind (an app's pin, a consent waiting, a pin of the integrations' bundle store, a
  pin of an earlier tree it keeps) and the report counts them. The tries are not limited: each start reads every file and writes none, until each such file is updated, installed again or removed, and meanwhile every
  app loads from its file as it was, since readers take both schemas. A file that is no record in any schema this build reads (not JSON, another version's schema, no origin) is not a failure: it is left as it is and
  counted.
- **Stage.** Only when every file has a translation, each translation is written beside its file as `<file>.next`, flushed, and read back with the schema 2 reader. A file that cannot be read or written, or that changed
  while the run read the others, stops the run: every `.next` of the run is removed, the marker says `failed` with the number of tries and a closed reason, and no file has changed. This holds for any failure before the
  marker says `committing`, a failure to write that marker included.
- **Commit.** The marker says `committing`, then each `.next` is renamed over its file (one atomic rename each; the earlier file goes only now), but only when the file still holds what the `.next` was made from: at each
  rename the file is read again and translated, and the result is compared with the `.next`. A file written since (an app settled, updated or put back from a kept tree) is staged again from what it holds now; a file that is
  gone (its app was deleted) or is already in schema 2 has its `.next` removed and nothing is renamed, so a newer write is never overwritten and the pin of a deleted app is never put back; a file that now fits no form stops
  the run as `unfit`. Then the marker says `done`. A rename that fails stops the run as `commit`: the marker says `failed` and the `.next` files not yet renamed are removed, and the next start judges what is left. A crash while
  staging leaves `.next` files and no `committing`: the next start removes them and starts over. A crash while committing leaves `committing`: the next start commits the `.next` files left by the same rule and writes `done`.
- **Never twice.** With `done` the start reads nothing. A schema 1 file written afterwards (an older build after a downgrade) is read through the table and is rewritten when its app is next installed or updated.
- **While it runs**, every write of a pin or a pending consent over the apps' folders and the bundle store waits for it, and so does everything that moves, keeps or removes a tree of the bundle store (a pin, a restore,
  a prune, a settle, a release) and the removal of an app's folder of records (deleting an app's data), so no install, update, shelve or delete interleaves. A write that began before the run did is the one thing this wait
  cannot hold back, and the check at each rename covers it. The listings of the pins and the consents read `pin.json` and `pending.json` of each folder only: the marker, a file at the root of
  `apps/`, and `.next` files are no pin and no consent, to this build and to an earlier one.
- **Feeds.** A schema 1 pin of the Swarm kind cannot say whether its address is a feed's: schema 1 wrote the same word for a fixed address and a feed, and the browser reads nothing from the network at start to find out. The
  rewrite writes it as followed content (`followed`), the weaker claim, so that no word of it says "fixed" for content that may move; the table `pin-format-1.json` carries the mark, and a pin of schema 1 that is read
  before the rewrite or after a downgrade reads the same. The next install of the record writes the claim as that install finds it (fixed, or followed); a name check that finds nothing new never changes it. A
  schema 2 pin is left as it is: it says what its own install found.
- **After it, an older build** finds the files as the section "Consequences" says: it reads no pin in schema 2, asks the update question at each app's next visit, and deletes a pending consent it cannot read. It never
  reads `pin-format.json` or a `.next` file.
- **Reported.** `orivon://report` states, under `browser.pinFormat`, the state (`idle`, `running`, `done`, `failed`), the number of tries, a closed reason for a try that did not finish (`unreadable`, `unfit`,
  `unwritable`, `changed`, `commit`, `other`), the files rewritten in this run, the files left as they are because this build reads them in no schema, the files read in the earlier form in this run and, for a try that
  stopped as `unfit`, how many files of each of four kinds (`pin`, `pending`, `bundle`, `kept`) fit no form; never an app, an address or a path.
- **Cost.** Once per profile: small JSON files, no hashing, and the one start that rewrites reads and writes each file once more than a start that does not.

## Reversibility

- **Cost to reverse:** moderate. Pins written in schema 2 would need the schema 1 shape written back, and an older build reads a schema 2 pin only
  after it asks the update question once for each app.
- **What would make us revisit:** a kind of content the `cid` form cannot name being installed, or the schema 1 reading being removed (after which the files this rewrite did not reach take the update question).
