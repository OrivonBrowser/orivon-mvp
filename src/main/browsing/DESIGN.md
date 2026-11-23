# Design notes: the address bar and tab strip

Why the code here has its shape. Read it only when changing one of these decisions; [README.md](README.md) is the map.

**A judged score stays while the provider cannot be asked, and a Level 2 site no provider has judged reads Web?.**
`score-provider-client.ts` remembers the last `judged` or `no-score` verdict per page, provider address and route, and
`verdictToShow` (`../../trust/score-provider.ts`) shows it in place of `pending` and `unreachable`; the next answer the
provider gives, lower or higher, replaces it, and a changed provider address finds nothing kept. `web3Score` marks a reply
`unscored` when the displayed level is the observed 2 and no provider judged the page (a developer override stays as it
is), and the shield draws that as a gray Web? (`../../renderer/web3-shield.ts`). The Website level itself is kept, where the
verifier cannot be asked, by `../verifier/kept-provenance.ts`.

**A lookup follows the route it travels; a provider that cannot be reached says so.** A fetch of a provider's file is given the
patience of its route (`../route/main-pace.ts`, `../../protocols/route-pace.ts`, `ADR-0088`): on a direct connection 30 seconds
to a first byte (90 for a provider the verifier serves, whose answer waits on the proof of its name and the reading of its file), and on a tunnel six times that plus the time a cold tunnel may need to come up (a Nym tunnel takes up to 95
seconds), including a provider the verifier serves while the whole browser is on the tunnel, since the verifier host leaves
by it too. Once the answer has begun, the fetch fails only when the body goes quiet for the route's window, never because a clock
ran out while bytes were arriving. A fetch that failed for want of an answer (nothing arrived, the connection broke, a 5xx) is asked
again up to four times while the route's patience lasts; a failure on a slow route is not kept at all, since the route may have
come up since, and elsewhere is kept for a minute from when it arrived, not from when it was asked. Until the lookup answers the
shield reads `pending` and the chrome asks again every two seconds. When the provider could not be asked, `web3Score` says
`unreachable` with `retryMs`, the shield's label says the provider could not be reached (not that there is no score yet), and the
chrome asks again after that long (30 seconds, stretched by the route), eight times at most per site.

**While the name relay runs, an icon from another host is read through a pinned endpoint.** `favicon-fetch.ts` asks the relay for the host's addresses (`relayLookup`), judges every one with the gate above, pins the host and port to one it cleared and reads through `../route/name-relay/pinned-session.ts`, so the system's proxy is asked for that address and never looks the name up again; each redirect is followed by the fetch itself and its host looked up and pinned before it is read. A page with a route, an own-origin icon and a loopback page keep the road they have. A page whose host the relay does not carry (the switch is off, or no proxy applies) takes the ordinary path.

