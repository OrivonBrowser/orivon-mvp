# ADR-0260: A network node may declare that it answers only a call that serves a tunnel

- **Status:** provisional
- **Date:** 2026-12-07
- **Type:** security / architecture
- **Decided by:** AI recommendation, *provisional*: the owner's call is whether this one declared member carries the rule or another shape does
- **Builds on:** [ADR-0224](ADR-0224-an-integration-can-serve-the-pages-of-an-address-scheme.md) (an integration's instance on a tunnel answers a website that has one)

<!-- Copy into docs/decisions/ with the release's number. -->

## Decision

`NetworkNodeIntegration` gains `tunnelOnly?: true` (`src/contracts/integrations.ts`): the node answers only a call that serves a tunnel (a website or app whose
profile is a tunnel, or a tab the person set to one), by its instance on that tunnel. `true` is the only accepted value. The browser refuses a call that serves no tunnel
to a node that says it before the node's host is asked or started, as `unavailable`, so the router's walk goes on to the next provider (`checkFor`,
`src/main/standards/hosted-providers.ts`). Nothing else changes for the node: a call that serves a tunnel is answered as any node's is, by its instance on the route, and
a call that serves two tunnels or an app the person routed is refused as it is for every node.

## Context

A node that listens on a port of this computer has one route and no instance on another, so a tab on a tunnel cannot be answered by it. The IPFS package's node is one, and
a tab on a tunnel still has to read IPFS content, from the public gateways, over that tunnel and checked against its content id. The package ships a second
`network-node` for that read: a page with no listener, which reads the gateways and is asked only for a call in a tunnel. If it were asked for a call that serves no
tunnel, its own host would read the gateways from this computer's address, which is what the person's node exists to avoid.

## Alternatives considered

- **The reader's own page refuses a call that names no tunnel.** The page cannot tell: the call's context carries no route (`IntegrationCallContext`,
  `src/contracts/integration-host.ts`), on purpose, since an integration is not told how the browser carries a call. Giving it one widens the contract for every
  integration and tells each whether the person is on a tunnel. And the refusal would then rest on the page's own code, with its host already started and its gateway
  connect patterns open from this computer's address: a fault or an update of the page is a direct read. A refusal before the host starts holds whatever the page does.
- **Infer it from what a node declares** (no listener, no `local`, `https` connect patterns only). A node of that shape (a light client reading servers) is asked off a
  tunnel on purpose, so the inference would take it out of walks it belongs in, silently.
- **A rule on the package or the id in the browser's code.** Rule 25: the core names no integration.
- **A provider the package adds in the main process, which forwards to the instance.** It needs the main process's way to start an instance on a route, a larger
  boundary than one literal, and the package would hold what the router already holds.

## Reasoning

The member can only take the node out of a walk. It adds no power: the node is asked for fewer calls than the same declaration without it, never for one it
could not be asked otherwise, and the walk continues past it, so no other provider loses a call to it. It says to the browser, not to the integration, what the node is for,
and the browser enforces it at one place with a unit that fails without it.

## Consequences

- A contracts member: it goes to the public repository as its own change first, with a line under "Changed for apps", and the SDK that copies `src/contracts` is synced.
- An installed node may declare it. What it changes for another site or tab is nothing beyond its place in the person's order: it is skipped for a call that serves no
  tunnel and asked, as any node is, for one that serves a tunnel. The words the page gets for a call nobody answers are the router's own ("no provider can answer this
  call now") and name no tunnel; the line in the log names the integration and no site.
- The package's second node is a row in Nodes; the person may turn it off, and then a tab on a tunnel reads IPFS from no gateway. It also follows the person's gateways row of
  "Load sites from": it is On only while that row is On, and Off while it is Off or on Ask, since a site's code has no page to ask on and a gateway learns which content
  is read even through the tunnel. A row the person turned Off in Nodes stays Off, and the row goes back to the state it was in when the gateways row is On again.
  *Provisional:* an Ask counts as Off.
- An update adds no declaration to an installed package: the update path works on the integrations a profile holds, and a declaration the new version adds is offered by
  Add from a site, with the question any added integration has. A profile that held the package before this one has no such row until then, and a tab on a tunnel reads
  IPFS from no gateway.

## Reversibility

- **Cost to reverse:** moderate. An app that declares it would have to change before the member goes.
- **What would make us revisit:** a second place that needs "only on a tunnel" which a route in the call context would serve better.
