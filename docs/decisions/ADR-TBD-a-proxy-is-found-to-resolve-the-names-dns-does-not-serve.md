# ADR-TBD: A proxy is found to resolve the names DNS does not serve, and the core holds no rule for any one domain

- **Status:** proposed
- **Date:** 2026-11-16
- **Type:** architecture / security
- **Decided by:** owner (no domain is named in the core; the domains a proxy resolves are found from what the proxy opens,
  never declared or typed; nothing re-routes a tab; `onion` leaves the reserved list); AI recommendation for the shape below
- **Amends:** the section Onion addresses of `docs/architecture/egress.md` (now the section Domains a proxy is found to resolve) and T89 of
  `docs/architecture/security-model.md`, which said that an onion address is carried by the person's own SOCKS5 tunnel and by nothing else
  (decision d-0744)

## Decision

- **The root zone says which names DNS serves.** The top-level domains the internet's root zone holds are a pinned snapshot
  (`src/protocols/iana-root-zone.json`, refreshed from IANA's list, with its version line), and `rootZoneHolds` answers whether a
  domain is in it. A name under a domain it does not hold is answered by no DNS, whoever asks.
- **The tab's own route decides how a name is looked up, and nothing re-routes a tab.** The built-in engine does what it does on
  the route the tab is on:
  - direct: the internet's DNS looks the name up;
  - the person's own proxy, or a tunnel integration: the name goes to it unresolved, and it looks the name up;
  - Nym: Orivon's own lookup through the mixnet.
  Orivon never tries another route for a name that failed, and never moves a tab to a proxy because of the name.
- **A domain is found for a proxy by what a tab on it opens.** When a tab on the person's own proxy or on a tunnel integration
  opens a name whose top-level domain the root zone does not hold, Orivon records that domain as found for that proxy. Nobody
  types the domain and no integration declares it.
- **A found domain is shown, and kept to its proxy.** Name resolution shows it as a group of its own, with a switch and Forget.
  On every other route a name under it is refused before any lookup, and the sheet that says so points at the tunnel button.
  So an onion address loads in a tab on a Tor proxy (TorSocks), and does not load on Nym or with no proxy.
- **The fence is a handler on every session, and it answers first.** It cancels a request for a name under a found domain, of any page
  scheme and resource type (a WebSocket included), unless the session goes through the domain's carrier: the person's SOCKS5 tunnel for a
  domain found for the proxy, the active tunnel integration for one found for a tunnel integration. A domain switched off is refused on
  every route, its carrier's included. A cancelled main-frame load leaves a sheet over the tab that says why, in one of three kinds: the
  session is not on the proxy the domain was found for, it is not on the tunnel integration it was found for, or the domain is switched
  off. The fence runs between the hold on a session not yet pointed (order -1) and the guard for names the verifier serves (-0.5): a session
  coming up through the carrier is judged by the tunnel it ends up on, and a switched-off domain, which is on the integration path, is refused
  in its own words and not in those of a guard that would answer first. A session whose proxy is being changed is judged once the change ends
  (the wait is bounded), and a route that cannot be told is no carrier's: the fence fails closed.
- **Every other way out refuses such a name unasked.** Nym's provider, Orivon's own requests (unless they leave through the carrier), an
  unrouted app's resolver and a routed app's calls on a route that is not the carrier, an app's third-party `https` and its web context, the
  address checks made before an app is read or a hosted service is called, the question put to the system's proxy script, a page an app shows,
  a tab's icon, the name relay, the bridge, the page reader and a Swarm node's address all refuse it before any lookup. What an app sees is in
  the words of a name that does not resolve, so an app learns nothing of which domains a proxy resolves; the page reader also refuses a proxy
  host under a found domain without looking it up, since the lookup would put the name to DNS. A local IPFS or Swarm node is not told the
  found domains, so a peer that advertises such a name has it looked up by the node's own resolver: an open limit, in T89.
- **The verifier host is told the found domains and refuses them on every road.** The host has no tab and so no route, so main sends it the
  found domains, on or off, with its other name paths (`NamePaths.found`), and its URL fence, its resolvers and `fetch`, its DNS-over-HTTPS
  lookups and its DNSLink and DDOC reads refuse a name under one.
- **The launch refuses the lookup a second time.** Chromium's resolver rules end with `MAP *.<label> ~NOTFOUND`, with and without the root
  dot, for each domain found before the browser started, so a name Chromium would resolve itself reaches no resolver from any session or
  process. It is a second line: the carrier's own tab goes through Orivon's front, which Chromium never resolves for. A domain found after
  the start has no clause until the next start, and the fence covers it meanwhile.
- **Found domains are bounded, and discovery only reads.** A domain has one carrier, the first to open a name under it, and the record
  holds at most 64 domains: a proxy that answers every name could otherwise fill it, and the person forgets entries in Name resolution.
  Discovery reads the response of a main frame only (`onResponseStarted`), skips an answer the front made itself (marked `x-orivon-front`,
  which the front strips from anything it forwards) and a cached one, and asks nothing of where a navigation came from, which would stop a
  domain being found by a link the person clicks.
- **A name no public DNS serves opens over http when typed bare.** A name typed in the address bar with no scheme defaults to http when it is
  under a found domain, or under any top-level domain the root zone does not hold that the name router puts on the engine path and no
  integration answers (the router is read, never a list of domains); a site that serves https redirects there itself. The https upgrade skips
  a found domain (a site under it seldom holds a public certificate, and the proxy that resolves it carries the connection), and a bug report
  keeps only the domain of such an address.
- **The core holds no rule for any one domain.** Nothing in `src/` names `.onion`, `.i2p` or any other domain of this kind.
  `onion` leaves `RESERVED_TOP_LEVEL_DOMAINS`, so a name resolver may claim it like any domain the root zone does not hold. The
  codec names `onion` and `onion3` stay in `src/protocols/resolution/contenthash.ts` and in `src/standards/record-types/unread-codes.json` (the names of the
  contenthash codes no record type reads, which only word an unsupported record): they are ENS's record format, not a rule about a name.
  `check:no-domain-rules` fails the build when `src/` or `test/` names such a domain, those two files excepted.
- **A domain the root zone holds is never found.** `.com` and every other domain DNS serves are never recorded as a proxy's, so a
  proxy cannot take a name DNS answers.

## Context

An onion address (`.onion`) opens through the person's own SOCKS5 proxy (Tor) only because about forty-five files of the core
carry onion rules: they send an onion name to the person's own proxy alone, refuse it on every other route, keep it from the
name resolvers, and open it over http. None of it shows in Name resolution, and none of it can be switched off there. A proxy
or tunnel integration that resolves other names of this kind (`.i2p`, `.loki`) would need a rule in the core for each. The owner
asked for the name-resolution row "Chromium" to be "Orivon", for the proxy to resolve names itself, and for `.onion` to open
through Tor with no code about `.onion` in the core. The proxy already does the work: it is handed the name and opens it, or
fails. What Orivon lacked was a way to learn, from that, which domains are the proxy's.

## Alternatives considered

- **A tunnel integration declares the domains it resolves** (`TunnelIntegration.names`), and "Your proxy" gets a field for them.
  Rejected: it asks the person to know and type a domain the proxy already handles, and it makes every integration author
  restate what the proxy shows by working.
- **A list of such domains in the core** (what the onion rules are today). Rejected: it is a rule for one domain per domain, so
  the core grows with every network of this kind, and the person cannot see or switch it.
- **Hand an unknown domain to each proxy in turn, or move the tab to a proxy that opens it.** Rejected: it re-routes a tab the
  person put on a route, and it sends a name to proxies the person did not choose for that tab.
- **Refuse every name under a domain the root zone lacks, unless a resolver claims it.** Rejected: it breaks the proxy that
  resolves such names, which is what the person set it up for.

## Reasoning

The root zone is a complete and public list of what DNS serves, so "not in it" is a fact about the name and not a guess about
its network. A tab on a proxy that opens a name under such a domain has shown that the proxy resolves it. Recording that is the
whole of the rule, it holds for every domain, and the person's own choice of route stays what decides where a name goes.

## Consequences

- **Accepted risk.** Until a tab on a proxy has opened a name under a special-use domain such as `.onion`, and again after the
  person forgets the domain, a name under it is looked up like any other name on the route the tab is on: the internet's DNS
  or Nym's resolver then hears which name the person asked for, where the onion rules refused it first. The owner accepted this
  on 2026-11-16. T89 is rewritten as this risk, and the sheet that said an onion address opens only through Tor goes with the
  rules that raised it.
- **Found from use.** A domain is found only after a tab on the proxy opened a name under it. A proxy that answers for names
  it should not can be found to hold a domain the root zone lacks; it already hears every name that goes through it, a domain
  DNS serves is never found, and the person sees the domain in Name resolution and can switch it off or forget it.
- **The first visit loads when typed bare.** A name typed with no scheme opens over http, so the first visit to a site the proxy resolves,
  in a tab on that proxy, loads and finds its domain with no `http://` typed. With "Always use secure connections" on, the upgrade does not
  skip a domain not found yet: the first visit is upgraded to https and, where the site serves none, stops at the sheet whose Continue opens it
  over http. A name only the local network answers (`wiki.corp`) typed bare opens over http too.
- **Refused elsewhere, never re-routed.** Once a domain is found, a name under it is refused on every other route before any
  lookup, so neither DNS nor Nym's resolver hears it, and the sheet points at the tunnel button. No tab is moved to the proxy:
  the person puts a tab on it. Removing the proxy, or uninstalling the tunnel integration, forgets its domains.
- The snapshot of the root zone is data to refresh at a release, as the snapshot of IANA's URI schemes is.

## Reversibility

- **Cost to reverse:** moderate. The snapshot, `rootZoneHolds` and the shorter reserved list are small; the packages that find
  and record a proxy's domains, show them in Name resolution and delete the onion rules are the larger part and carry their own
  tests.
- **What would make us revisit:** a domain found for a proxy that does not resolve it (a name that opens through the proxy once
  by chance and fails after), or a person who lost a lookup of a special-use name to DNS or Nym that the onion rules would have
  refused.
