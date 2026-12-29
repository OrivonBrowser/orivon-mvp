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

**A time range applies to history only.** Electron clears a session's data by type and origin, with no time range,
so site data and the cache are all or nothing, and the page says so. The record of calls to the person's AI models is not site data: it names the sites that asked, so it goes with history, by the same range.

**An app's storage is a separate choice, only for a cache-served app.** Such an app keeps working data (a
signed-in session, a local database) apart from the websites', so clearing "cookies and site data" never
reaches it; choosing Data of Web3sites kept offline clears it instead, leaving the files an app saved in its own folder, its
permissions and its installed code untouched. Where it sits depends on the app. One with a partition of its own
(a plain https host, loopback) has every byte in that partition. One that runs where websites run (a host the
verifier answers) stores under its origin in the websites' sessions, the shared one and the profile of its tunnel
entry: "cookies and site data" clears those sessions with its origin excluded (`ClearDeps.appOrigins`), and Data of Web3sites kept offline
clears that origin there, so the two choices never overlap. The Cache API cannot be told by origin, so "cookies and
site data" empties it for every origin of the session, an app's too: it is a cache that the app fills again. A
granted-without-install app has no session of its own: its storage sits in the same session ordinary websites use,
so "cookies and site data" reaches it and Data of Web3sites kept offline does not.

**One part failing does not stop the others.** The result names what could not be cleared.

**Global Privacy Control is the engine's, for every session, and is read at start.** `gpc-switch.ts` turns on one of
two Chromium features before the first window, from the saved setting (`../settings/settings-file.ts` reads it ahead of
the settings store). On, `GlobalPrivacyControlForce` makes the network layer send `Sec-GPC: 1` on every request of every
session and every page, frame and dedicated, shared or service worker report `navigator.globalPrivacyControl === true`
through Chromium's own getter on `Navigator.prototype`. Off, the `GlobalPrivacyControl` blink feature gives the same
getter the value `false`, so a page can tell a browser that does not send the signal from one that cannot. A script
injected into the page could not reach a worker or a session of its own, and a header added in the web-request owner
reached the default session only, so neither is used. The price is that a change is read at the next start: Settings
offers a restart, and a private window follows the profile that opened it. The Chromium feature names are not an
interface: `test/sites/e2e-global-privacy-control.test.ts` fails on a build that stops honouring them.

**The other network controls cover the default session only.** That is where ordinary tabs and network-served apps
run. Extension pages and `orivon:` pages are never filtered (the filters name `http` and `https`, and a request
whose top document is not a web page is treated as first party), and a partition an app runs in on its own is not covered; an allowed Web3 app that runs in the default session is.

**A handler is on the owner only while a setting needs it, and reads its setting per request.** The HTTPS upgrade is
registered while `privacy.httpsOnly` is on, the request-header handler while Do Not Track is on or third-party cookies are
blocked, and the response-header handler while they are blocked; with every control at its default no request on the
default session makes a round trip for them. `install-privacy-net.ts` re-evaluates this in the settings listener, so a
control turned on is registered before the next request, and a handler that is registered still returns what it was
given when its own setting has gone off, which the owner turns into a bare `{}` (headers untouched). Handlers register
on the owner, never on `session.webRequest`: a second registration there would silently replace the owner's listener
and silence the extensions'.

**Third-party cookie blocking works on the wire, not in the page.** The `Cookie` request header is removed from a
cross-site request and `Set-Cookie` from its response (the second found by the request id remembered at the
first, 2,000 at most). A script inside a cross-site frame can still read and write `document.cookie`: no
Electron API reaches that, and the `--test-third-party-cookie-phaseout` switch has no effect in this build. A
request whose top document cannot be read is left alone, so a failure to place a request never breaks it.
Handler order (signals and cookies at 20, after the sign-in identity headers at 0 and before the verifier's
stamp, which runs last) is *provisional*: whether an extension's request rule could put a stripped header back
depends on it, and the answer comes with those rules.

