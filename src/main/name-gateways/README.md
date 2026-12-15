# `src/main/name-gateways/`: a gateway address opens as the name it stands for

**What lives here.** An address under a gateway a name resolver lists (`<labels>.<host>` of `{ host, namespace }` is the name
`<labels><namespace>`) opens as that name, checked on this computer: a tab's own address, and what a page loads from such an
address. Which gateways are in force is not decided here: a resolver declares them (`NameResolutionIntegration.gateways`), the person
accepts them when the resolver is added, and [`../integrations/gateways-in-force.ts`](../integrations/gateways-in-force.ts) feeds the
table this folder holds. No gateway host appears in this folder.

| File | Job |
|---|---|
| `gateway-table.ts` | The one list of gateways in force, fed by the registry's follower and read by everything below, with a listener for each change (`GATEWAY_TABLE`) |
| `link-gateway-table.ts` | The second list: the link hosts in force, which a protocol integration lists for the addresses of its schemes (`ProtocolIntegration.gateways`, the scheme and a colon as the namespace). Written by the registry's follower, read by the copied web link alone; the rule below never reads it, so an address under such a host opens as a web address (`LINK_GATEWAY_TABLE`). A host a name resolver installed later lists too is left out of it, with a line in the log. The install refuses a link host equal to, under or over a host a resolver or the browser lists (a copied link would open a different name in Orivon than the content copied) and one under `.orivon` or `.localhost` (a shared link would point its recipient at their own computer); any other host, a public suffix included, is the integration's to choose |
| `gateway-address.ts` | Pure: which web addresses are a gateway's copy of a name, and the address of the name each stands for (`gatewayTarget`, `isGatewayAddress`) |
| `gateway-rule.ts` | Whether an address opens as the name now, the one rule the web-request handler and every tab hook share (`gatewayRedirectFor`, `gatewayEntries`) |
| `gateway-embedded.ts` | Pure: which resource types are mapped, the CORS headers a gateway answers with, and the ids of the requests moved |
| `gateway-redirect.ts` | The shell installer: the web-request handler on every session a website runs in, registered for the hosts in force and again when they change |

**Tied to Electron, partly.** `gateway-redirect.ts` is, through the web-request owner of each session. The other four
take plain values and import no `electron`.

