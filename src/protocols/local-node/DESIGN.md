# Why `src/protocols/local-node/` is as it is

The map is [`README.md`](README.md).

**A name is resolved over DNS-over-HTTPS first.** A resolver that hijacks DNS answers a name with its own server, a
public address `node-net.ts` allows, and the node's TLS to it then fails its certificate check, so a service only
that name reaches never loads. `node-dns.ts` asks the DNS-over-HTTPS endpoints main puts in the config
(`dohEndpoints`, the list the verifier host uses) for the A and AAAA records, and uses the system resolver only
when every endpoint failed to answer at all (unreachable, malformed, timed out), so a network that blocks DoH still
works. The system resolver is asked beside them once they have said nothing for 2.5 s (0.5 s while their last try failed), and whichever answer stands first is used: a lookup holds the node's one thread, and with DoH dropped each took 8 to 18 s, longer than the searches waiting on it have. Then DoH is not asked again for 3 s, longer after each failure in a row (10 s, 30 s, a minute), and after a failure one name at a time tries it, but only when the endpoints failed (unreachable, timed out, a non-2xx status, a malformed body); a name they answer with SERVFAIL, REFUSED or another failing status goes to the system resolver for that name alone, uncached, and DoH stays in use for the next one. A name DoH says has no address (NXDOMAIN, or both families answered empty) stays unresolved and is remembered for 30 s; a failure is never remembered, and when one family could not be asked and the other named nothing, that counts as a failure and the system resolver answers. `node-net.ts` checks
the answers exactly as it checks the system resolver's, so a non-public answer from either refuses the whole name, and
no rule was widened. The process's fetch reaches only the configured endpoints and follows no redirect
([`../gateways/allowlisted-fetch.ts`](../gateways/allowlisted-fetch.ts)). Answers are kept for their TTL, between 10 s
and 5 min, for at most 256 names; an answer from one family alone is used once and not kept. The DoH provider learns the names the node resolves (lookup services, peers'
hostnames, HTTP providers), never the sites a person visits.

**A system answer that is a filter's is dropped.** A provider that filters answers a name with this computer's own
address or with its own server. When the system resolver was used and gave an address that is not public, or the server
at its first address on port 443 presents a certificate that is for another name or signed by nobody trusted (`name-certificate.ts`; the dates are not
held against it, and a server that offers no TLS there is left alone), `node-dns.ts` asks DNS-over-HTTPS again with 10 s for
each endpoint, paused or not, beside a query still under way, and gives no address when that fails too. After that a name answered
wrongly is given up on at once, and DoH tried beside it every 30 s, until it has answered something. A name with no dot is left as the
system resolver gave it. This adds one TLS handshake per name, only while DoH does not answer. A tunnelled node has no
system resolver and none of this. An address that says nothing on that port, as a peer's may, is taken as it is and asked again after a minute: the check would hold every lookup of its name for its whole time. Names that fail in one outage count as one failure of DNS-over-HTTPS, or a node that asks for several at once would rest it for a minute after one lost connection.

**One address is tried for 2.5 s, not Node's 250 ms** (`../slow-connects.ts`, which main, the verifier host and the
Nym tunnel's host call too). The DNS-over-HTTPS queries use the process's `fetch`, whose
connections give up on an address after that long when a name has another. On a line 600 ms away every IPv4 address was
given up in turn and every IPv6 one was unreachable, so no query ever succeeded and the system resolver answered alone.