**HTTPS-only upgrades main-frame navigations only.** Mixed content is Chromium's own rule. What is left alone:
loopback, private and link-local addresses, single-label names and a network's own suffixes (`.local`, `.localdomain`, `.lan`,
`.internal`, `.home.arpa`, and the never-delegated `.home`, `.corp`, `.intranet`, `.private`, the list the reserved names and the check that a server could be on the internet read too), `.localhost`, names under a found domain (no public certificate covers a name outside the root zone), the
names a protocol routes to the verifier (which includes the developer `.eth` names), and a host the person chose to
continue to, until Orivon exits. An explicit port is kept in the upgrade (port 443 is usually another service there).
A load of the
upgraded address that fails for any reason but a cancelled load or a name that does not resolve ends in the sheet; the
same address upgraded twice within five seconds in one request (a server that sends HTTPS back to HTTP) is cancelled
and also ends in the sheet, so it cannot loop; a new request for it, a second click, is upgraded again. "Continue" exempts the host and opens the address main stored for that
tab; the sheet carries no address.

**The sheet does not close on navigation.** The overlay host's own navigation close fires when the tab's
address changes to the failed one, which would dismiss the sheet as it opens. `https-fallback-runner.ts` ends it
when the tab starts loading another page, and the error page's own navigation does not count.

**Secure DNS is on by default, as Quad9 with a fallback.** The default asks Quad9 first (resolver mode `automatic` with Quad9's address) and lets this computer's own DNS answer when Quad9 cannot be reached; Cloudflare and Quad9 alone are `secure` mode, with no fallback. Electron's built-in resolver is on by default only on
macOS, so `off` is applied at launch there and nowhere else (on Linux and Windows `off` leaves the resolver alone); any other choice turns the built-in resolver on
and sets the mode and the provider. `secure-dns.ts` keeps the options last applied: a network service that restarts starts with secure DNS off, so they are applied to the new one before waiting requests go on (`../sessions/README.md`). `ORIVON_SECURE_DNS=off` replaces the default with `off` for one run (every test and smoke launch); a profile that names a choice keeps it. A tunnelled request carries its host name to the tunnel's far end, so no tunnelled site's name reaches the provider. Names that `--host-resolver-rules` maps (the
`.eth` names, a test's fixtures) are answered by those rules and never reach the provider.

**Storage access follows the cookie choice and never prompts.** The two permissions are answered only for a tab:
allowed while every cookie is allowed, refused while third-party cookies are blocked. Chromium does not route a
`requestStorageAccess()` call through the permission handlers in this build, so this decides only what the
handlers are asked.

**A page names a cookie by a key main minted, never by a URL.** `cookieKey` hashes a cookie's domain, path and name,
and a delete finds the cookie again among the ones that site may see. A stale key matches nothing, and a key for
another site's cookie is not among the site's own, so neither does anything. No cookie value is sent to any page:
`CookieView` has no such field, and the name and domain a website chose are cut to 200 characters and have
control and text-direction characters replaced with `?`.

**A site's cookies are its own host's and its parent domains', inside one registrable domain.** A sibling
subdomain's cookies are not listed for it, and a cookie set by an embedded frame of another site is listed under that
site, not the page's. Removing a cookie goes by the cookie's own scheme (from Secure), host and path, which
Electron resolves by name for that address, so a second cookie of the same name that the same address reaches goes
with it; `removeCookies` reads those back and sets the ones that were not asked for again.

**The all-sites list is approximate.** Electron has no per-origin usage API, so `site-data-inventory.ts` builds the list from
the cookie jar and the per-origin IndexedDB folders under the session's storage path (`<scheme>_<host>_<port>`).
Local storage and service workers share databases that are not split by origin, and Cache Storage folder names are
hashes that do not map back to an origin, so a site that keeps only those is not listed and their size is not
counted. Folders are measured within two seconds, after which sizes read as unknown. A private runtime has no storage
path and lists its cookies only.

**Deleting a site names origins it has not been seen at.** A clear takes every host under the domain at both schemes
and the origins found on disk with their ports. A site that kept only local storage at a port no folder or cookie
shows is out of reach of the all-sites list; the site-info popover clears the exact origin it was opened for.

**The domain refuses what it did not list.** `removeSite`, `cookies` and `removeCookie` act only on a domain its last
`list` returned, and re-read what that site keeps at the moment of the call; `removeCookie` looks its key up among that
domain's cookies only.

**The header handlers see every web request.** The cookie and signal handlers are registered for `http`, `https`, `ws`
and `wss` with no resource-type filter, because the web-request owner has no way to withdraw a registration and the
controls can be turned on at any time. Each request therefore makes a round trip through the main process even when
every control is off, where the handler returns what it was given. Registering only while a control is on would
remove that cost and needs the owner to support removal first.