**What it depends on.** [`../../contracts/`](../../contracts/) (`NameGateway`, types only);
[`../../protocols/builtin.ts`](../../protocols/builtin.ts) and
[`../../protocols/resolution/dns-name.ts`](../../protocols/resolution/dns-name.ts) (`gateway-address.ts`: which names the browser
serves in the gateway's namespace); [`../dev/eth-resolver.ts`](../dev/eth-resolver.ts) (the default for which names load over plain
http, a developer-mode name) and [`../verifier/verifier-access.ts`](../verifier/verifier-access.ts) (the default for whether the
verifier can load a name now), both from `gateway-rule.ts` and both as parameters its caller may replace; and, from the installer,
[`../sessions/`](../sessions/) (`web-request-owner.ts`, `website-sessions.ts`) and
[`../shell/shell-installers.ts`](../shell/shell-installers.ts) (the installer's type). The setting reaches the rule as a structural type.

**Who calls it.** [`../shell/`](../shell/) runs the installer and its tab hooks ask the rule;
[`../session-restore/open-snapshot.ts`](../session-restore/open-snapshot.ts) maps a saved entry through it;
[`../os/web-link.ts`](../os/web-link.ts) asks the table for the first gateway of a namespace when it writes the link another browser
follows, and the link table for the first host of a scheme's addresses; [`../integrations/gateways-subsystem.ts`](../integrations/gateways-subsystem.ts) feeds both.

**What it must never import.** The tabs or their views ([`../shell/tabs.ts`](../shell/tabs.ts),
[`../shell/tab-view.ts`](../shell/tab-view.ts)): they call in. [`../integrations/`](../integrations/): it feeds the table, so
nothing here may reach back into it. `gateway-table.ts`, `link-gateway-table.ts`, `gateway-address.ts`, `gateway-rule.ts` and `gateway-embedded.ts` never
import `electron`. Only `../os/web-link.ts` and the two files that feed it (`../integrations/gateways-subsystem.ts`,
`../integrations/link-gateways-in-force.ts`) import `link-gateway-table.ts`: a unit lists the importers, so no rule that opens an address, no request
handler and no fetch can read a link host.

**Owner stream.** `shell`.

## Design notes

**[`gateway-redirect.ts`](gateway-redirect.ts): a gateway address opens as the name from the first load, through four hooks and two handlers, and so does what a page loads from one, except a frame.**
Setting `web3.ethGatewayRedirect` is on by default and applies at once; each hook asks `gatewayRedirectFor`, which answers
only while the setting is on and the verifier can load the name (`verifierServesName`), so with the light client off or unable
to start every gateway address opens as it is, except a developer-mode name or a test-build fixture, which the verifier serves without it. `verifierServesName` is the verifier's own test, a coarse one for a name the verifier host does not answer. The hooks map the address before the load, so the tab's session, the fragment and the address
bar are those of the name from the start: `resolveTarget` in [`../shell/tab-navigation.ts`](../shell/tab-navigation.ts), which reads it by `typedAddress` (typed text, the dashboard box, paste-and-go, bookmarks,
Home), `TabFactory.content()` and `trusted()` (every new tab: middle clicks, links from other programs, startup pages, an
extension's `tabs.create`), `loadServedAddresses` in [`../shell/served-address.ts`](../shell/served-address.ts) (a link followed inside a tab in an app's own session, which has no web-request owner, or inside a tab that must move to the name's session or app-tab
flag: `gatewayLinkTarget` in [`../shell/load-in-tab.ts`](../shell/load-in-tab.ts) answers only then,
and the link loads through the address bar's own session test), and
`windowOpenHandler` (a `target=_blank` link or `window.open` becomes a new tab or window, never a popup that loads the gateway in its
opener's session). The handler at order 5 on the default session's web-request owner, before HTTPS-only and extensions, catches what
the hooks leave to it: a link followed inside an ordinary tab (so a `location.replace`, a form's POST body and the referrer are kept), a server redirect to a gateway address (from a tab, or from a popup that keeps its opener), and back and
forward or a reload of a gateway entry saved while the setting was off. The same handler maps what a page loads from a gateway
address (a script, stylesheet, image, font, media file, `fetch` or XHR, or anything else that is not a frame, an
`<object>` or `<embed>`, a WebSocket, a ping or a report) through the same rule, since no hook sees a request a page makes; its filter names no
`types`, because the list Electron takes has no `other`, and `mapsResourceType` (`gateway-embedded.ts`, pure) is the
test. A gateway answers every request with CORS headers (any origin, `GET, HEAD, OPTIONS, POST`) and the verifier sends
none, so a second handler, on `onHeadersReceived`, gives those five headers to the answer of a request the first one
moved and to no other response of a name in a namespace a gateway serves: `MappedRequests` holds the ids of the moved requests (at most 1024; an id is dropped
at its final answer). Chromium keeps a request's id through the redirect and accepts the redirect hop, so a `fetch` of a
gateway address from a page of another origin reads the name's content, as it read the gateway's
(`test/web3/e2e-eth-gateway-embedded.test.ts`, which runs it for the gateways the browser lists). A restored tab and the copy of a sleeping tab map their
saved entries through `gatewayEntries` before the list is restored, since the view was built for the name and can sit in a
session with no web-request owner. A fragment survives a server redirect (measured by
`test/web3/e2e-eth-gateway-redirect.test.ts`).
With the setting on a gateway address never commits, so the address bar and history show the name's own address (`ipfs://<name>/...`); the omnibox's
"go to" row still shows the typed address. A link inside a tab that must move is loaded from `will-navigate`, which drops a
form's POST body and the referrer and makes a `location.replace` a new history entry, as for an `ipfs:` link. Limits: an
extension never sees the gateway address a person navigates to, since the redirect runs before extensions' request handlers and
the hooks map the address before any request exists, so a block an extension holds for a gateway's host does not fire;
a `window.open` to a gateway address returns `null` and the new
tab has no opener, so a page that checks the handle or talks to the page it opened by `postMessage` does not work (an adopted
popup whose first address is the gateway itself never commits the redirect); the copy of a live tab keeps the gateway entries it
carried; a server redirect to a gateway address inside a cache-served app's own partition is not caught, since that
partition has no web-request owner; a name whose content Orivon
cannot load (Swarm, Arweave, not yet synced, unreachable) shows an error page, and turning the setting off is the way out;
data a site keeps under its gateway origin stays there and is not seen at the name. Limits of what a page loads:
a frame (an iframe, or an `<object>` or `<embed>` holding a page) keeps loading through the gateway, unmapped, because a name
sends `frame-ancestors 'self'` and a mapped frame would load nothing; a cross-origin request that needs a preflight (a header, content type or method outside
the simple ones) fails, because the preflight goes to the verifier, which answers `GET` and `HEAD` only; a page whose
`Content-Security-Policy` allows the gateway host and not the name's has the mapped request blocked, since Chromium
checks the policy again at the redirect; a cache-served app's own partition has no web-request owner, so what its pages
load from a gateway address is not mapped, as a navigation there is not caught either; and the first requests to a
name that no tab has opened yet can fail (seen in the end-to-end run, with the mapping and with a direct address). In this build Chromium's Local Network
Access does not stop a page on a public address from reaching the verifier on loopback, so mapped content loads in
ordinary web pages (measured with the page's origin marked public and the check enabled); a Chromium that enforces it
would gate those requests as it gates any reach to loopback.

**[`gateway-address.ts`](gateway-address.ts) leaves a gateway address alone when it is not a plain name.** The gateway's own `www` and `dns`
hosts, the bare gateway host, an address with an explicit port, a trailing-dot host, an `xn--` label (the verifier refuses
internationalised names) and anything `dnsName` refuses have no name to map to, so the address stays as it is, in a tab or inside a page, and so does a name the browser does
not serve in the gateway's namespace. A name that would itself sit under a gateway host is left alone too, so a redirect cannot loop.

**[`gateway-table.ts`](gateway-table.ts) holds the gateways, and the hooks read it at the moment they map an address.** A gateway is in force while its resolver's row for
the namespace is on and not revoked, and the person's record of what they accepted holds the grant `name-gateways` on for the declaration the row holds; a row the
browser ships is in force with no grant, from the `gateways` its own row declares, as an installed resolver's declaration does. [`../integrations/gateways-subsystem.ts`](../integrations/gateways-subsystem.ts) feeds the table before any window opens, so a tab restored at start maps its saved
entries by it, and again at every change of the rows or of a record. A table with nothing in it maps nothing, and an installed resolver's gateways are in force nowhere until the
install question that asks for the grant writes it. When the table changes the installer registers its handler again for the hosts now in force, and drops it with none. A link
another browser opens for a name (`../os/web-link.ts`) is written with the first gateway in force for the name's namespace, and a namespace with none has no such link.
