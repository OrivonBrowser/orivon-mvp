# ADR-0136: `orivon.net.resolve` asks only where the person has names asked

- **Status:** proposed
- **Date:** 2026-12-23
- **Type:** security
- **Decided by:** AI recommendation accepted by default

## Decision
The broker writes and reads DNS messages itself. A question goes to the Secure DNS provider the person chose
(DNS over HTTPS), or else to the system's servers; through an app's route it goes to that provider only, and is
refused where the setting names none. The name rules are `net.lookup`'s, with service labels in front of a granted
host, reverse names under a `"*"` pattern, and names kept for this computer or a local network never asked.

## Context
Apps find servers and keys in records `lookup` does not carry (`MX`, `TXT`, `SRV`, `TLSA`). The contract is
`src/contracts/dns.ts`.

## Alternatives considered
- Node's `dns.resolve*`: it asks the system's servers only, so it goes around Secure DNS and any route.
- Chromium's resolver: it answers addresses, not records.
- A DNS library: the known ones do not hand back the record data as it was carried.

## Reasoning
A DNS question names what the person is about to visit, so it leaves by the same way their other names do or not
at all. Raw record data keeps the capability complete for types nobody named yet.

## Consequences
The broker parses hostile messages in the main process. An app on a route with Secure DNS off or "automatic"
cannot resolve records.

## Reversibility
- **Cost to reverse:** expensive (apps depend on the record shape).
- **What would make us revisit:** an engine resolver that answers any record type through a session.
