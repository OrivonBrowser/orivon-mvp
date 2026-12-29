# ADR-0263: A protocol integration names the web gateways a copied link of its addresses uses

- **Status:** provisional
- **Date:** 2026-12-10
- **Type:** architecture
- **Decided by:** owner's ruling (nothing hardcoded in core: values come from what integrations declare); AI recommendation for the member below, *provisional*: the owner's call is whether a link host rides on the `NameGateway` shape or has a shape of its own (the member `linkGateways` would show the difference at every reader)
- **Builds on:** [ADR-0224](ADR-0224-an-integration-can-serve-the-pages-of-an-address-scheme.md) (the `protocol` type), [ADR-0252](ADR-0252-every-built-in-service-is-an-integration-and-core-holds-none.md) (core holds no service)
- **Amends:** [ADR-0058](ADR-0058-a-page-asks-the-chosen-web3-score-provider-through-a-declared-grant.md) and [ADR-0210](ADR-0210-a-web3site-places-a-web3-mark-the-browser-draws.md) (the addresses `websiteScore` and `<orivon-mark of>` read: any scheme whose integration names the record type of what its addresses serve, not two schemes by name)

<!-- Copy into docs/decisions/ with the release's number. -->

## Decision

**The link hosts.** `ProtocolIntegration` gains `gateways?: readonly NameGateway[]` (`src/contracts/integration-protocols.ts`, the type in `src/contracts/name-gateways.ts`): the web hosts
any browser opens an address of one of its `schemes` at, each with `namespace` `<scheme>:` for one of its schemes. At most 4, in the order a link should prefer them, each host once.
They write links and nothing else:

