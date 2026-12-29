# ADR-0253: An integration holds the grants a site holds

- **Status:** accepted; amends [ADR-0157](ADR-0157-integration-grant-and-per-profile-registry.md) (what a person accepts for an integration) and supersedes in part [ADR-0159](ADR-0159-integration-hosting-and-reach-classes.md) (its egress bullet and "Components are socketless"). Built in steps: the declaration comes first (`capabilities`, and the rule for an Account and a Crypto), then the broker, the install question, the update and the removal, listening and datagram sockets, and last the deletion of the egress path together with `net`.
- **Date:** 2026-12-04
- **Type:** architecture / security
- **Decided by:** owner (one permission system, so an integration is one more holder of any grant a site can hold; any type but an Account and a Crypto may ask for a network kind; the install panel stays simple, one plain row for each kind); AI recommendation for what follows from those, named *provisional* where it is

## Decision

An integration holds the grants a website holds, in the same ledger and under the same checks. It does not have a second permission
system of its own for sockets, secrets or files.

- **The principal is a ledger key.** An integration's principal, `integration:<origin>#<declarationId>`, keys the one grant ledger beside
  the origins. A grant is a capability kind and its patterns, as a site's is, and `Grant.origin` is an origin or an integration principal.
- **The declaration carries `capabilities`.** `IntegrationBase.capabilities` is the site manifest's own `Capabilities`, unchanged, read
  by the site's own reader with the same refusals and limits. Declaring it grants nothing.
- **Every type but two may declare any kind.** An Account and a Crypto, the two types that hold keys, may declare no network member
  (`net`, with `tcp`, `udp`, `https` and `concurrentSockets`, `fetch` and `web`); the reader refuses it and says why. They keep `secrets` and
  the other kinds. An Account asks for devices and the camera through `hid` and `camera` (the shell's records), so the reader refuses
  `capabilities.devices` and `capabilities.media` on one: each has one way to be asked. An address list and every other type may declare
  network kinds. A library has no grants of its own and declares none.
- **A kind is asked at install, in a site's words.** The install question lists each declared kind as one plain row, with the site
  prompt's words and the one risk table. Accepting registers the principal from the declaration alone and grants each kind over exactly
  the patterns the declaration names; the integration's record holds none of them, and every start registers each installed principal
  again from its installed declaration. An update that widens a kind (a pattern, a quota, a socket count or a curve list beyond the
  accepted ones) asks again, by the subset rule over patterns, and grants nothing before the answer; a narrower declaration applies
  without a question, a kind the declaration drops is revoked, and a change of type forgets the old kinds. The update of an Account or
  a Crypto, the two types that hold keys, asks first in one plain row even when its capabilities are unchanged. Removing the
  integration forgets its grants.
- **The broker checks an integration's call as it checks a site's.** Patterns match resolved addresses; a private or loopback address
  is reached only when a pattern names it; the system-proxy rule, the quota and the socket count apply to the principal as to an origin.
- **A refused lookup answers `denied`, as it answers a site.** One connect path serves a site and an integration, so one answer does: a name
  refused is `denied`, and a name that does not exist is `unreachable`, so an integration holding a wide pattern can tell a name that answers a
  private address from a missing one, as a site can. *Provisional until an integration that listed local names is run against it.*
- **The host keeps what is its own.** One sealed session for each declaration, the dead-port proxy, its own route identity, sockets ended
  when the route or a grant moves, and only its main frame served.
- **`net` is read nowhere.** A declared server is a pattern in `capabilities.net.https.connect` (`tcp.connect` for a plain socket), and every declared
  pattern is required: a server's `why` and `optional` are gone, since a row is one plain question. A declaration that declares no network kind
  reaches nothing, and a host is given `net` only when its declaration declares a socket kind. An optional server of a package is the
  package's own setting.

This amends the grant ADR: what a person accepts is the shell's record (the type grant, codes, background, browser calls, share) *and*
the ledger's capability grants for the kinds the declaration lists. Its rejected alternative "a capability kind per integration type" was
rejected for a ledger of origins asked at use; the ledger now keys an integration too, and a kind is asked once, at install, because an
integration acts for every site and has no page of its own to ask on. This supersedes the hosting ADR's egress bullet (a type of the
egress class reaches the network by a grant of its own, narrowed by `net`) and its "Components are socketless": a component holding a
network kind is given the browser's sockets, as an egress type already is.

## Context

An integration's sockets took a branch of their own before any grant was read: reach was the address class (public unicast only), held by
one blanket grant of the type or by the declared `net` servers. Listening and datagram sockets were refused to a host, every other
capability refused a principal, and a site's grant was keyed by origin. So an integration could not hold what a site holds (a listening
port, a datagram socket, an encrypted secret, a folder), and the two systems had to be kept equal by hand.

## Alternatives considered

- **Extend the egress path.** Add listening, datagram sockets, secrets and files to the branch an integration takes. Rejected: each
  would copy a check a site already passes, and the two copies would drift.
- **A table of the kinds each type may declare.** Rejected by the owner: only an Account and a Crypto are barred, so the rule is "any type
  but those"; a table would encode a guess about each type's needs.
- **Keep "the type that sees secrets has no network" for every type that sees one.** Rejected: it would bar an address list, which holds
  no key. The two types that handle keys and what a key signs are the two that may not reach out, so no code that holds a key can send it anywhere.
- **Refuse kinds that need a person in front of a page** (a file picker, screen capture, a shown page) for a declaration that has none.
  Rejected by the owner: no new limit. Such a kind fails at use, as a site's call does with no surface to answer it.
- **Answer a refused name as one that does not exist, as the egress path does.** Rejected: it is a second answer for one situation.

## Reasoning

A person reads one list of powers, whoever holds them: the site's words, one risk table, one subset rule at update. A fix to a check in
the broker reaches sites and integrations together. The two barred types still have no way out but the codes they use, which is the
property the old rule protected.

## Consequences

- An integration with a network kind and the Background grant acts with no tab open, for every site, while the browser runs; its install
  row says so.
- A site with no local-network grant can use a code whose provider holds a private pattern: a consumed code already counts as reach, and a
  provider holding private or loopback patterns needs its own line in the question. *Provisional; not built with the first rows.*
- Secrets and a folder keyed by a principal are read back by a reinstall of the same declaration, so removal clears both.
- A kind a hidden host cannot answer (a picker, a screen, a shown page) is declared and fails at use.
- An integration's reach is its granted patterns and nothing else: a declaration that listed no `net` once reached any public server and now
  reaches none until it declares a network kind, and the sockets of an Account or a Crypto are refused by the reader.

## Reversibility

- **Cost to reverse:** expensive once integrations declare `capabilities`: it is a member of the contract an integration author writes against.
- **What would make us revisit:** a measured kind an integration needs asked at each use rather than once at install, or an Account or a
  Crypto that needs a network member for something no code can carry.
