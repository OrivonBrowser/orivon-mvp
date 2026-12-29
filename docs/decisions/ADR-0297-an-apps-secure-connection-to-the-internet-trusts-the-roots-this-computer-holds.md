# ADR-0297: An app's secure connection to the internet trusts the roots this computer holds

- **Status:** accepted; the bound to addresses of the internet is *provisional* until the owner confirms it
- **Date:** 2026-12-29
- **Type:** security
- **Decided by:** Owner (a refusal that protects nothing goes); the bound is an AI recommendation
- **Amends:** [ADR-0124](ADR-0124-orivon-s-own-node-connections-trust-the-roots-the-operating-system-holds.md), whose point 2 left every app socket on Node's list

## Context

An antivirus or a company's proxy that inspects HTTPS answers for every server with a certificate only the computer's own store
vouches for. A page's `fetch` and Orivon's own connections believe that store. `connectSecure` believed Node's list alone. The
light client is a package, so its requests to the Ethereum servers are a package's sockets: on such a network it reached no
server, and no `.eth` name opened. Every other app that speaks TLS through `orivon.net` or Node's `https` failed there too.

The refusal did protect one thing. A grant such as `*:443` is matched by the name, and the certificate is what binds the name to
whoever answers. A company's inner server has a name, an inner address and a certificate only its own computers trust: with that
store believed everywhere, a site with a wide grant could read it.

## Decision

1. **The roots this computer's store adds count for `connectSecure` when every address dialled is one of the internet**: public
   unicast, and not of this computer's own network. One other answer among a name's addresses is enough for them not to count.
2. **Anywhere else a dial is held to the runtime's list**, also for an inner address the grant itself names: such an app passes
   its own `ca` or `rejectUnauthorized: false`.
3. **Behind the system's proxy** they count for a public address given to it, and for a name the grant writes out itself.
4. **A call that names its own `ca` trusts that and nothing else**, a `pfx` held to the runtime's roots stays held to them, and a
   connection a tunnel carries trusts what it did.

## Alternatives considered

- **Only the packages the browser carries:** every other app would still fail on those networks, and a page's `fetch` to the same
  server would open.
- **The store everywhere:** a wide grant would reach a company's inner servers.
- **Judging after the handshake which root vouched:** the address is known before the dial, and asking it costs nothing.

## Consequences

- Whoever can put a root in the computer's store can answer for the servers an app asks, as for a page's `fetch` and for Orivon's
  own requests. Whoever can install one can also replace Orivon.
- An app that must know its server whatever the computer trusts compares the certificate it is told (`peerCertificate`), or passes
  its own `ca`.
- A program that answers every name with an address of its own (a fake-IP proxy) and inspects HTTPS as well is not believed.

## Reversibility

- **Cost to reverse:** cheap. One file (`src/broker/adapters/computer-roots.ts`) and the mark the capability sets.
- **What would make us revisit:** a computer store used against people, or an app that needs an inner server under a wide grant.
