# ADR-TBD: A protocol integration names the web gateways a copied link of its addresses uses

- **Status:** provisional
- **Date:** 2026-12-10
- **Type:** architecture
- **Decided by:** owner's ruling (nothing hardcoded in core: values come from what integrations declare); AI recommendation for the member below, *provisional*: the owner's call is whether a link host rides on the `NameGateway` shape or has a shape of its own
- **Builds on:** [ADR-TBD](ADR-TBD-an-integration-can-serve-the-pages-of-an-address-scheme.md) (the `protocol` type), [ADR-TBD](ADR-TBD-every-built-in-service-is-an-integration-and-core-holds-none.md) (core holds no service)

<!-- Copy into docs/decisions/ with the release's number. -->

## Decision

`ProtocolIntegration` gains `gateways?: readonly NameGateway[]` (`src/contracts/integration-protocols.ts`, the type in `src/contracts/name-gateways.ts`): the hosts any browser opens
an address of one of its `schemes` at, as `<name>.<host>`, each with `namespace` `<scheme>:` for one of its schemes. At most 4, in the order a link should prefer them, each host
once. A link copied from an address of that scheme is written with the first; a scheme with none has no such link. Declaring one grants nothing and opens nothing in Orivon: the
host is held to a resolver gateway's rules (two labels or more, no public suffix, not equal to, under or over a host another installed integration declares or the browser lists
itself), the install asks nothing about it, and an address under it is never opened as the name.

The contracts text of `orivon.trust.websiteScore` and `<orivon-mark>` (`src/contracts/trust.ts`, `src/contracts/mark.ts`) says what their readers read: `https://<name>`, a bare
`<name>`, or an address of a scheme an installed protocol integration serves whose integration names, as its `identity`, the record type of what its addresses serve and whose
address names that content outright (`ipfs://<cid>`, `bzz://<reference>` are examples). A name written in a spelling the integration does not use is read as the integration
spells it.

## Context

The link a person copies for an address of a scheme is written for a person whose browser may not be Orivon, so it must be a web address. Core wrote it from a table of two hosts
in its own code, one per scheme of one service. That is a service in core, and a scheme another integration serves had no link at all. The two readers named above read two
schemes by name in their contracts text, although the browser reads any scheme whose claim has an `identity`.

## Alternatives considered

- **Give a protocol the resolver's gateways with their whole meaning**, so an address under the host opens in Orivon as the address. It would put a second rule in the path that
  opens web addresses, needs the install question and a grant the person has to read, and takes `https://<name>.<host>/` away from the web: a person who types such a link wants the
  page the gateway serves, as today. A link-only host needs none of that.
- **A second type for link hosts**, with the same two members. One more shape to read, to keep in step with the manifest parity check and to document, for no difference in what
  is stored.
- **A table in core, as before.** Rule 25: core names no integration, and a scheme added later would need a release of the browser.
- **No web link for an address of a scheme.** The link copied would be of the scheme itself, which a browser without the integration cannot open.

## Reasoning

The member only chooses a host for text the person copies. It adds no power: it opens nothing, grants nothing and reaches no server, and the host rules are the ones a resolver's
gateway already passes. The `NameGateway` type already says what is needed (a host and the namespace it stands for), so one reader and one parity row serve both declarations.

## Consequences

- A contracts member: it goes to the public repository as its own change first, with a line under "Changed for apps", and the SDK that copies `src/contracts` is synced. A browser
  that does not know the member skips the integration that declares it, as it skips any unknown member.
- Until the loader reads the member, the manifest parity guard lists it as deferred; the lane that reads it removes that entry.
- A link host is the integration's choice of where a person sends others. It already chooses what its scheme's pages show, and the copy menu claims nothing about what the host checks.
- An integration that declares none has no web link for its addresses.

## Reversibility

- **Cost to reverse:** moderate. An integration that declares the member would be skipped by a browser that no longer knows it, so it would need a notice before it goes.
- **What would make us revisit:** a gateway host an integration would like to see opened in Orivon too (that is a resolver's gateway, which asks the person), or a link written for
  something other than a name that is one label.