- A link copied from `<scheme>://<label>/<path>` is `https://<label>.<host>/<path>`, written with the first host of the integration in use for the scheme (its row on and not
  revoked; an idle or off integration's hosts write no link), and only for a name that is one lower-case DNS label of at most 63 characters. Any other name, and a scheme with none,
  has no such link.
- Declaring one grants nothing and opens nothing in Orivon: an address under the host is never opened as the name, the browser never fetches from the host, the member adds nothing
  to what the integration may reach, and the install asks nothing about it.
- It claims nothing: it refuses no other integration's install, and two protocol integrations may list the same host. A host is refused when it is equal to, under
  or over a host a name resolver or the browser lists as a gateway, or under a top-level domain a name resolver serves (so a copied link never opens as a name in Orivon, a
  different name than the content copied), or when it is not a name by the one name rule (`nameRefusal`), which refuses every reserved top-level domain: `.orivon`, `.localhost`,
  `.local`, `.internal` and the rest, which only Orivon or the reader's own computer or network answers (a shared link would point its recipient at their own computer). Any other
  host is the integration's choice, a public suffix included: the IPFS package's own link hosts are public suffixes of the private section.
- The two holders of the type read it apart. For a resolver, `<labels>.<host>` stands for the name `<labels><namespace>` and opens as it; for a protocol, `<label>.<host>` is only
  where a link to `<scheme>://<label>` points, and is never read back.

**The addresses the score readers read.** The contracts text of `orivon.trust.websiteScore` and `<orivon-mark>` (`src/contracts/trust.ts`, `src/contracts/mark.ts`) says what their readers
read: `https://<name>`, a bare `<name>`, or an address of a scheme whose protocol integration in use names, as its `identity`, the record type of what its addresses serve, and whose
address names that content outright (the name, less a leading `0x`, is an identifier of that record type in a form the record fixes; `ipfs://<cid>` and `bzz://<reference>` are
examples). The name in such an address is read as its integration spells it: another spelling of the same content is answered only when the integration answers it within its
deadline, and a scheme held to one site's pages is read only for that site. Where there is no answer, the address names nothing.

## Context

The link a person copies for an address of a scheme is written for a person whose browser may not be Orivon, so it must be a web address. Core wrote it from a table of two hosts
in its own code, one per scheme of one service. That is a service in core, and a scheme another integration serves had no link at all.

The shield already reads any scheme whose claim has an `identity`. The two score readers do not: in this build they still read two schemes by a pattern of their own, and the
contracts text names the rule they read once they read the claims, so a release carries the text and the reading together.

## Alternatives considered

- **Give a protocol the resolver's gateways with their whole meaning**, so an address under the host opens in Orivon as the address. It would put a second rule in the path that
  opens web addresses, needs the install question and a grant the person has to read, and takes `https://<name>.<host>/` away from the web: a person who types such a link wants the
  page the gateway serves, as today. A link-only host needs none of that.
- **Hold a link host to the resolver's claim rule** (not equal to, under or over any host another installed integration declares). A protocol integration could then take any host
  with no question, and a resolver installed later would be refused its own gateway; a second implementation of a scheme could not list the public gateway the first lists. A link host
  claims nothing, so it is held only against the hosts that open as names.
- **Refuse a link host that is a public suffix**, as a resolver's gateway is. A resolver's gateway opens every address under it as a name, so a suffix would make every site under it a
  gateway; a link host opens nothing and is never read back, so the suffix list says nothing about a link, and an integration that adds support for a protocol may point its links
  at whatever host serves it. The IPFS package's own link hosts are public suffixes of the list's private section.
- **A second type for link hosts**, with the same two members. One more shape to read, to keep in step with the manifest parity check and to document. It would show at every
  reader that `namespace` is a `<scheme>:` here and a top-level domain there, with a different join and a one-label rule on the name; the reuse trades that for one reader and one parity
  row, and states the difference in the contract of each holder. This is the open call above: a differently named member costs a name in a contract no app has used yet.
- **A table in core, as before.** Rule 25: core names no integration, and a scheme added later would need a release of the browser.
- **No web link for an address of a scheme.** The link copied would be of the scheme itself, which a browser without the integration cannot open.
- **Keep naming two schemes in the score contracts.** Each scheme an integration adds would then need a contracts change, which costs every app written against them, and the text
  would hold a second list beside the claims the browser reads.

## Reasoning

The member only chooses a host for text the person copies. It adds no power: it opens nothing, grants nothing and reaches no server. The one-label rule keeps a name a page chooses
(`web3://evil.example#x`) from becoming a link on another host, and the refusals keep a link that opens in any browser from opening only in Orivon (under a namespace a resolver serves, or at another
scheme's page) or on the reader's own computer or network (a reserved top-level domain). The `NameGateway` type says what is needed (a host and the namespace it stands for), so one reader and one parity row serve both
declarations.

## Consequences

- A contracts member: it goes to the public repository as its own change first, with a line under "Changed for apps", and the SDK that copies `src/contracts` is synced. A browser
  that does not know the member skips the integration that declares it, as it skips any unknown member.
- The loader reads a protocol's `namespace` as `<scheme>:` of one of its schemes, apart from a resolver's; the install and the write of a link check the label and the host as above.
  The manifest parity guard holds the member to the loader's list, and the install check for link hosts is its own (a resolver's claims are never read from a protocol's list, so a link host refuses no other install).
- A link host is the integration's choice of where a person sends others. It already chooses what its scheme's pages show, and the copy menu claims nothing about what the host checks.
- An integration that declares none, or is not the one in use for its scheme, has no web link for its addresses.
- The score readers answer a non-canonical spelling only when the integration in use answers it in time, so the same content can read `level: null` at one spelling and a level at the other.

## Reversibility

- **Cost to reverse:** moderate. An integration that declares the member would be skipped by a browser that no longer knows it, so it would need a notice before it goes.
- **What would make us revisit:** a gateway host an integration would like to see opened in Orivon too (that is a resolver's gateway, which asks the person), a link written for
  something other than a name that is one label, or the owner choosing a member of its own for link hosts.
