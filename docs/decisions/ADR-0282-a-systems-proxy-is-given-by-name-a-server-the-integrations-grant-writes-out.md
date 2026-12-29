# ADR-0282: A system's proxy is given by name a server the integration's grant writes out

- **Status:** proposed, *provisional* until the owner confirms it
- **Date:** 2026-12-23
- **Type:** security
- **Decided by:** AI recommendation accepted by default

## Decision
Behind a system's proxy, a TLS connection of an integration is given to the proxy by the server's name, and not by an address looked up
over DNS-over-HTTPS, when all of these hold: the integration's own `https.connect` grant writes that very name out for that port; the name
could be one of the internet (more than one label, no local network's suffix); and the handshake checks the certificate for that name
against the browser's own roots. Everything else keeps the rule of
[`ADR-0126`](ADR-0126-the-local-nodes-connect-the-way-the-systems-proxy-settings-say-and-ask-about-each-connection.md): looked up over
DNS-over-HTTPS through the proxy, public addresses only, given by address. It is one rule for every integration, in
`src/broker/system-proxy/`.

## Context
Many proxies of companies refuse a `CONNECT` to a bare address, or block DNS-over-HTTPS. There the light client could ask no server, so
no `.eth` page opened, while an ordinary page did, since a browser gives its proxy names.

## Alternatives considered
- **By address only.** Rejected: name pages do not open behind such proxies.
- **By name whatever the grant.** Rejected: under `*:443` the integration chooses the name, and so may reach a server on the proxy's own
  network that has a public certificate. The address check exists to forbid that (T83).
- **By address first, by name when that fails.** Rejected: two attempts for each connection, and a refusal that says nothing of which
  part the proxy refuses.

## Reasoning
A name written out in the grant is one the person accepted and the integration cannot vary, and the certificate says who answered. Beside a
wildcard the question's row would not show it, so the row names each such server, and an update that newly names one is asked about. What is
given up is the check of the address: the proxy may resolve that name to a server of its own network, which must then hold a certificate
for it.

## Consequences
- The proxy sees the names of those servers, as it does for any page.
- An integration that wants its servers reached there lists them, beside a wildcard if it also needs one. The light client lists the servers
  Orivon ships; a server the person typed is covered by the wildcard alone and still needs DNS-over-HTTPS.
- **What would make us revisit:** the owner's answer, or reports that servers people typed themselves fail behind company proxies.
