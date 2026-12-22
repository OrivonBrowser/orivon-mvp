# Why `src/main/privacy/` is as it is

The map is [`README.md`](README.md).

**The default Secure DNS choice runs in `secure` mode, and `automatic` is only its fallback.** Chromium's `automatic`
mode answers from the platform's resolver until its own probe of the DoH server succeeds (tens of seconds on a
network that hijacks DNS), and those answers stay in the host cache, so a page or an app opened early kept
hijacked addresses. `secure-dns-fallback.ts` applies `secure` with Quad9 at launch, bypassing the cache to look up
one stable name, and applies `automatic` (which degrades to the platform's DNS) only when that does not answer in 3 s.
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
