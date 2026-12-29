# `src/loader/electron/`: the Electron-specific machinery

**What lives here.** `fetch.ts` (`Fetch` over Electron `net`, with the redirect rule; while the whole browser is on the tunnel it resolves no name here and signs in to the tunnel's front; while the name relay runs it re-checks a name against the relay's lookup, never this computer's resolver; a name under a found domain is refused before the resolver or the relay's lookup is asked), `request-fetch.ts` (a `fetch` over `net.request` that answers a proxy's challenge itself, which `net.fetch` cannot do for a request without web contents),
`resolve.ts` (DNS through `net.resolveHost`, or the name relay's lookup while it runs, as `fetch.ts`'s re-check before each asset; a name under a found domain is refused before either is asked), `serve.ts` (registers `protocol.handle` for one origin, from its pin or live), `restore.ts` (`restorePinnedServing`: every pinned origin served again at a start, several at a time, and `pruneRestoredApps`: the superseded files removed once the start has ended), `page-load-marks.ts` (notes the main-frame loads and redirects of every tab, from its navigation events), `deferred-verification.ts` (the whole-tree verification of an app restored at a start, held until its first answer), `app-partitions.ts` (which origins have a session of their own, the handler each is answered with, and the preparers that finish
a session before an app is served from it), `unchecked-answers.ts` (the origins a page was answered for with a file the verifier did not say it checked, which the verifier's choice-workers read at the next change of source), `carry-page.ts` (the empty document every served origin answers, which the storage carry opens in
the old session and the shared one) and `reach-route.ts` (the route of an app's third-party reach, and the hosts it never dials, each supplied by
main: `setReachFoundNames` is given the judgement of main's found-domain record, `reachFoundNameOf` its answer for an app's origin, a name found for a carrier the app's route is not, or switched off).

**What it depends on.** `electron`, [`../../contracts/`](../../contracts/),
[`../cache/`](../cache/), [`../serve/`](../serve/), [`../reach/`](../reach/) and
[`../fetch/`](../fetch/) (the `verifier-origin.ts` exception, `fetch/budget.ts`'s type, `fetch/bounded.ts`'s pool) and
[`../../main/route/found-names.ts`](../../main/route/found-names.ts) (`fetch.ts` and `resolve.ts` ask whether a name is under a found domain, and the words of the refusal), [`../../main/route/verifier-name-guard.ts`](../../main/route/verifier-name-guard.ts) (`fetch.ts` asks whether the session's proxy would carry a name the verifier serves before it fetches it) [`../../main/route/path-answer.ts`](../../main/route/path-answer.ts) (for an internet name a resolver above the engine answers, the name chain says whether it is looked up here or dialled on the addresses it gave) and [`../../main/route/own-read-decision.ts`](../../main/route/own-read-decision.ts) (and has the name's front decide it before the read is given its headers, so the read carries the own-read mark).

**What it must never import.** `orivon-shim`, as the parent README says. This is
the one folder in this directory that imports `electron`, and all of it is tied to Electron.

## Design notes

**A session is prepared before its app is served from it.** `prepareAppSession` runs every preparer
`beforeAppSessionServes` was given (main points a routed app's session at its proxy this way) and `serve.ts` awaits it
before `registerAppOrigin`, so no page loads in a session that is not yet as it must be. A preparer that fails stops
the app being served, not the browser: each later load prepares again, and is answered by the app once that works. A preparer is told whether the app is served from its pin or live from the
verifier (`from`): the first live serving of an app that runs in the shared session is where
`../../main/sessions/website-workers.ts` drops the service workers and Cache Storage the origin held as a website.

Why re-registering a handler is idempotent, why the apps are served again at startup, and why
the CSP is read from the live grant ledger on every request (so a revoke narrows the very next
response, and nothing reads grants from disk, A158) are documented in [`serve.ts`](serve.ts) and
[`restore.ts`](restore.ts), on `registerAppOrigin`, `restorePinnedServing` and `liveGrantedPatternsFor`.

**The handler an origin is answered with is kept beside its partition.** `registerAppOrigin` records `origin -> handler`
(`servingHandlerFor`, `servedOrigins`) and `retireAppOrigin` removes it, and `onServingChange` calls its listener when an origin starts or stops
being served, and when it moves between read live and served from its pin (not when its handler is replaced and neither changed). The partition is where the app's own page runs when it has one of its own; the record is
how the same handler answers a request for the origin made anywhere else, which [`../../main/verifier/README.md`](../../main/verifier/README.md) describes.
`fetch.ts` marks every read of a host the verifier serves as the shell's own (`../fetch/own-read.ts`), so a live-served handler's read of the verifier is never answered by a handler.

**`registerAppOrigin` wraps the handler it is given in `answeringCarryPage`, so the one registry answers the carry page.** The storage carry
([`../../main/storage-carry/`](../../main/storage-carry/README.md)) must put a hidden page at an app's origin in two sessions, the partition the app
used to run in and the shared one, and the shell may add no second route to either. The wrapped handler answers GET of one path, which holds a
secret chosen at random per process, with an empty document that repeats the nonce of the query (a nonce of the shape the shell makes, else none), and every other request as the app's handler does. Both the partition's
`protocol.handle` and the record the verifier relay reads hold the wrapped handler, so the page is answered wherever the origin is served.

**When the cached bundle fails verification, nothing is served, and the next visit reinstalls
it.** A handler that denied every request would stop the page loading, so its hint would never
fire and nothing could repair the cache. So an origin whose pin or manifest fails at a start, or
that fails a whole-tree verification before it is registered (an install, or a start after a
failure marked it), is registered and hydrated as nothing: it loads as an ordinary website, its
hint runs `load()`, and [`../cache/install.ts`](../cache/install.ts) rewrites exactly the files
that no longer match. Such a start also leaves the full-check mark, and `load()` then fetches the
bundle again even where the app's name has not moved: a fetch that gives the bundle the pin already
names rewrites the files with no question. The one exception stays fail-closed: an origin already served from cache, or
holding a live grant, this session keeps a handler that denies everything, since its partition
carries authority and must never fall through to whatever the network serves next. That is also
what an app gets whose files fail their check at its first answer of a run
([`deferred-verification.ts`](deferred-verification.ts)): it was registered on the strength of its
manifest, so it is denied until the run ends and verified in full first at the next start.

**The restore runs in the start's tail.** `subsystem.ts` publishes the loader in `afterReady` and calls `restorePinnedServing` in
`afterWindow`, so the first window never waits for the apps and the gate on web pages (`../../main/startup/DESIGN.md`) opens only
once every one is served. A caller that can run earlier than the gate and asks whether an origin is an app finds the answer no.

**The restore serves several origins at once, from pins parsed once.** `restorePinnedServing` takes the list `listPinned` returns (every
`pin.json` read and parsed there) and hands each parsed pin to the origin's registration, so no pin is read again; the origins run
through `fetch/bounded.ts`'s pool, `width` at a time and `widerTo` from the moment the caller's `widenWhen` settles (`subsystem.ts`
gives two, then six from the first window being shown; the loader knows nothing of what the signal is). One origin's failure is logged
and ends only that origin, the results are in the order of the list, and an origin an install served since the list was read is left
as the install made it. The files a later pin superseded are not removed here: `pruneRestoredApps` does it after the start (the boot
lists it as a task for the end of the start, `../../main/startup/DESIGN.md`), each app under its own queue (all entered at once, the
deletions one app at a time), skipping one whose pin is no
longer the one served or whose superseded files this run still answers for.

**A restored app is a registered app from startup.** The app-tab flag
(`src/main/shell/tab-view.ts`'s `appTabArgsFor`) and `orivon.app.manifest()` ask whether the
broker has a manifest for the origin, and a tab's flag is fixed when the tab is built. So
`serveResolved` hands the pinned manifest, proven a leaf of the pin, to
`Broker.app.hydrateFromPinnedManifest`, which also registers it, before any handler exists. That
registration never raises the version floor; the page's hint later replaces it through
`registerApp`, which re-validates the restored grants.

**Why `isOriginServedFromCache` asks Electron's protocol-handler registry instead of the
broker.** `Broker.app.isRegisteredSync` means "a manifest is in the grant ledger", which
`registerApp` sets independently of the scheme actually being intercepted. Showing "local cache,
pinned" for bytes that did not come from it is the false claim ADR-0007 exists to prevent.
