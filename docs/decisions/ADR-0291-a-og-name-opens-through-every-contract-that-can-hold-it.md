# ADR-0291: A `.og` name opens through every contract that can hold it, and one server's word is a resolver of its own

- **Status:** proposed. Amends [`ADR-0116`](ADR-0116-a-og-name-opens-from-the-linagee-registry-with-only-records-its-holder-wrote.md): a record still counts only when the name's holder could have written it, and which names, contracts and writes are read is wider.
- **Date:** 2026-12-26
- **Type:** architecture / security
- **Decided by:** owner, that `.og` names open here in every way og.limo opens them. AI recommendation, for the mechanism.

## Decision

- **The holder is read from whichever contract holds the name.** The 2015 registry says who owns a name; when that is the 2022 wrapper the
  holder is its token's owner, and when it is the OG.LIMO wrapper the holder is that wrapper's owner of the name. Both wrappers and the
  resolver beside the second are pinned by address: neither OG.LIMO contract can change its code, so no implementation is pinned for them.
- **A name of up to eight labels before `.og` is a name.** A sub-name of a name in the OG.LIMO wrapper has an owner and records of its own
  there. A sub-name, one label deep, of a name in the 2022 wrapper is a record of the registrar its parent names, read only when that
  registrar runs one of two pinned codes and says it is that parent's.
- **Whose record counts is judged with each contract's own evidence.** A record of the OG.LIMO resolver counts by state alone when the name
  never changed hands (its ownership count equals its record version), and otherwise only when the latest log of the record carries it and
  came after the latest change of ownership. The registry's `content` slot counts when the latest direct write of the stored value came after
  the latest change of holder, or was sent by the account that holds the name now (a person who publishes and then wraps their own name has
  not sold it), and for a name in the OG.LIMO wrapper also when that wrapper's write of the value came after the latest change. A registrar's
  record counts when written after the parent's holder took the parent.
- **A forward is an `https` record.** The text key `website.forward` loads from the server it names, as `content.https` does, in the order and
  under the choices the person set for HTTPS.
- **The address og.limo keeps on its own server is a second resolver.** It is another declaration of the package, asked after the first found
  no record, only for a name of one label that one of the wrappers holds. Its answer is never proven, the page says so, and the person can
  turn it off alone.

## Context

[`ADR-0116`](ADR-0116-a-og-name-opens-from-the-linagee-registry-with-only-records-its-holder-wrote.md) reads a name of one label from the
registry, the 2022 wrapper and its resolver. og.limo, the gateway the holders of `.og` names publish through, also serves names held by a
second wrapper with sub-names and a resolver of its own, sub-names served by registrars, a forward, and an address it keeps on its server with
no transaction. A name published those ways opens nothing under the first reading.

## Alternatives considered

- **Count what og.limo counts: the stored value, whoever wrote it.** The same names open in both places. A buyer's name would open the
  seller's site until the buyer writes their own, which is what the rule of ADR-0116 exists to prevent. Rejected.
- **One resolver that asks the chain, then og.limo.** Fewer rows. A resolver with a connection of its own is not asked in a tunnel's tab, so
  every `.og` name would stop opening there, and one row could not say which of its answers are proven. Rejected.
- **Prefer og.limo's address over the chain's, as og.limo does.** The page a visitor of og.limo sees. It puts an unsigned word above a proven
  one. Rejected.
- **Leave og.limo's address out.** Nothing unproven, and no request to a server about a name. Names published there without a transaction,
  which is what its dashboard offers first, would open nothing. Rejected for that; the row can be turned off.

## Reasoning

Each contract is read with the evidence it gives, so the reading stays the one ADR-0116 makes: what the holder, and only the holder, put
there. The one thing no contract holds is og.limo's address, and a row of its own keeps that word apart from every proven answer: it is asked
last, it is shown as unproven, and it can be switched off without losing a name the chain answers.

## Consequences

- og.limo opens some records this browser does not: one the present holder did not write, a value with a path after its CID, and a sub-name
  whose registrar runs a code that is not pinned.
- og.limo learns the wrapped `.og` names a person opens, or a site looks up, that have no record on Ethereum this browser counts.
- A holder who published on Ethereum and later changed only og.limo's address sees the earlier site here until they write the new one on
  Ethereum.
- The census has entries for names of the OG.LIMO wrapper and for registrars' sub-names, so it is cut in that shape before a release.
- Names of other wrappers and of other chains' `.og` registries are not read: the same label can belong to someone else there.

## Reversibility

- **Cost to reverse:** cheap. The second resolver is one declaration and one folder; the rest is reads added to one resolver.
- **What would make us revisit:** og.limo publishing the holder's signature beside its address, which would make that way provable; a new
  wrapper.
