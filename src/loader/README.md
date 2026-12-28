# `src/loader/`: the app loader

**What lives here.** Manifest discovery at `/.well-known/orivon.json`, asset fetch and cache,
per-version hash pinning, the hash tree a site publishes about its bundle
(`/.well-known/orivon-ddoc.json`), and the update decision (silent / re-consent / capability
prompt / reject).

| Folder | Holds |
|---|---|
| (top level) | `index.ts` (`createLoader`/`load()` orchestration), `update-route.ts` (the update decision once a bundle is in hand, and the integration facts an update carries), `name-update.ts` (a moved name: only the new manifest is fetched, `update-available`, and `applyUpdate` of exactly the offered root), `update-offer.ts` (the ticks a person left on offers), `load-result.ts`, `subsystem.ts`, `dev-serve.ts`, `leaf-hash.ts`, `library-modules.ts` (the shared copies of library modules a manifest declares, and the interface the loader takes them through) and `ddoc-declaration.ts` (used across every folder below) |
| [`manifest/`](manifest/) | Parsing and validating the manifest |
| [`fetch/`](fetch/) | Turning a hint into a validated bundle |
| [`cache/`](cache/) | Writing and pruning what's on disk |
| [`serve/`](serve/) | Answering a request against the pinned bundle |
| [`reach/`](reach/) | The third-party reach path |
| [`electron/`](electron/) | The Electron-specific machinery: `protocol.handle`, `net`, DNS |