**With the whole browser on the tunnel, a node runs through it, or does not run.** The start config carries
`routed: true` and the process builds its network from [`node-route.ts`](node-route.ts) instead of the direct adapters; the
rules in the README's table (which address, which port, how many) are still `node-net.ts`'s and do not change. Every `connect`
is a SOCKS5 CONNECT to the checked literal address through the tunnel (IPv4 first, the next address tried when one fails,
at most thirty-two openings in flight so a mixnet tunnel is not handed hundreds together). Every datagram goes through UDP
ASSOCIATE: the only datagram socket in the process is the SOCKS5 client's own, bound on loopback for a tunnel on this computer, and the node can send nothing through it that the tunnel's relay does not carry. A name is looked up by DNS-over-HTTPS over a TLS connection
the tunnel carries (a CONNECT to the endpoint's name, its certificate checked for that name; the connection is kept for the
next query), and there is no system resolver to fall back to: a name the endpoints cannot answer stays unresolved. The API
listener stays on loopback, as for a direct node. A routed node whose process has no way to ask for a route gets no network.
[`route-source.ts`](route-source.ts) is how the process learns where the tunnel is: it posts `route-ask` on its parent port and main answers with
the tunnel's port, the secret the tunnel's host made for its start and the node's own user name (never an argument or a log line); the answer is kept until main says
`route-reset` (the tunnel's process restarted on another port) or the proxy refuses a connection outright, and a refusal from
main (the tunnel cannot run) is not kept. The sign-in is a user name of the node's own, so Nym gives the node a mixnet client
and an exit of its own (ADR-0086). With the person's own SOCKS5 address as the tunnel the same path works, minus what that
address lacks: Tor's SOCKS5 has no UDP ASSOCIATE, so a routed node there has no datagrams and the Swarm node cannot resolve `/dnsaddr` bootnode names
by UDP; everything else (streams, names by DNS-over-HTTPS, the IPFS node's resolver, which speaks TCP) goes through it.

**With a proxy in the system's settings, a node asks main about each connection.** The start config carries `proxied: true` and the
process builds its network from [`node-proxy.ts`](node-proxy.ts); the rules in the README's table are still `node-net.ts`'s and do not
change. Before every `connect` the process posts `way-ask` with the checked address and port, and main answers with the way the
system sends it ([`../../main/route/system-ways.ts`](../../main/route/system-ways.ts)): through the proxies it names, in order, or
directly where the system's first answer is `DIRECT`. An answer that does not come, or that nobody can follow, is a connection that is
not made (`docs/architecture/security-model.md`, T20 and T83). Nothing is kept between connections, since a proxy script or an
exception may answer one address and not the next. At most sixty-four openings are in flight. A `CONNECT` the proxy refuses is a
refused connection at once, and a port other than 443 it refuses three times in a row rests for five minutes
(the next paragraph). A name is looked up by DNS-over-HTTPS over a connection that goes the same way; this computer's resolver is
asked only for a name the system itself sends `DIRECT`. No datagram leaves: the DNS questions a node may send in one are asked
over DNS-over-HTTPS in the same bytes ([`dns-datagrams.ts`](dns-datagrams.ts)), which is how the Swarm node finds its bootnodes there.
`route-reset` ends every connection opened under the old answer. The way out is
[`ADR-0126`](../../../docs/decisions/ADR-0126-the-local-nodes-connect-the-way-the-systems-proxy-settings-say-and-ask-about-each-connection.md).

**A proxy that asks for a sign-in is answered with what the person gave main for it** ([`node-sign-in.ts`](node-sign-in.ts)). The
process reads the proxy's challenge, asks main once for the proxy, kind and realm it names (`sign-in-ask`), however many connections
wait, and main answers when the person has, which may take as long as they need: a connection's own time runs out meanwhile and the next
one finds the answer. It is then sent ahead with every `CONNECT` to that proxy, on a fresh connection after a 407, so nothing the proxy
said with its refusal is taken for the tunnel's. Digest answers are counted under the proxy's last nonce, and one refused as `stale` is
made again. Basic is not sent where the proxy also offers a kind a browser takes first, unless main says Chromium itself is signed in
there with Basic. An answer main has seen the proxy take is used by every connection at once. One it has not is tried by one connection at a
time, however slowly the proxy refuses: the next goes when the proxy has said its word, or when the one that tries is given up, after
the fifteen seconds any connection has. A connection to port 443 goes first, since a server answers there where a peer may be gone. With no answer the process says `proxy-sign-in` and main stops the node with that reason. A 407 after an answer was
taken is a refusal of that connection.

**A port a proxy refuses rests; port 443 never does.** Company proxies often carry `CONNECT` to 443 alone. A node dials hundreds of
peers on other ports in its first minute, and each would be a refusal in the proxy's log, the pattern an alarm is built on. Three
refusals in a row for one port, with nothing carried on it since, are taken as the proxy's rule for that port, for five minutes. A
refusal on 443 is usually about the address, so each is asked. An address the proxy could not reach is no refusal.

**The process opens the connection, not main.** A listener in main would carry every byte of the node's peers on the thread that draws
the interface, and would be one more port on this computer to keep other programs out of. Only the question crosses to main.

**A node that reached no peer says so after ten seconds** (`noPeerReached`, `node-net.ts`). The Swarm node counts peers and is
ready at eight, so on a network that closes every port but the web's it would stay "finding peers" for ever. Two peers dialled and none
open in that time is the sign; ports 80, 443 and 53 are servers' and do not count. A page waits twenty seconds for the node, so the word comes in time for the first. Through a
tunnel nothing is said: a mixnet's first connection can take longer than that. It goes on trying, and a peer that answers later
takes the sentence away. No cause is claimed: a network without any connection looks the same from here.
