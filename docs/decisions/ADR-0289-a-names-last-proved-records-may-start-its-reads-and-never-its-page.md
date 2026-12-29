# ADR-0289: A name's last proved records may start its reads and never its page

- **Status:** proposed
- **Date:** 2026-12-24
- **Type:** architecture
- **Decided by:** AI recommendation accepted by default

## Decision

For each top-level-domain name that a page load the person started loaded with its bytes checked, main keeps the records that proof gave and the row of the person's order that served them.
The person's next page load of the name starts the walk of those records beside the new proof. The proof decides alone: when it gives records that point at the same things,
said by the same party, the reads already under way are used and the record is built from what the proof gave; otherwise they are stopped and dropped. An unproved
record may start the reads its proof would start. It never puts a byte, a title, an identity, a level or a word of itself in front of the page or the person.
`SERVE_BEFORE_PROOF_MS` (0) is the one switch that would let a young remembered record reach the page before its proof; it stays 0 until the owner decides otherwise.

## Context

A load of a name waits for the proof (seconds, with a light client that is starting) and only then starts the reader, the node and the first block. Neither
waits on anything the other gives but the records, and the records of a name rarely change between visits.

## Alternatives considered

- Serve the last proved content at once and prove behind: a lie or a moved name reaches the page. Left as a switch, off.
- Remember the content rather than the records: it is what a pin does, and it says nothing of the next proof.
- Remember nothing: the reads wait for the proof on every load.

## Reasoning

The reads are the ones the same proof would cause, to the same source, a few seconds earlier. Nothing they return is used unless the proof names them.

## Consequences

- The source that served a name at the last visit sees its content key asked for before the proof confirms it: the same source saw it then.
- A read ahead is wasted when the name moved, and costs the source a request.
- The profile holds, for up to 1,024 names, what each pointed at. A private session keeps it in memory alone, and clearing browsing data or a site's Delete forgets it.
- Only the row that served last is read ahead, only while the walk would try it first and it is On.

## Reversibility

- **Cost to reverse:** cheap
- **What would make us revisit:** a source that learns something from the early read that it would not learn from the proved one, or the owner turning the switch on.
