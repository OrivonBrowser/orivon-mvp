# ADR-TBD: A proxy is found to resolve the names DNS does not serve, and the core holds no rule for any one domain

- **Status:** proposed
- **Date:** 2026-11-16
- **Type:** architecture / security
- **Decided by:** owner (no domain is named in the core; the domains a proxy resolves are found from what the proxy opens, never
  declared or typed; `onion` leaves the reserved list); AI recommendation for the shape below
- **Amends:** the section Onion addresses of `docs/architecture/egress.md` and T89 of `docs/architecture/security-model.md`, which
  say that an onion address is carried by the person's own SOCKS5 tunnel and by nothing else (decision d-0744)

## Decision

- **The root zone says which names DNS serves.** The top-level domains the internet's root zone holds are a pinned snapshot
  (`src/protocols/iana-root-zone.json`, refreshed from IANA's list, with its version line), and `rootZoneHolds` answers whether
  a domain is in it. A name under a domain it does not hold is answered by no DNS, whoever asks.
- **A proxy is found to resolve such a name.** When a name under a domain the root zone does not hold is answered by no name
  resolver either, the built-in engine hands it, unresolved, to the person's own proxy or to an installed tunnel integration,
  the way it hands every name on such a route. If that opens it, Orivon records the domain as that proxy's. From then on a name
  under the domain goes only through that proxy, and Name resolution shows the domain as a group of its own, found
  automatically. Nobody types the domain and no integration declares it.
- **The core holds no rule for any one domain.** Nothing in `src/` names `.onion`, `.i2p` or any other domain of this kind. `onion`
  leaves `RESERVED_TOP_LEVEL_DOMAINS`, so a name resolver may claim it like any domain the root zone does not hold. The codec
  names `onion` and `onion3` in `src/protocols/ens/contenthash.ts` stay: they are ENS's record format, not a rule about a name.
- **A domain the root zone holds is never found.** `.com` and every other domain DNS serves are never recorded as a proxy's, so a
  proxy cannot take a name DNS answers.

## Context

An onion address (`.onion`) opens through the person's own SOCKS5 proxy (Tor) only because about forty-five files of the core
carry onion rules: they send an onion name to the person's own proxy alone, refuse it on every other route, keep it from the
name resolvers, and open it over http. None of it shows in Name resolution, and none of it can be switched off there. A proxy
or tunnel integration that resolves other names of this kind (`.i2p`, `.loki`) would need a rule in the core for each. The owner
asked for the name-resolution row "Chromium" to be "Orivon", for the proxy to be able to resolve names itself, and for
`.onion` to open through Tor with no code about `.onion` in the core. The proxy already does the work: it is handed the name
and opens it, or fails. What Orivon lacked was a way to learn, from that, which domains are the proxy's.

## Alternatives considered

- **A tunnel integration declares the domains it resolves** (`TunnelIntegration.names`), and "Your proxy" gets a field for them.
  Rejected: it asks the person to know and type a domain the proxy already handles, and it makes every integration author
  restate what the proxy shows by working.
- **A list of such domains in the core** (what the onion rules are today). Rejected: it is a rule for one domain per domain, so
  the core grows with every network of this kind, and the person cannot see or switch it.
- **Refuse every name under a domain the root zone lacks, unless a resolver claims it.** Rejected: it breaks the proxy that
  resolves such names, which is what the person set it up for.

## Reasoning

The root zone is a complete and public list of what DNS serves, so "not in it" is a fact about the name and not a guess about
its network. A proxy that opens a name under such a domain has shown that it resolves it. Recording that is the whole of the
rule, and it holds for every domain, so no domain needs naming in the core.

## Consequences

- **Accepted risk.** With no proxy or tunnel that opens a name under a special-use domain such as `.onion`, the name is looked up
  like any other name on the site's route: the internet's DNS, Nym's resolver or the system's proxy then hears which name the
  person asked for, where the onion rules refused it first. The owner accepted this on 2026-11-16. T89 is rewritten as this
  risk, and the sheet that said an onion address opens only through Tor goes with the rules that raised it.
- **Learned from success.** A domain is the proxy's only after the proxy has opened a name under it. Before that the name goes
  where the site's route sends any name. A proxy that answers for names it should not can take a domain the root zone lacks;
  it already hears every name that goes through it, and a domain DNS serves is never taken.
- **No fallback.** Once a domain is a proxy's, a name under it opens only through that proxy: if the proxy is off or removed,
  it opens nowhere, and Name resolution says so; it is never sent to DNS.
- The snapshot of the root zone is data to refresh at a release, as the snapshot of IANA's URI schemes is.

## Reversibility

- **Cost to reverse:** moderate. The snapshot, `rootZoneHolds` and the shorter reserved list are small; the packages that find and
  record a proxy's domains, and delete the onion rules, are the larger part and carry their own tests.
- **What would make us revisit:** a proxy found to take a domain it does not resolve (a name that opens through it by chance and
  fails after), or a person who lost a lookup of a special-use name to DNS that the onion rules would have refused.
