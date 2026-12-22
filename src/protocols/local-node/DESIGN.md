# Why `src/protocols/local-node/` is as it is

The map is [`README.md`](README.md).

**A name is resolved over DNS-over-HTTPS first.** A resolver that hijacks DNS answers a name with its own server, a
public address `node-net.ts` allows, and the node's TLS to it then fails its certificate check, so a service only
that name reaches never loads. `node-dns.ts` asks the DNS-over-HTTPS endpoints main puts in the config
(`dohEndpoints`, the list the verifier host uses) for the A and AAAA records, and uses the system resolver only
when every endpoint failed to answer at all (unreachable, malformed, timed out), so a network that blocks DoH still
works. Then DoH is not asked again for 3 s, longer after each failure in a row (10 s, 30 s, a minute), and after a failure one name at a time tries it, but only when the endpoints failed (unreachable, timed out, a non-2xx status, a malformed body); a name they answer with SERVFAIL, REFUSED or another failing status goes to the system resolver for that name alone, uncached, and DoH stays in use for the next one. A name DoH says has no address (NXDOMAIN, or both families answered empty) stays unresolved and is remembered for 30 s; a failure is never remembered, and when one family could not be asked and the other named nothing, that counts as a failure and the system resolver answers. `node-net.ts` checks
the answers exactly as it checks the system resolver's, so a non-public answer from either refuses the whole name, and
no rule was widened. The process's fetch reaches only the configured endpoints and follows no redirect
([`../gateways/allowlisted-fetch.ts`](../gateways/allowlisted-fetch.ts)). Answers are kept for their TTL, between 10 s
and 5 min, for at most 256 names; an answer from one family alone is used once and not kept. The DoH provider learns the names the node resolves (lookup services, peers'
hostnames, HTTP providers), never the sites a person visits.

**A system answer that is a filter's is dropped.** A provider that filters answers a name with this computer's own
address or with its own server. When the system resolver was used and gave an address that is not public, or the server
at its first address on port 443 presents a certificate that is for another name or signed by nobody trusted (`name-certificate.ts`; the dates are not
held against it, and a server that offers no TLS there is left alone), `node-dns.ts` asks DNS-over-HTTPS again with 10 s for
each endpoint, paused or not, and gives no address when that fails too. A name with no dot is left as the
system resolver gave it. This adds one TLS handshake per name, only while DoH does not answer. A tunnelled node has no
system resolver and none of this.

**One address is tried for 2.5 s, not Node's 250 ms** (`../slow-connects.ts`, which main, the verifier host and the
Nym tunnel's host call too). The DNS-over-HTTPS queries use the process's `fetch`, whose
connections give up on an address after that long when a name has another. On a line 600 ms away every IPv4 address was
given up in turn and every IPv6 one was unreachable, so no query ever succeeded and the system resolver answered alone.