**A routed app's lookups leave through its route.** A tab's icon from another host and the Web3 Score provider's answer are
fetched from main, which would otherwise use the default session. For an app the person routed, `favicon-fetch.ts` and
`score-provider-client.ts` ask `../route/lookup-session.ts` for the session of the app's route and use it for those
requests only; a hostname is then not resolved here (`isSafeFaviconUrl`'s `routed`), and when the route cannot be had the
lookup is not made.

**Every provider that is on has a cache of its own.** `mixed-score-client.ts` keeps one `createScoreProviderClient` per provider
(keyed by the registry row and its address), so what one provider answered is never served for another, and a provider that is
turned off or removed loses what it kept: it is asked afresh when it returns. With `web3.scoreMix` off only the first provider
is asked at all, so a second one learns nothing about the pages looked up.

**Every integration is judged by its own subject, in a settled map of its own.** An installed one, a built-in one and a protocol one are asked the same way, 1 to 4, as a website is, and the level an installed provider shows (`../standards/connection-levels.ts`) and the cap a source puts on a page (`../verifier/source-level.ts`) read it. `integrationFor` asks the providers for the `integration` bucket of what
identifies an integration (`../../trust/integration-subject.ts`), `integrationKnown` reads without a request the first provider in the order whose last
settled verdict judged it, with that provider's mark, every provider's warnings and the lowest Security level (`integrationKnownOf` in
`../../trust/score-mix.ts`). While the first provider in the order has yet to answer for an integration (`integrationPending`: its first lookup is under way and
nothing is settled), `integrationKnown` reads nothing, since a later provider's word may be overturned by what the first is about to say, as a site's mix is
`pendingFirst`; once the first has answered, settled or not, a later provider's word shows, and an ask again does not hold it back. The client remembers 2048
integrations' settled verdicts, more than the 1024 rows a profile stores and the built-ins together and apart from the pages', so listing integrations
never evicts a rating a list is about to ask for again and browsing never evicts an integration's. `../integrations/integration-verdicts.ts` reads
these settled and asks in the background. `integrationPending` is also what holds a page loaded through an integration the provider is still being asked about at a pending cap (`../../trust/website-level.ts`'s `SourceCap.pending`) and never at a settled Level 2.

**No verdict is kept for an operation.** `operation-score.ts` turns the contract an operation
calls into its `caip10:` identifier (`../../trust/operation-subject.ts`) and asks `mixed-score-client.ts`'s `operationFor`, which asks
every provider that is on and takes the lowest level (`../../trust/operation-mix.ts`). It waits 1500 ms: a provider that has not
answered is passed over, and "not rated" is shown, so a slow provider never holds a signature. Unlike a page's or an integration's
verdict, an operation's is not carried over a failed ask, because a confirmation must not read a level the provider has since lowered.
The files fetched are kept 10 minutes like any provider file, so inside that window a repeat ask reads the same answer, and after it a provider that cannot be asked leaves "not rated", never the level it gave earlier. The lookup carries on, so the next ask for the same contract is answered from the file it fetched. The functions an evaluation lists and this client could not read are logged by `score-provider-client.ts`, once for each provider and reason while its answer is kept, as `[score-functions]` lines holding the provider's name and a fixed reason; the `nameCalls` it could not read are logged the same way as `[score-name-calls]` lines.

**A contract is looked up by its address, then, for a provider with no entry there, by its proven code.** `operation-score.ts` hands
`operationFor` a read of the code identifier (`contract-copy-read.ts`) that `mixed-score-client.ts` starts with the lookups by address, once for
the call and only when a provider is on, so it never begins after them. A provider that has an entry for the address is never asked for the code;
one that has none waits for the read and then fetches the bucket of the `evmcode:` identifier, in what is left of the same 1500 ms. The read is
`getCode` at `latest` and then `getStorageAt` of the ERC-1967 slot at the block the code was read at, and it names a copy only when the light client
proved both answers at one block: an answer from the person's own node or a plain RPC is no answer, because a node that lied about the slot could
rate a copy by the implementation it chose. It ends within 1200 ms so that a bucket can still be fetched after it. It is not kept: the slot changes
when a proxy is upgraded, and the only thing worth remembering is the provider's file, which the 10-minute cache already holds. A read that gave no
identifier is never an error the person sees; the log line of the sheet (`explained-sheet.ts`'s `sayWords`) says `not-proven`, `no-code`,
`slot-not-address` or `timeout` when a provider wanted the code, and `by code` when an entry found there counted. The payment sheet's legs are rated by
address alone: they name the routers and tokens Orivon knows, and a leg has no confirmation of a call whose copy could differ.

**A page's score lookups share nothing with the shell's, or with another page's.** `page-score-lookup.ts` keeps one
`createMixedScoreClient` per calling origin (the sixteen most recent) and never uses `services.scoreProvider`:
one cache for everyone would let a page time an answer to learn which sites the person had opened. A `.eth` name is
resolved in the caller's own verifier partition for the same reason (A256). Each origin also has a token bucket
(128 lookups, refilling 2 a second): Explore asks about some sixty sites on one load, a page that loops is refused
`limit`. Every other failure, a provider that is down, a name that does not resolve, an address that names no
content, answers `level: null`, because none of them is the page's fault.

**An integration asks for scores as the site it came from.** `builtin-providers/web3-score.ts` passes the calling origin, and for
an integration's principal that is the origin that offered it, so a site and every integration it offered share one token
bucket and one client. The origin is the key because the route and the tunnel are the origin's, and because a site that
could install integrations to get a bucket for each would multiply its share of the lookups and the clients kept for it (sixteen).
A site and the integrations it offers are one publisher, so nothing is learned across a boundary by sharing.

**A page's score answers the question the shield answers, through the same rules.** A judged Level 3 or 4 describes
a CID, and any name can point at that CID, so a level counts only where `name-binding.ts` allows it (`ADR-TBD-a-web3-score-counts-only-at-the-names-its-evaluation-lists`): at a
name the evaluation lists and at the content's own address, `ipfs://` or `bzz://`, which `page-score-lookup.ts` answers
for the address asked about and `shown-name.ts` works out for a tab's origin. Any other name that points at the files
answers `level: null` and shows the observed level. An evaluation that lists no names keeps the content's manifest:
`page-score-lookup.ts` reads it with `site-home.ts`'s `readHomeAtRoot` and applies `domain-binding.ts`, so a name the
manifest does not name, a manifest with no home or one that cannot be read, and an app's `ipfs://` address answer
`level: null`, and a verified absence of a manifest (a website) keeps the level. The listed-names rule reads no manifest,
so it needs no gateway read and a routed app's lookup answers an `ipfs://` address too. The manifest read is not the
caller's own: it goes through `Loader.manifestAt` in the name's own partition, and only for a name the provider judged
3 or 4 (A395).

**A keyword is the first word of a search, never an address.** `search-resolve.ts` takes `<keyword> <terms>` only when
something follows the keyword, so `w` alone and `w.com` are parsed as before and a keyword cannot stand in for a host.
The tab's Enter and the dropdown's first row both call `resolveCurrent`, so the row never names an engine Enter would
not reach. Built-in keywords are fixed; the site engines (Wikipedia, YouTube, GitHub, OpenStreetMap) are ordinary
entries of `search-engines.json`, which remembers a removed one so it stays removed. A private session reads the file
its opener had and refuses every write.

**`bookmarks.json` is a tree with stable ids, and nothing else reads its text.** Format 2 holds three roots (`bar`,
`other`, `reading`) of nested nodes, each with a random id that stays the same from the first load on. A file that is a bare array
of pages (the older format) is converted on load, in order, into the bar with fresh ids and the file's date, and the
file is rewritten at once with the old one kept as `bookmarks.json.bak`. A version this build does not know, or a
file that is not JSON, loads as an empty tree and is left alone until the person changes something; the first write
then keeps it as `.bak` too. Every address is checked again on load, so a hand-edited `javascript:` page never
reaches a view; a bad icon loses the icon, never the page.

**The tree is two maps, and every operation returns a new tree.** `bookmark-tree.ts` holds the nodes by id and each
folder's child ids in order, so an id lookup and a move are cheap, and a refused operation (a folder into its own
subtree, a level past 12, the 20,001st node) returns `null` and changes nothing. `move`'s index is a position in the
destination's list as it stands, so "drop before the third item" means the same from either side. The reading list
holds pages only.

**Main holds the tree; a surface receives what it shows and sends ids back.** The chrome gets the bar's items when
they change, never the whole tree on every tab event, and an overlay or a page never sends an address to open: main
reads it from the store and checks it again (`../shell/bookmarks-bar/`).

**A delete in the manager is undone from memory, not asked about first.** The domain keeps the last removal (one token,
60 seconds, at most 2,000 nodes) as nested inputs with the place each held, and puts it back with `importTree`; ids are
new after an undo, so the answer names the restored rows. A bigger delete is final and the page says so by offering no
Undo. The reading list is not shown in the manager: every id it sends is checked to sit under the bar or Other
bookmarks.

**Main fetches favicons to a `data:` URL; the renderer never fetches one.** *Provisional.* The
chrome view's CSP (`img-src 'self' data:`) is a one-line guarantee that the one privileged,
cookie-bearing view makes zero outbound requests. Letting it `<img src>` a page-chosen `https://`
URL would open that CSP and hand every page a silent tracking request from the chrome origin.

**An SVG favicon is shown only as an `<img>`: never render one any other way.** In the tab strip,
the bookmarks bar and the new-tab page, an `<img>`-loaded SVG runs no script and makes no network
request. That is the whole guarantee, and it is narrower than inert: `data:` URLs inside the
SVG load (an icon embedding a raster relies on it), SMIL and CSS animations run, and `<use>`,
filters and `<foreignObject>` all reach Chromium's SVG engine inside the privileged chrome
renderer and the new-tab page. The sniffer refuses a DOCTYPE with an internal subset, where an
entity-expansion bomb is declared; everything else rests on Chromium. SVG bytes also persist, in
`bookmarks.json`, sniffed again on every load. Whether to refuse more is `open-questions.md` A270.

**The fetch is T12-gated per hop** (`isSafeFaviconUrl`, whose doc comment has the rules and the
loopback-page carve-out). It is the one main-process network call that fires on ordinary
browsing with no manifest and no grant, from a URL the page chose. It reuses the broker's address
classification and the loader's resolver rather than a second copy (code-guidelines Rule 3);
`open-questions.md` A124 is the one way it is weaker than the install path.

**A verifier-served host gets a longer budget** (`VERIFIED_FAVICON_TIMEOUT_MS`, *provisional*). An icon on
`<cid>.ipfs.orivon` or a `.eth` name is fetched block by block from gateways and checked, so five seconds
aborts a slow load. Such a host
resolves to loopback, so `isSafeFaviconUrl` passes it only as the declaring page's own origin; the longer budget
reaches nothing a page could not already load. Real gateways have not measured the number. A capture that still
fails there keeps the site's icon the tab already shows (history's, or this tab's own) instead of the globe: on such
a host a failure means gateways too slow to answer, not a page without an icon.

**An icon on the page's own origin is asked for through the page's session; any other through the default one.**
An installed app's page is served from its pin by its own session's handler, so its icon comes from the same pin,
offline and at once, where the default session would wait on the verifier resolving the name and gateways
answering. An icon on another host stays on the default session, because an app's session refuses a host the app
holds no grant for. Either way the request carries no credentials and no cookies.

**A multi-image `.ico` is cut to the one image closest to 32 px** (`oneIcoImage`), the size a tab draws at twice
the scale, so a site's icon fits what history and the tab list keep (`MAX_HISTORY_FAVICON_CHARS`).

**Not bounded, on purpose for now:** repeated `page-favicon-updated` events per tab (bounded per
event by `MAX_FAVICON_CANDIDATES`, and only public hosts pass the gate; a real bound needs
per-tab state in `../shell/tabs.ts`).

**`faviconCache` is bounded** by entry count and total size, least recently used dropped first
(`favicon-fetch.ts` holds the provisional numbers), because a page can name any number of icon URLs.
It stores only an icon its capture kept, never one that landed after the tab moved to another
origin or a newer icon set.

**[`eth-gateway.ts`](eth-gateway.ts) leaves a gateway address alone when it is not a plain name.** The gateway's own `www` and `dns`
hosts, a bare `eth.limo`, an address with an explicit port, a trailing-dot host, an `xn--` label (the verifier refuses
internationalised names) and anything `dnsName` refuses have no `.eth` address to map to, so the address stays as it is, in a tab or inside a page. Only
`eth.limo` and `eth.link` are known gateways; another is one more entry in `ETH_GATEWAY_SUFFIXES` when a need names it.
The result's host ends in `.eth`, so it is never a gateway address again and a redirect cannot loop.
