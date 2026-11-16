# `src/main/privacy/`: what the browser keeps, and what it lets out

**What lives here.** Two jobs. Forgetting: `clear-data.ts` does "Clear browsing data": history back as far as
chosen (and, for the same range, the record of calls to the person's AI models, which the history service tells), the cookies and storage of ordinary websites (the shared session, each profile session a website with a tunnel entry runs in, and a profile's in-memory session when this run has made one), the cache, the saved zoom levels, the answers given per site together with the websites' approved devices, the standard-code grants of every site (an integration's stay), the choices of the integrations sites run for themselves (with site settings; their hosts end with the cookies and site data), the versions of a site's integrations the person turned down (with site settings and with all history), and (only when asked for
by name) the browser storage of every cache-served app that holds permissions; a step whose forget was written down to be made at a later start (it throws an error with `owed` true) is listed under `owed` in the result and not under `failed`; `privacy-domain.ts` is what the
Settings page may ask: how much is kept, and to clear. `local-files-domain.ts` is what Settings may ask about local files: the recorded files, deleting one's data, and clearing what the others share. Letting out: the network privacy controls, all on the
default session's one web-request owner. `net-handlers.ts` holds the three handlers (the `DNT` header,
third-party cookie stripping, the HTTPS upgrade); Global Privacy Control is not one of them, `gpc-switch.ts` decides it
for the whole process at start, and `dns-prefetch-switch.ts` turns DNS prefetching off for it, so a page's hint resolves no name on this computer; `privacy-headers.ts`, `cookie-policy.ts` and
`https-only.ts` are their pure decisions, `site-of.ts` the registrable-domain rule they share. A failed upgrade
is followed by `https-fallback.ts` (the per-tab record), `https-fallback-runner.ts` (the tab's events) and
`https-state.ts` (this run's exemptions), and ends in the sheet `https-warning-overlay.ts`
([`../../renderer/overlay/https-warning/`](../../renderer/overlay/https-warning/)). `secure-dns.ts` maps the
Secure DNS choice to the resolver's options, `secure-dns-fallback.ts` keeps the default choice (Quad9 first, this computer's DNS when Quad9 cannot be reached) by running it in secure mode and checking that Quad9 answers, `chromium-resolver.ts` hands the broker's direct dials and `orivon.net.lookup` the answers of that same resolver (`net.resolveHost`) and puts no onion name and no name the verifier serves or is to serve to it (a claimed namespace the launch did not map would be looked up in DNS): such a name is refused in the words and with the platform code of a name Chromium cannot resolve, and leaves one line in the log (at most five a minute, naming the namespace and never the name), and `storage-access.ts` answers the two storage-access permissions
from the cookie choice. `resolver-hold.ts` is the hold the name relay puts on Chromium's own resolver while it runs (this computer's DNS, and no Quad9 check, whatever the Secure DNS setting says, so no availability probe of a DNS provider leaves from this computer's address), which `install-privacy-net.ts`, the installer `../shell/shell-installers.ts` runs at start, applies and releases.

Showing what sites keep: `cookie-list.ts` is the pure side (which cookies belong to a site, a cookie's view without
its value, the key a page names it by), `cookie-runner.ts` reads and removes them through a session's cookie jar,
`site-data-inventory.ts` finds which sites keep data in a session, and `site-data-domain.ts` is what the Settings
page may ask about it. The site-info popover uses the first two through
[`../ipc/site-info-ipc.ts`](../ipc/site-info-ipc.ts).

**What it depends on.** `electron` (types: the sessions cleared; the installer and the runner use it directly);
[`../sessions/`](../sessions/) (the web-request owner and the site-asker registry, and `network-service-runner.ts`, to which `install-privacy-net.ts` registers secure DNS so a restarted network service is given it again), [`../overlays/`](../overlays/)
(`tab-slots.ts`, the overlay types), [`../../protocols/`](../../protocols/) (which names the verifier routes) and [`../dev/eth-resolver.ts`](../dev/eth-resolver.ts)
(this run's developer names); [`../route/found-domains-subsystem.ts`](../route/found-domains-subsystem.ts) (`isFoundHost`, whether a host is under a domain found for a proxy: such a name is never upgraded to https);
[`../history/`](../history/) and [`../zoom/`](../zoom/) (what is forgotten through them);
[`../../broker/grants/origin-hash.ts`](../../broker/grants/origin-hash.ts) (`local-files-domain.ts` names a file by its hash);
[`../../broker/errors.ts`](../../broker/errors.ts) and the `Resolver` type of [`../../broker/policy/connect.ts`](../../broker/policy/connect.ts) (`chromium-resolver.ts`);
[`../pages/internal-ipc.ts`](../pages/internal-ipc.ts) (the shape of a page's domain).

**What it must never import.** [`../shell/`](../shell/), except `install-privacy-net.ts`, which takes
`ShellInstaller` from it as a type, and `https-fallback-runner.ts`, which takes `WindowRegistry` as a type.

**Owner stream.** `shell`.

**Electron dependence.** `clear-data.ts` receives its sessions as arguments and is testable without Electron;
which sessions there are is decided by [`../pages/start-internal-pages.ts`](../pages/start-internal-pages.ts).
The network controls decide in plain functions and meet Electron only in `install-privacy-net.ts` (the owner's
registrations, `configureHostResolver`) and in the events `https-fallback-runner.ts` listens to.

## Design notes

**The default Secure DNS choice runs in `secure` mode, and `automatic` is only its fallback.** Chromium's `automatic`
mode answers from the platform's resolver until its own probe of the DoH server succeeds (tens of seconds on a
network that hijacks DNS), and those answers stay in the host cache, so a page or an app opened early kept
hijacked addresses. `secure-dns-fallback.ts` applies `secure` with Quad9 at launch, bypassing the cache to look up
one stable name, and applies `automatic` (which degrades to the platform's DNS) only when that does not answer in 3 s.
Every five minutes, and when `net.online` turns true, it checks again: from the fallback it tries `secure` mode out
(`automatic` cannot say whether Quad9 answers), keeps it if the lookup answers, and drops the host cache of the
website sessions when it does. On a network that blocks Quad9 a trial costs at most 3 s of failing uncached lookups
every five minutes. The other values keep their meaning, and a forced-off run never starts the check.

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
`.internal`, `.home.arpa`, and the never-delegated `.home`, `.corp`, `.intranet`, `.private`, the list the reserved names and the check that a server could be on the internet read as well), `.localhost`, names under a domain found for a proxy (no public certificate can cover a name outside the root zone), the
names a protocol routes to the verifier (which includes the developer `.eth` names), a named host with an explicit
port (port 443 is usually another service there), and a host the person chose to continue to, until Orivon exits.
An IP address is upgraded with its own port. A load of the
upgraded address that fails for any reason but a cancelled load or a name that does not resolve ends in the sheet; the
same address upgraded twice within five seconds in one request (a server that sends HTTPS back to HTTP) is cancelled
and also ends in the sheet, so it cannot loop; a new request for it, a second click, is upgraded again. "Continue" exempts the host and opens the address main stored for that
tab; the sheet carries no address.

**The sheet does not close on navigation.** The overlay host's own navigation close fires when the tab's
address changes to the failed one, which would dismiss the sheet as it opens. `https-fallback-runner.ts` ends it
when the tab starts loading another page, and the error page's own navigation does not count.

**Secure DNS is on by default, as Quad9 with a fallback.** The default asks Quad9 first (resolver mode `automatic` with Quad9's address) and lets this computer's own DNS answer when Quad9 cannot be reached; Cloudflare and Quad9 alone are `secure` mode, with no fallback. Electron's built-in resolver is on by default only on
macOS, so `off` is applied at launch there and nowhere else (on Linux and Windows `off` leaves the resolver alone); any other choice turns the built-in resolver on
and sets the mode and the provider. `secure-dns.ts` keeps the options last applied: a network service that restarts starts with secure DNS off, and they are applied to the new one before the requests that waited for it go on (`../sessions/README.md`, the network service's design note). `ORIVON_SECURE_DNS=off` replaces the default with `off` for one run (every test and smoke launch), and a profile that names a choice keeps it. A tunnelled request carries its host name to the tunnel's far end, so no name of a tunnelled site reaches the provider. Names that `--host-resolver-rules` maps (the
`.eth` names, a test's fixtures) are answered by those rules first and never reach the provider.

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
