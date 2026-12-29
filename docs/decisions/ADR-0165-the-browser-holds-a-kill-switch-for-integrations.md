# ADR-0165: The browser holds a kill switch for integrations, and no integration can claim a name the web already owns

- **Status:** proposed; accepted with the release of integrations
- **Date:** 2026-10-28
- **Type:** security / architecture
- **Decided by:** owner (the list is fetched through the route of Orivon's own requests); AI recommendation for the format, the schedule and every bound below, which are *provisional*
- **Builds on:** [ADR-0157](ADR-0157-integration-grant-and-per-profile-registry.md) (one registry per profile; a built-in is turned off, never removed), [ADR-0145](ADR-0145-standard-codes-and-the-standard-boundary-module.md) (who may define a code)

## Decision

Orivon keeps a list of what it has turned off, applies it without asking the person, and refuses a name that the web already
owns to every integration.

- **The list.** One JSON file, `orivon-revocations/1`: a date `issued` and at most 4096 entries, each a `kind` (`hash`,
  `origin` or `code`), a `value` and a `reason` of at most 100 characters. A `hash` names a declaration (the SHA-256 the
  registry pins) or the module a standard points at; an `origin` names a site and so everything it offers; a `code`
  names a standard code. An entry that does not hold is left out on its own and the rest are kept; a file that does not
  parse, is dated more than a day ahead or has more entries is refused whole.
- **Where it comes from.** The browser carries a list (empty at first) and asks for a newer one at an Orivon `.eth` name,
  about once a day. The name is proved by the light client and the file is read from IPFS and checked against its hash, so a
  gateway cannot alter it. The name may hold an IPNS key in place of the content id: the key signs which list is the newest, so a
  new list needs no transaction, and the signature is taken on the word of the reader that came with the browser. The newer `issued` wins, and a list is never replaced by an older one, so an old list cannot
  lift a revocation. The fetch takes the route of Orivon's own requests (`ownFetch`), as the update check and the Web3 Score
  provider do.
- **What it does.** An installed row the list names is turned off, with the health "Turned off by Orivon: <reason>", and
  cannot be switched on, made the active one or added again: the install question is not asked, and the refusal says
  "Orivon has turned this integration off: <reason>". The router skips it. A standard whose code or module is named is
  taken out of the live registry, so its code stops being answered at once. The person can still remove the row. When a
  newer list no longer names it, the row can be switched on again and the integration added again, with the record and
  the grants it had.
- **Never a built-in.** A built-in is never named by any entry, whatever the list holds. A revoked active row of an
  exclusive group hands its place to the built-in beside it.
- **Private windows** fetch nothing. They start on the newer of the build's list and the copy of the profile's list they
  were given with the integrations allowed there.
- **Reserved names.** An installed name-resolution integration cannot claim a namespace the web already owns: every ICANN top-level
  domain, the special-use names (`localhost`, `local`, `test`, `example`, `invalid`, `arpa`, `home.arpa`, `internal`, `onion`,
  `alt`) and `.orivon`. A standard code without `@` is Orivon's alone, and `CODE@definer` is definable only by the `https`
  origin it names.

## Context

An integration is installed from a site, with one question the person answers once. Review at that moment is all the
person gets, and it cannot be redone for an integration found harmful a month later: a site can change what it serves, and
a browser that runs its integrations cannot rely on the person noticing. Orivon has to be able to stop an integration, a
site's whole offer or a standard code for everyone who has it, without a new release and without the person acting.

A second gap sits beside it. A name-resolution integration decides which names a hostname rule sends to its resolver; if it
could claim `.com` or `.local`, installing it would reroute names the person never tied to it.

## Alternatives considered

- **No list; the person decides.** Rejected: the person cannot know what a third party found after the install, and
  the whole point of the question is that it is asked once.
- **A list signed with a key carried in the binary.** Rejected: a second root of trust beside the names the browser
  already proves, a key to guard and to rotate, and a list that cannot be published without it.
- **A list at a plain `https` address.** Rejected: one host can be blocked or altered without trace, and the address
  would be a fixed host every browser contacts by its own name.
- **A fetch per integration at start.** Rejected: it tells the server which integrations a person has installed.
- **Removing the row.** Rejected: it loses the record and the grants, so a mistaken entry cannot be undone by the next list.

## Reasoning

A name the light client proves, and a file checked against the hash in its record, is the trust the browser already
extends to every `.eth` site; the kill switch needs no new anchor. One file for everyone makes the request carry nothing
of the person, so it reveals no site and no integration. Turning off rather than removing makes a revocation reversible by
the publisher's next list, which keeps a false positive cheap. The bounds (4096 entries of at most 100 characters of
reason and of value) keep the largest legal list under the 1 MiB cap of the fetch, so no list is accepted by the parser
that the reader would then refuse. The reserved set is derived from the public suffix data the browser already ships
(`tldts`), so it is not a list someone must keep current.

## Consequences

- Whoever publishes the list can turn off any installed integration or site's offer, for everyone, within about a day. The
  key of the name is the one secret of the kill switch. The list can only restrict: it adds no integration, grants nothing
  and removes nothing.
- A browser offline, with the light client off, or in a private window, runs on the list it has. A tunnel the whole browser
  is on carries the request like Orivon's other own requests and can withhold the answer; the list the build carries
  still stands.
- The name is *provisional*: it is set up with the first published list, and until it answers the list the build carries
  is the one in force.
- The reserved set refuses a namespace to an integration and says why; a person with a real private namespace is not served
  by it. A reserved namespace is only widened by editing the constant `RESERVED_TOP_LEVEL_DOMAINS`.
- Every list change, and every new entry kind, is a change to a format that apps and sites read: it needs a line under
  *Changed for apps* in the changelog.

## Reversibility

- **Cost to reverse:** moderate. The list is data and the format is versioned (`orivon-revocations/1`); the name it is published at
  is the part others come to depend on.
- **What would make us revisit:** a revocation that turned off an integration it should not have, and could not be lifted
  by the next list; or the key of the name being lost or used by someone else.
