# Why `src/main/privacy/` is as it is

The map is [`README.md`](README.md).

**The default Secure DNS choice runs in `secure` mode, and `automatic` is only its fallback.** Chromium's `automatic`
mode answers from the platform's resolver until its own probe of the DoH server succeeds (tens of seconds on a
network that hijacks DNS), and those answers stay in the host cache, so a page or an app opened early kept
hijacked addresses. `secure-dns-fallback.ts` applies `secure` with Quad9 at launch, bypassing the cache to look up
one stable name, and applies `automatic` (which degrades to the platform's DNS) only when that does not answer in 3 s.
On a network with only IPv6, where the computer's DNS writes each IPv4 server inside a translator's addresses (DNS64
and NAT64), an answer from Quad9 is a bare IPv4 address with no route. The default choice leaves such a network to this
computer's DNS for as long as the computer has no route to IPv4 and `ipv4only.arpa` resolves to an IPv6 one. Asking a
DNS64 provider over HTTPS instead would keep the lookups encrypted, but only for the one well-known prefix, and at
another company. A choice of Quad9 or Cloudflare alone is kept as made.

A slow line makes one late answer common, so in the fallback Quad9 is asked again directly, over
DNS-over-HTTPS and outside the resolver (`quad9-ask.ts`): at once, then after 5 s, 15 s, 45 s, 2 min and every 5 min,
with 10 s for each answer, and at once again when `net.online` turns true. Such a try costs no lookup anything. Only
when Quad9 answers it is `secure` mode set again, checked through the resolver, kept, and the host cache of the website
sessions dropped. In `secure` mode the same 3 s check runs every five minutes. A provider whose DNS filters is noticed
only by a local node, which looks names up itself: Chromium's resolver cannot be told to ask elsewhere for one name, so
in the fallback a page gets this computer's answers. The other values keep their meaning, and a forced-off run never
starts the check.

**The 3 s wait does not win over an answer that already came.** A start keeps the computer busy, and a timer run late
runs before the I/O behind it, so a probe whose timer is late gives the answer 1 s more. Chromium's own messages are
read by its loop, so this covers a held-up loop and not a main thread that stays busy: there the retry at once puts
`secure` mode back within seconds.

**`orivon.net.resolve` asks by the same choice.** `dns-ask.ts` wires it and `dns-doh.ts` holds its two Electron-free decisions: which provider the setting names, and the DNS-over-HTTPS POST. A question through an app's route takes the setting's provider even while this computer is on the fallback, since the fallback is about this computer's network.

**Which cookies and records a clear takes.** Electron's `clearData` filters cookies by registrable domain, for `origins`
and `excludeOrigins` alike, so `origin-data.ts` removes cookies by exact host: one site's Delete spares its siblings,
and clearing around allowed apps spares only their own hosts'. For the same reason an address Orivon serves content at
(`<content>.ipfs.orivon`) is a site of its own in `site-of.ts`: `ipfs.orivon` is shared by every IPFS site.

## Names an app asks about under a resolver placed above the engine

`chromium-resolver.ts` asks [`../route/path-answer.ts`](../route/path-answer.ts) about an internet name on the integration path, and Chromium only where the chain leaves the name to the engine.
