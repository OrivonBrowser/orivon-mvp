# `src/protocols/verifier-host/`: design notes

Why parts of the host are shaped as they are. What lives here and what it may import is in [`README.md`](README.md).

**One light client proves every top-level-domain name a built-in resolver answers, and each domain is a protocol of its own.** `ethereumNames` ([`protocols.ts`](protocols.ts)) builds `.eth` and `.og` from one provider, each with its own fixture resolver in a test build and, when the light client is off or refused, its own resolver that fails closed with the reason; a website in a tunnel's profile gets both from the same function.

**The routed fetch speaks to the profile's front, not to the tunnel's SOCKS5 address.** [`routed-fetch.ts`](routed-fetch.ts) sends a `CONNECT` with the front's sign-in and then runs TLS over the stream, with Node's own sockets, because `net.fetch` in a utility process cannot sign in to a front (it ends at the `407`). The front is the one place that already waits for Nym to start, follows a changed tunnel and fails closed with nothing direct, and Nym's port changes at every start, so the host would otherwise have to ask main for an address at each connection. Connections are kept alive and pooled per destination, since a Nym stream is slow to open. It follows no redirect (a 3xx comes back as a response and `allowlisted` refuses it), carries no cookie and no cache, and takes plain HTTP only in a test build's fixture. A request under way is left to its caller's signal, which holds it to the patience of its route; the fetch's own idle timer is only the longest that patience gets, and a stream no request is using closes after 30 s.

**The addresses a CCIP-Read check judges are asked of main while the name relay runs.** [`relayed-addresses.ts`](relayed-addresses.ts) is the `resolveHost` of that check: it posts an `address-lookup` for each name and waits (twenty seconds, at most 64 at a time) for main's `address-answer`; `none` says the relay is not running and the host's own lookup is used, `refused` or an answer that is empty or too long fails the check. The request itself is made as the host's other requests are. The host's own lookup, while a proxy applies, is [`proxied-addresses.ts`](proxied-addresses.ts)'s: this computer's resolver, and where that has no answer (a network whose one way out is the proxy gives it none for a public name) DNS-over-HTTPS asked through the same proxy. An address of the network's own that this computer resolves still refuses the host.

**A direct dial asks about the host it dials.** `HostConfig.ccipDirect` is one answer, taken at the start about a generic address, and a proxy rule can answer by address. So each `address-answer` also says whether a proxy applies to `https://host/`, asked about before the dial (an address literal is asked about too), and `egress.ts` goes through `net` unless main said none does. `HostConfig.serversProxied` does the same at the start for the light client's servers, which are known then.

## The yes to public gateways

The token is an HMAC of the site (and the tunnel, for a tunnelled tab) and of the yeses its loads have already used, so a
token is spent once. The page that carries it is cut off from a window that opened it (`Cross-Origin-Opener-Policy:
noopener-allow-popups`), so no other page of the site reads it. The yes is kept for the route the tab travels: one given in
a tunnel is never spent by a direct load, which would show the source this computer's address. The server takes it only
with the browser's proof (`serve/shell-relay.ts`'s `fromBrowser`), since any program can write the headers a click has.

A service worker of the site's own answers its page loads and so can read the page; nothing here closes that.