**What it depends on.** [`src/contracts/`](../contracts/), [`src/integrations/`](../integrations/) (`library-ref.ts`), [`src/wallet/`](../wallet/) (`key-list.ts`, the path grammar) and [`src/broker/`](../broker/)
(for storage and the grant ledger); `electron/` also reaches [`src/main/route/verifier-name-guard.ts`](../main/route/verifier-name-guard.ts)
(whether the session's proxy would carry a name the verifier serves, before it is fetched).

**What it must never import.** The Node shim, the package [`orivon-shim`](https://github.com/OrivonBrowser/orivon-shim).

**Tied to Electron?** Partly ([`ARCHITECTURE.md`](../../ARCHITECTURE.md) section Where things live):
the update decision is pure policy, fetching and serving the cache are Electron-specific
machinery, and only `electron/` imports `electron`.

**Owner stream.** `loader`, build step 4.

**Never probe automatically.** An unsolicited request to every origin visited is an attributable
*"this visitor runs Orivon"* signal. On a plain `https` site the one discovery trigger is a `<link
rel="orivon-manifest">` hint in HTML already delivered, and the well-known path is fetched
**only after** seeing it. An address the verifier serves has its manifest read on the first visit
instead, through the verifier, as content its name proves (`ADR-0074`; `capability-api.md` section
How a URL becomes an app).

**The update decision is where a silent failure is a security failure.** Its failure mode is "no
prompt appeared", which no manual checklist catches, and the capability at stake is
`tcp.connect *:*`. Re-consent triggers on a **subset check over the granted pattern set**, not on
capability kinds ([`capability-api.md`](../../docs/architecture/capability-api.md) A9 section 2). Two
inputs stop an answered question being asked again, and neither grants anything: a kind switched
off in the site-info popover while unheld (`LoadContext.declinedCapabilities`), and what the
pinned manifest already declared (`previouslyDeclaredPatterns`). A manifest widening a capability
still held always prompts.

**The integration facts an update carries are measured against two baselines, and only one is the person's.**
`integrationsChanged` compares the new manifest with the site's pinned one, which moves with every version the
site accepts: it offers new ids and says what changed since. What a person was asked about is the declaration
they installed, so what an update asks for beyond it is `integrationWideningFrom(installed, offered)`, which a
caller applies to every installed declaration of the origin. A pinned manifest that cannot be read back is never
reported as one that changed nothing: the facts carry `unreadable`, and a changed bundle over it asks a capability
question, because its quota and socket limits cannot be compared.

## Design notes

Topics cited elsewhere as this page's Design notes live with the folder that owns them:

| Topic | Home |
|---|---|
| A bundle streams to staging and is hashed from there, never whole in memory | [`ADR-0009`](../../docs/decisions/ADR-0009-the-bundle-hash-is-an-app-s-content-identity.md)'s streaming amendment, `fetch/asset.ts`, `leaf-hash.ts` |
| Why each fetch stages into an area of its own, and which paths run at once | The paragraph below, `cache/node-staging.ts` |
| Serving streams from disk; when the pinned tree is verified; what the served CSP admits | [`serve/`](serve/README.md) |
| The asset list read off the manifest, and `fetchBundle`'s checks unreachable on purpose | [`fetch/`](fetch/README.md) |
| The third-party reach path, A199's cancellation, A200's allowance | [`reach/`](reach/README.md) |
| Restoring at startup, a pin that fails verification, CSP read per request | [`electron/`](electron/README.md) |
| Why an install never prunes | [`cache/`](cache/README.md) |

**An installed app at a name is offered a move, never taken along (`ADR-0056`).** `load()` of a name
that points at another root fetches that root's manifest alone (`fetch/manifest-at-root.ts`, pinned to the
root) and returns `update-available`; the pin does not move. The bundle is fetched in two cases only: the
manifest is byte-identical to the pinned one (the same files republished, which moves the pin silently when
the bundle hash is equal and is an offer otherwise), and `applyUpdate`, which fetches the offered root, is
refused when the name has moved again, and asserts the content it got is that root. A check is repeated at
most every 30 seconds per origin on a visit, whatever the hourly record says, and one the name did not answer
does not count. An open offer costs only that proof: what a root holds never changes, so its manifest is read once. An address whose content moves under one identity (a feed, which the pin marks `followed`) is
compared by the version its reader named when the pin was written (`ContentAddress.version`) and the one it names now, never by the identity: a moved feed is an offer named by that version, and a followed pin that holds none is read once. Every request of a download of such content names the version beside the root (`pinnedToContent`), and the verifier refuses one whose mount stands at another. It asks the name itself: the record the verifier keeps for a page's requests
(`SITE_TTL_MS`) cannot say whether the name moved, and a stale answer would read as "nothing changed".

**Every fetch of an origin stages into an area of its own (`staging/<area>/<file>`), and so does every atomic write.**
`LoaderStorage.beginStaging` issues the area; it lasts until its owner ends it with `clearStaging` (`clearStagingOf` for a
fetched bundle's entries): `fetchBundle` for a fetch that fails, `install` once the files are committed, and a discard for
a bundle nobody installs. Clearing deletes that area and nothing else, so a fetch finishing, failing or being discarded
never reaches the files of another fetch of the same origin, or a pin, consent or update-check file being written.
Several paths touch one origin's staging at the same time, and the origin queue
(`src/main/install/origin-queue.ts`) holds back only some of them: the first visit's caching starts when the manifest is
read and is not a task of the queue, so it runs beside the question being answered, whose consent record
(`writePending`) is an atomic write through the same folder, as are the pin, ddoc and update-check writes; the caching
fetches again when it follows the app to a new version, after discarding the first result; a keeper's cancel discards
while a download is landing; an update check, `applyUpdate` and the name check's same-manifest fetch run when no visit
holds the queue; and two integration installs of one origin share the integration store's own folder, which no queue
covers. A result its owner declines is ended with `discardFetched`. A crashed run's leftovers are swept: `pruneRestoredApps`
sweeps every area no fetch holds once the next start has ended, and `beginStaging` sweeps before it issues an area too, so they never
outlive the next fetch of their origin.

**A staged file is hashed by reading it back, not as its bytes arrive**, because the leaf
preimage puts the content's length before the content, and a declared `Content-Length` is
advisory.

**The site's published hash tree is carried by the loader and judged by its caller**
([`ADR-0029`](../../docs/decisions/ADR-0029-sites-publish-their-bundle-hash-tree.md),
[`ADR-0074`](../../docs/decisions/ADR-0074-a-published-app-is-asked-about-and-checked-before-its-page-is-entered.md)).
Nothing here reads it to decide anything: `load()` installs as it would without it, and a 404, an unreadable file and a mismatch all pass. A
first visit uses `readManifest` (the manifest alone), `readDeclaration` (the tree alone, compared with the manifest the person was asked about),
`serveLive` (the origin answers from the verifier on its own partition, [`serve/live-serve.ts`](serve/live-serve.ts), until its pin replaces it) and, in the
background, `fetchForInstall` (every file, staged, nothing pinned); `src/main/install/first-visit.ts` compares the downloaded tree with the declaration before
`installFetched` ([`ADR-0075`](../../docs/decisions/ADR-0075-a-published-app-is-let-in-when-allowed-and-each-file-is-checked-as-it-is-served.md)).

**The live handler resolves requests as the pinned one does, and checks them with the verifier.** `serve/live-serve.ts` takes the files the manifest lists
(its entry, its `assets` and the manifest) as the set a page may reach, answers anything else `404`, and asks the verifier for the rest naming the leaf the
declared tree gives each (`EXPECT_LEAF_HEADER`) and the root the manifest came from. It sends the headers a pinned response carries
(`serve/asset.ts`'s `policyHeaders`). A `ddoc-mismatch` or `unverifiable` answer, or a listed file the tree has no leaf for, fails the request, is reported
once through `onBadData`, and ends everything it would serve. The verifier's page for a site it holds back from its server while the person is asked (`FAILURE_HEADER` set to `HELD_FAILURE`) is passed on as it came, with its type and policy and nothing else of its headers, because a failed load would show a person nothing of why; so is the page it wrote for a site it could not load (`VERIFIER_PAGE_HEADER` on a 5xx), for a request that opens a page, while a file that ends so is a failed load; the request for a page the person opened carries `NAVIGATION_HEADER`, which the verifier cannot otherwise tell from a file; and the request for a service worker's script carries `SERVICE_WORKER_HEADER`, since this read replaces the browser's and the verifier refuses a worker's script from a mount nothing checked (`../protocols/verifier-host/serve/README.md`). A file it passes on without the verifier's word `checked` (`LOADED_CHECKED`) is told of through `onUncheckedAnswer`, which `electron/serve.ts` turns into a note in `electron/unchecked-answers.ts`, since a service worker that keeps what it fetches may hold it. For an app on an ordinary site it is also the check: it fetches the file itself (`fetchNetwork`, the loader's own guarded fetch, never through the handler), holds it whole, hashes it, and delivers those bytes. `pending-consent.ts` is what is kept of an allowed, not yet pinned app across a restart.
