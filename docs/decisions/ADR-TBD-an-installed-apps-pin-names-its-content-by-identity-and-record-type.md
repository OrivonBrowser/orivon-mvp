# ADR-TBD: An installed app's pin names its content by identity and record type

- **Status:** proposed; *provisional* until the owner chooses how the pins already on disk are moved to the new shape (below)
- **Date:** 2026-12-11
- **Type:** architecture
- **Decided by:** AI recommendation; the owner's call on moving existing pins is open, and the shape is the same for either answer
- **Builds on:** [`ADR-TBD-a-record-type-says-how-a-names-records-of-it-read.md`](ADR-TBD-a-record-type-says-how-a-names-records-of-it-read.md) (the record types and the identifier forms a pin's identity is checked against), [`ADR-0009`](ADR-0009-the-bundle-hash-is-an-app-s-content-identity.md) (the pin)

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

*To be completed when the rewrite is built:* every stored pin, pending consent and kept tree in schema 1 is rewritten once, all or none, with its
marker, its retries, what it reports, and what an older build does after it. The files are the apps' (`apps/<origin hash>/pin.json` and
`pending.json`) and the integrations' bundle store's (`integrations/bundles/<site hash>/pin.json` and `kept/<digest>/pin.json`).

## Reversibility

- **Cost to reverse:** moderate. Pins written in schema 2 would need the schema 1 shape written back, and an older build reads a schema 2 pin only
  after it asks the update question once for each app.
- **What would make us revisit:** the owner answering that pins already on disk are rewritten differently (all at once at the first start, or never),
  or a kind of content the `cid` form cannot name being installed.
