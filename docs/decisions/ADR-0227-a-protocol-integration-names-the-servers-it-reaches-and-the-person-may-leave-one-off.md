# ADR-0227: A protocol integration names the servers it reaches, and the person may leave one off

- **Status:** superseded by [ADR-0253](ADR-0253-an-integration-holds-the-grants-a-site-holds.md): a server an integration reaches is a pattern in `capabilities.net`, every pattern required, so `net`, its optional needs and the egress path it narrowed are gone; it built on [ADR-0224](ADR-0224-an-integration-can-serve-the-pages-of-an-address-scheme.md) (the `protocol` type) and on the optional grants an integration already declares (`background`, `hid`, `uses`)
- **Date:** 2026-11-13
- **Type:** security / architecture
- **Decided by:** owner (a built-in row behaves exactly as an installed one, and EthStorage files are fetched and checked only once the person turns them on); AI recommendation, under the owner's delegation of the shape, for everything below, *provisional* where marked
- **Builds on:** [ADR-0159](ADR-0159-integration-hosting-and-reach-classes.md) (reach classes), [ADR-0171](ADR-0171-background-execution-and-integration-lifetime.md) (an optional grant of an integration)

<!-- Copy into docs/decisions/ with the release's number. -->

## Decision

A `protocol` integration may declare the servers it reaches with sockets of its own, in a new member `net`: a list of needs,
each `{ server, optional?, why }`, the way `uses` lists the codes it calls (`{ code, optional?, why }`).

- `server` is `host:port`: one lower-case host name, never a wildcard or an address, and one port.
- `why` is one line of at most 160 characters.
- `optional: true` says the integration still works without the server.
- A manifest lists at most eight needs; a server is at most 120 characters, so that the id of its grant fits where a grant is named.
- The list may be empty: `net: []` says the protocol connects to no server.

**With no `net`, a protocol keeps the reach of its type; with `net`, it is narrowed to it.** A protocol integration that declares
no `net` reaches what every other type that reaches the network reaches (a network node, data gathering, a tunnel): any
public server the egress rule allows, on the grant of its type. That is what a protocol whose peers cannot be listed
(`hyper://`, `ssb://`) needs, and it is how a protocol behaved before this decision. One that declares `net`, even an empty
list, reaches exactly the servers of the needs it holds, over `https`: the browser dials, verifies the certificate against the
name it was given, and applies the rule every integration's sockets meet (public addresses only, the person's route for the
integration's origin beneath them). A connection to any other host or port, a plain TCP connection and a name lookup are
refused for it, and an empty list holds no server.

**What the person is asked.** Each need is a grant of its own, id `net:<server>`, recorded beside the grant of the type:

- The row of the type says which of the two it is: "connects to any public server on the internet" with no `net`, "connects
  only to the servers named below" with one, "connects to no server" with an empty one.
- A required need is a row marked Required, on from the install.
- Each need gives its `why` under the row as the integration's own words, `<name> says: "<why>"`, and an optional need is a row that starts off, its line leading with `Off until you turn it on.` Accepting the install never turns
  it on.
- On the integration's page in Settings each optional need is a switch, as `background` and a device filter are. Turning
  it on grants the need and turning it off withdraws it.

**What the host does when the switch moves.** `window.orivonIntegration.net` is fixed when a host starts, so a change in
what an integration holds ends its host (its next call starts one with the new reach), and the sockets that no longer
fit end at once. The integration reads the change as it reads a restart: `net` is there, or it is not, and `net.servers` names the servers of
its list that it holds (absent when it lists none), read from the one record the broker's dial check reads, so an integration with two optional
servers can tell which one the person turned on. The list stands for the host's life, because a change of the servers held ends the host.

**An update** that names a server the person did not accept, that makes an optional need required, or that drops the list a
protocol declared (so that it reaches any public server), asks again, as a new code does. A new optional need arrives off. A need the declaration drops loses its grant.
An update from no list to a list narrows the reach from any public server to the ones named, so it asks nothing and is not worded as more
reach; its servers are recorded as an accepted update records them (a required one on, an optional one off).

**Parity.** The browser reads one place for the reach of an integration, the record of what the person accepted, for a row
that ships with the browser as for an installed one. Nothing on that path asks whether a row is built in. The record of a
shipped row holds each optional need off until the person turns it on, and a start of a newer build brings the record up to
the declaration by the merge an accepted update of an installed copy uses, since a browser update is the accepted update of
the shipped row: every new optional need off, a new required need on, an optional need that became required on, a need the
declaration drops gone, and every other switch the person turned kept.

