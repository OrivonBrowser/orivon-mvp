# ADR-0225: Every host is decided by the Orivon Name Resolver while the browser runs: the integration path or the built-in engine

- **Status:** accepted; built in steps (see Consequences). Supersedes [ADR-0220](ADR-0220-live-namespaces.md) (the namespaces Chromium maps at launch). Amends [ADR-0030](ADR-0030-a-eth-name-is-an-origin-served-by-a-verifier.md) (how a `.eth` name reaches the verifier), [ADR-0107](ADR-0107-the-systems-proxy-settings-are-copied-into-orivons-sessions-with-the-names-the-verifier-serves-left-out-and-polled-for-changes.md) and [ADR-0112](ADR-0112-behind-the-systems-proxy-a-switch-that-is-off-by-default-has-orivon-look-each-site-name-up-through-that-proxy-and-ask-it-for-the-address.md) (what a session's proxy setting carries)
- **Date:** 2026-11-12
- **Type:** architecture / security
- **Decided by:** owner (top-level domains added while the browser runs and without limit, independent of what Chromium reads at launch; the same path for a pre-installed integration as for an installed one; two paths, the integration's and the built-in engine's, with Chromium shown as a row the person orders; the browser working whatever proxy the computer uses, by copying the computer's setting, carrying the traffic itself only where it cannot, and finding an automatically discovered proxy script itself); AI recommendation for the mechanism
- **Builds on:** [ADR-0038](ADR-0038-an-address-scheme-is-shown-as-itself-and-served-over-https.md) (a name is served at its own origin)

## Decision

**One decision for every host.** Orivon decides, for every host a session is about to reach, which of two paths it takes:

- **The integration path.** The host's top-level domain has an integration row above the built-in engine's row in its group
  of name resolvers. Orivon asks those integrations, in the person's order, and the first that answers decides:
  - content (an IPFS, Swarm or other record) is served by the verifier, at the name's own origin;
  - an address is connected to, with the site's own certificate checked as for any site;
  - no answer moves to the next row. When that row is the built-in engine, the name takes the engine's path.
- **The built-in engine path.** Every other host. Chromium does what it does in any browser: this computer's DNS or the
  Secure DNS setting, through whatever proxy the computer or the person's route sets. Orivon adds nothing to it.

The decision is live: installing, removing, reordering or switching a name resolver changes it for the next request, with no
restart. No top-level domain is decided at launch, and none is special. A resolver that comes with the browser takes the same
path as one the person installs: built in means pre-installed, nothing more. `.orivon`, the suffix protocol addresses are
served under, is on the integration path for the whole run.

**How Chromium is told.** Chromium asks a session's proxy setting before it looks any host up, for every request a page or
the browser makes, and that setting can change while it runs. So every web session gets a setting Orivon composes:

- hosts on the integration path go to a front on `127.0.0.1` with a secret of its own;
- every other host gets the answer the computer's own proxy setting gives.

Each route has its own front, because a front cannot tell which session a connection came from:

- one front for the sessions that follow the computer;
- each tunnel's own front;
- the name relay's front.

Each front carries an integration-path host as the integration answers:

- content is spliced to the verifier's listener of the front's route (one for the own road, one for each tunnel), which is how the verifier knows a request's route;
- an address is dialled through that route, after the same public-address checks as a DNS answer;
- a name that falls through to the engine is dialled by name through that route.

**Any proxy the computer uses.** The setting a session gets copies the computer's proxy setting, as the system-proxy mirror
already reads it, with the integration-path hosts answered first:

- a manual proxy is copied as a script rather than as a fixed list, because a fixed list cannot send some hosts elsewhere;
- a proxy script the computer names is wrapped;
- a proxy script the computer finds by itself is found by Orivon the same way: the DHCP answer, the `wpad` name in DNS, and
  the macOS discovery setting.

Every copy is accepted only while Chromium's own answers, asked of a session that follows the computer, agree with it. Where
nothing can be copied, or Chromium disagrees, the session sends every host to its front. The front asks that reference
session which proxy the computer names for the address, and connects that way: the **bridge**.

A bridge whose proxy asks for a sign-in cannot carry ordinary traffic, because Orivon passes no proxy sign-in of its own. That
session returns to the computer's own setting, so ordinary sites keep working, and a host on the integration path is refused
with a page that says why. The bridge is tried again for that setting after ten minutes (*provisional*), since a proxy that
remembers its client once the person has signed in through a tab then carries it. A retry puts every session on the bridge until
the first 407 sends them back, so every load that starts on the bridge in that window fails, and the sheet over it says why. A proxy
whose challenge is NTLM or Negotiate authenticates each connection and remembers no client, so no retry can pass it: it is never
retried, and the setting stays on the computer's own handling for as long as the computer's setting stays the same, which is the run
unless the person changes it.

**The per-host decision is what the rest of the browser reads.** The certificate check accepts only this run's certificate for
a host whose content the verifier serves, and Chromium's own verdict for an address or engine host. The check is keyed by
session and host. The verifier host's URL fence, the tab guards, the reach path that dials from main and every lookup that
does not pass through a session's proxy setting (`resolveHost`, the broker's sockets) ask the same table before they act. A
request a new session makes is held until that session's first setting is applied.

## Context

Chromium hands a name to the verifier through `--host-resolver-rules`, which it reads once, when the browser starts. The
launch therefore had to map every top-level domain a resolver might serve: `.eth`, the shared suffix, the release's list of
known namespaces and every resolver installed by then. A namespace installed later waited for a restart, held so that it
leaked nowhere meanwhile. Behind a proxy the computer finds by itself, the names did not open at all.

The owner asked for top-level domains that integrations add while the browser runs, without limit, decided by the browser,
working whatever proxy the computer uses. Built-in and installed resolvers must take one path, and Chromium must be shown as
the engine every other name falls back to, a row an integration can be placed above. Protocol schemes are already live
because Chromium never sees them: each is served under the one suffix mapped at launch. A domain must keep its own origin, so
it has no such suffix, and the decision has to be made where Chromium asks about every host.

## Alternatives considered

- **Keep the launch map, with a curated list of known namespaces.** Rejected by the owner: a namespace outside the list waits
  for a restart, and the list makes some top-level domains special.
- **Map everything at launch with a catch-all rule and route on this computer.** It sends every name outside ICANN's list
  (`.lan`, `.corp`, OpenNIC) through Orivon, needs ICANN's list in a command-line switch, and does nothing behind a proxy,
  which is asked first.
- **Carry every request of every session through Orivon's front (the bridge for everyone).** One mechanism, no setting to
  copy. Rejected as the default:
  - every byte of every site passes through the main process;
  - Chromium uses HTTP/3 only toward a site it reaches directly;
  - Chromium allows 32 connections to one proxy for the whole browser;
  - a proxy that asks for a sign-in stops every site;
  - Chromium's protection of the local network cannot see the address behind a proxy.

  It is kept as the fallback where nothing can be copied.
- **Serve names under `.orivon`, as protocol addresses are.** Changes every name's origin, against ADR-0038.
- **Resolve through a DNS-over-HTTPS server of Orivon's own.** A DNS answer cannot carry the verifier's port, and Orivon would
  answer every lookup of the browser.
- **Restart Chromium's network service to load new rules.** It drops the certificate check and secure DNS in every session,
  ends logins held in session cookies and private windows, and hangs requests in flight.
- **A name that no integration answers goes to DNS only when its top-level domain is ICANN's.** Rejected for parity: the
  person's order decides, and switching the engine row off in a group keeps that group's names off DNS.

## Reasoning

A session's proxy setting is the one decision Chromium takes for every host, before any lookup, that a running browser can
change. Composing it per session keeps the engine path entirely Chromium's, so ordinary sites keep HTTP/3, the proxy's own
sign-in and the local-network checks. The integration path is the only traffic Orivon carries. Copying the computer's setting
reuses the mirror's readers and keeps Chromium as the judge of what the computer means, since every copy is checked against a
session that follows the computer. Discovery and the bridge cover what cannot be read, so a proxy, a tunnel or the relay
changes how a host is reached, never which path it takes.

## Consequences

- No restart is ever needed for a name resolver. Nothing about name resolution is mapped at launch. The launch keeps only
  rules that refuse: `.onion` and malformed spellings, and the developer's own names in a test build.
- The bytes of a page the verifier serves pass through main's front, as a relayed session's already do. Measured on one
  Linux machine of 8 cores with a 20 MB page of 200 files served on loopback, against the same page with no front: main's
  CPU for the load rises by 12% (about 4 ms per MB of page: 0.72 to 0.81 s for one tab, 1.23 to 1.38 s for two), and the
  load time moves by +4% for one tab and -3% for two, inside the spread between runs (about 1.0 s and 1.7 s). Main's
  event-loop delay does not move: p99 reads 20 to 27 ms and the maximum 30 to 41 ms during such a load with the front and
  without it, against 11 ms idle, and the two readings differ by less than their spread between runs. A page carried through
  a tunnel's route front as well costs 41% more CPU than the same page without the tunnel (about 15 ms per MB of page) and 9
  to 12% more load time, with p99 at 18 to 23 ms. The bound is *provisional*: when the front's own share of main's p99
  event-loop delay during a load passes 20 ms, the verifier host takes the connection itself for a group whose engine row is
  off, where no name can fall through. A measurement on Windows and macOS settles it.
- About two seconds after the computer's proxy changes, a session may still carry its old copy, as ADR-0107 already accepts;
  hosts on the integration path never reach the computer's proxy or DNS meanwhile.
- A bridged session gives up HTTP/3 and passes every connection through main. A bridge behind a proxy that asks for a sign-in
  refuses integration-path hosts while ordinary sites keep working.
- A lookup a page's WebRTC makes for a STUN or TURN server is made by Chromium's network context outside the proxy setting, so a
  page that names such a server under an integration's domain makes the computer's resolver see that name. It stays a named
  residual (*provisional*): the page's author chose the name, as on any page, and the lookup tells the resolver no more than the
  page's own requests tell its server. Closing it has a known cost: `disable_non_proxied_udp` on the pages the verifier serves
  would stop their lookups and, with them, the peer-to-peer media of a Web3site, because the only road left for WebRTC would be TCP
  through the proxy setting, and the front carries ports 443 and 80 alone, so only a relay on one of those two ports would
  remain. What would settle it is the owner's call between that media and the lookup; it is not taken (measured in
  `test/integrations/e2e-integration-path-webrtc.test.ts`; the security model's row on STUN names has the rest).
- A name a resolver answers with an address is dialled over the computer's own road, so the computer's proxy, where there is one,
  sees the address it is asked to connect to and, in the TLS server name or the `Host` header, the name. A proxy that logs either
  learns the name on every visit; a tunnel keeps it out. Refusing such an answer behind a proxy would close it at the cost of every
  address-answered name behind a proxy, and stays *provisional* until a person says they would rather have the refusal. What would settle it is the owner's call on how that person would ask for it:
  a Settings switch, off by default, that refuses an address answer whose road is a proxy, or the refusal as the default, which closes every such name behind a proxy.
- A name the chain releases to the engine, in a group whose resolver sits above the engine (the group of every other name, or a delegated domain such as `.com`), is dialled by a front, which cannot apply Chromium's
  rules for the local network. It dials only public addresses, so a name that resolves only to a private address (a split-horizon name of a company's network under a public domain) is refused
  where the engine path would open it. *Provisional boundary of this build.* What would settle it is the owner's call on whether a name the chain sends to the engine may reach the local network.
- The decision of a host is recorded once a dial has resolved, and when the opener hands out a connection of another kind for a host, it ends the connections it handed out for that host under
  the first, since the partition stamp reads the decision for every request and a connection kept open under the old kind would carry the new kind's marks to a server the old kind reached.
  Only the opener's own connections end, and never the one that triggered it: Electron cannot close one host's connections, and closing a route's all would abort the navigation in flight. A name is handed to the verifier as "Nothing here" only
  when the road it was dialled on says there is no such name, and every other failure to reach it is `502` (`403` for an answer of private addresses) with nothing recorded and no connection of the host ended.
  On the direct road that is Chromium's resolver (`ERR_NAME_NOT_RESOLVED` or an empty answer); through the computer's proxy a name goes by name and no failure of the proxy is "no such name"; the relay's lookup says it
  for NXDOMAIN alone; through a tunnel it is the one SOCKS5 reply "host unreachable", and a refused connection, a timeout, a rule and a circuit fault are `502`. *Provisional boundary of this build:* "host unreachable" is
  the reply Tor gives for any lookup that failed, so a SOCKS5 tunnel of the person's own can hand over a name whose lookup failed; Nym's tunnel gives it for a missing name alone, and a tunnel integration's bridge cannot say
  that a name is missing, so a name of the engine through one ends in `502`. A reply that tells them apart settles it.
- The first request of a session for a host nobody has decided yet waits one round trip to the session's front, which decides it before the stamp marks the request. For a name answered with an address or for the engine the
  front also opens one extra connection to the answer and closes it before any byte, so a third party's server sees one empty connection just before the real one. *Provisional.* What would settle it is deciding without dialling,
  which would remove the extra connection and leave the wait as a read of the front's decision.
- The verifier host's own requests (a gateway, an Ethereum node, a checkpoint, a DNS-over-HTTPS server) have no session, so no
  hook in main sees them. They take the road a session that follows the computer takes: `app.setProxy` points them at the shared
  front while the whole browser is on a tunnel, else at the bridge, else at the composed script, whose name front asks the chain, so
  a server named by a host under a namespace a resolver took is found by the front and never looked up on this computer. Main answers
  the front's sign-in for the host's process alone and for the port its requests are pointed at, so the host holds no secret. The
  host refuses such a name only while no front is on its road, and always a root dot or an empty label. The consequence for the
  person: with Orivon (the built-in engine) off in the group a server's name falls under, the chain stops there for the verifier as for a page, and
  `.eth` and IPFS names stop opening until Orivon is on again or a resolver answers the server's name
  (`test/integrations/e2e-verifier-gateway-by-name.test.ts`).
- The certificate check, the tab guards, the reach path, the URL fence, the partition stamp and every web-request filter read
  the live table or the per-host decision instead of a fixed list. A filter that listed suffixes when it was registered
  covers every host and asks the table.
- The table exists before anything reads it. The registry of integrations is read from the profile's files at the start, and the name router is given
  its first table straight after, before the permission gate, the verifier host, the route, the extensions and the loader. A session's first setting,
  the script the mirror composes, the paths the verifier host is told and the loader's choice of road for an app allowed before a restart are all made
  from a table, never from an empty router, which reads every name as the engine's and would send a name the person gave to an integration to the
  computer's DNS or proxy. The route waits for it as well, so that the rule holds if the order of the subsystems changes: no session is set, and the
  requests with no session stay on the launch's dead end, until the router says it has a table. The registry is read synchronously and first, so a
  slow disk delays the start and opens no window.
- When the registry cannot be read, or the router has no table five seconds after the route began to wait (*provisional*), the table is the closed one:
  every name on the integration path with the engine row off and nothing to answer it, so a page reads "Nothing here" and no name reaches the computer's
  DNS or proxy, and a report says the table is closed and why. The real table replaces it when it comes. What would settle the bound is a measured
  start whose registry takes longer.
- A request with no session, made by code that does not ask the road (a utility process's own `net.fetch`), still leaves by the computer's own setting
  in the interval between the first `{ mode: 'system' }` of the requests with no session and the mirror's first composed script, under a second in a
  measured start. Orivon's own requesters in that interval ask the router before each request and refuse such a name. *Provisional boundary of this build.* What would settle
  it is holding those requests on the launch's dead end until the mirror's first script, which holds every request of the verifier host that long
  too, and the owner's call is whether that wait is worth it.
- `docs/architecture/integrations.md` (Name resolution), the verifier's, the route's and the proxy mirror's READMEs, the
  security model (T35, T90, a row for the fronts) and `docs/known-limitations.md` change with the behaviour.

## Reversibility

- **Cost to reverse:** expensive. Every reader of the table asks it per host; going back means a launch map and a restart for
  every new namespace again.
- **What would make us revisit:** an Electron call that maps a host or answers a lookup after launch, which would let the
  integration path skip the front; a measured cost of the front in main that the verifier host's own listener cannot remove;
  or real reports of a computer setting the copy and the bridge both get wrong.