**First user.** `web3://` declares one optional need: EthStorage's server for the files a `web3://` address keeps there
(`rpc.mainnet.ethstorage.io:9545`), each piece checked inside the integration against the hash Ethereum holds. It
is off until the person turns it on, in the shipped row and in a copy installed from a site alike, and the page that says
EthStorage files are off names where to turn it on.

## Context

An integration page reaches the network through `window.orivonIntegration.net`, which the browser gives only to a type of
the egress class that holds its grant. For a protocol the type's grant carried that reach: the whole public internet,
named nowhere in the install question, which says only that the integration serves the pages of its schemes. The browser
that ships `web3://` read EthStorage's server through that reach in an installed copy, with no switch, and could not read it
at all in its own row: the shipped host was started with no sockets, and no switch could turn them on.

Nothing declared a server or let the person leave one off, so two rows of one bundle behaved differently, which the owner's
rule (built-in means only pre-installed) forbids, and the owner's decision for EthStorage (fetch and check, off by default)
had no way to be kept.

## Alternatives considered

- **A setting of the integration's own page.** Lost because a page cannot grant itself sockets, Settings could not show the
  switch among the other grants, and a setting the page keeps is a claim the browser cannot check.
- **No sockets for a protocol that declares no `net`.** Lost because a protocol whose peers cannot be listed in eight exact
  servers (a peer-to-peer one) could then never be installed, against the rule that any integration may serve its own
  `[name]://`; a protocol that can name its servers chooses the narrower reach by declaring them.
- **Keep the type's grant as the reach and add an `optional` flag to it.** Lost because the grant would still carry the
  whole internet: "off" could never be kept for a server the grant already reaches.
- **A list of `https.connect` patterns, as a site's manifest declares.** Lost for now because a pattern may be `*:*`, and a
  prompt must then say "any computer on the internet"; a protocol that needs a wildcard (a client that reaches any server on
  one port) can be allowed later by loosening the reader, and an older browser skips an entry it cannot read, so it fails
  closed.
- **A second member for optional needs.** Lost because `uses` already marks a need optional and gives it a `why`; a second
  mechanism would have two places for the same decision.
- **`net` on every integration.** Lost because a logic type reaches no network by design, and a network node, a data source
  and a tunnel hold the type's own reach, so a declared server would narrow nothing for them.
- **Turn the host's network on live, without restarting it.** Lost because the page's `net` and its routed `fetch` are
  installed once, before any page script runs, so a host must start to hold them; a restart costs the mounts a page open at
  that moment was reading, which the page reloads.

## Reasoning

**One mechanism for an optional need.** `uses` already says "optional, and why". `net` says it for a server, the grant record
already keeps an item per optional grant and an `on` flag, and Settings already draws a switch for each. The change adds a
kind of grant, not a new way of granting.

**Least reach for the code the person did not write, where the code can say it.** A protocol serves pages of a scheme from
code the browser cannot check. Naming its servers makes the question say where it can send what it learns (the names and
paths of the addresses opened through it), and makes "off" mean off; a protocol that cannot name them says so in the same
question, in the words of its type's row, and gets what every other egress type gets.

**Why `https` and exact names.** `connectSecure` binds the connection to the name by the certificate, so a named server is
checked where a pattern over addresses could not be; refusing wildcards and literals keeps the question short and honest.

## Consequences

- `src/contracts/integrations.ts` gains `IntegrationNet` and `ProtocolIntegration.net`. An app or integration written for
  the contract sees a new optional field; a browser that predates it skips an entry carrying it.
- A protocol integration's reach is its `net` when it declares one, and the reach of its type when it does not, so a
  protocol with no `net` behaves as it did before and the other egress types are unchanged. `egressReach` is the one
  function that says which, read by the broker, the host start and the check that a change moved the reach.
- The broker's net path for an integration learns a set of servers a caller is held to (`IntegrationEgress.servers`), and
  refuses everything else for that caller.
- A change of the switch ends the integration's host, and the handle of the scheme's claim names the reach the host holds, so the verifier
  drops the names it mounted through the old host and mounts them anew at the next load; a page being served at that moment reads
  "reload the page" once.
- The ethstorage server is one constant of the `web3://` integration, with no setting for another.

## Reversibility

- **Cost to reverse:** moderate. The field is a contract integrations are written against, but it is new and optional; the
  broker restriction and the record items are internal.
- **What would make us revisit:**
  - a protocol that needs a wildcard host or a range of ports (loosen the reader);
  - a second type that needs a declared server (move `net` to the shared members and read it there);
  - a host that must gain or lose `net` with no restart (a live surface, with the cost of every page the host serves seeing it).
