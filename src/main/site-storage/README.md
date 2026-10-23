# `src/main/site-storage/`: a site's browser storage, reached from a hidden document of its own origin

**What lives here.** `storage-document.ts` opens a hidden, offscreen document whose origin is a site's origin
(`openStorageDocument(session, origin)`), runs code in it, and destroys it. `storage-session.ts` finds the session
that site's own tab runs in (`storageSessionFor(origin)`). `site-storage-test-seam.ts` and
`install-site-storage-seam.ts` are the test build's `globalThis.__orivonDevSiteStorage` (`peek`, `poke`): an
ordinary build contains none of it (`npm run check:dev-grant-absent`).

**Tied to Electron, entirely.** An offscreen `WebContentsView` and Electron sessions. Owner stream: `shell`.

**What it depends on.** `electron`, [`../shell/lock-navigation.ts`](../shell/lock-navigation.ts),
[`../shell/tab-partition.ts`](../shell/tab-partition.ts), [`../route/site-routes.ts`](../route/site-routes.ts), [`../../broker/grants/origin-hash.ts`](../../broker/grants/origin-hash.ts),
[`../../loader/cache/node-storage.ts`](../../loader/cache/node-storage.ts).

**What it must never import.** [`src/renderer/`](../../renderer/) code, and broker internals beyond the partition
name. It changes no handler of any session: the session it is given may be the shared default one.

## Design notes (provisional until the storage export ADR settles the format)

- **The mechanism.** The document is loaded with `loadURL(<empty data document>, { baseURLForDataURL: '<origin>/' })`,
  the way [`../sessions/web-context-host.ts`](../sessions/web-context-host.ts) builds an isolated web context. The
  document's `self.origin` is then the site's origin, so the web platform's own `localStorage`, `indexedDB` and
  `document.cookie` are that origin's, in the session the view was created in. The check `self.origin === origin` runs
  before anything else, and a document that settles elsewhere is destroyed.
- **Measured.** `test/shell-pages/e2e-site-storage-reach.test.ts` proves, for a loopback site holding a grant in the
  shared default session and for an IPFS app kept offline in its own partition, that the document reads the local
  storage, IndexedDB (a `Date` included) and cookie names the site's own tab wrote, and that a key it writes is read by
  the reopened site. No tab appears, no web contents outlives `close`, and the document's main world has no
  `window.orivon`. So no fallback to "storage only for sites with their own session" is needed in this build.
  Windows and macOS are not measured here: a practice test owes that.
- **Isolation.** The view is sandboxed, context-isolated, has no preload and no Node, mutes audio, refuses dialogs and
  non-proxied WebRTC, and locks navigation. Code runs in an isolated world (`STORAGE_WORLD_ID` 1004; others in use: storage
  estimate 1000, leaving fullscreen 1001, page tools 1002, find 1003), so the page's own scripts and an extension's
  content scripts share no globals with it. A call or the load
  gives up after 30 s, and rejects when the renderer process is gone.
- **One document per origin.** A second `openStorageDocument` for an origin waits for the first to close.
  `isStorageDocument(contents)` lets a count of a site's pages leave the document out, and `storageDocumentOpen(origin)`
  tells a delete to wait for a copy.
- **Which session.** The app partition when the origin's pin is on disk; else the partition its tab would run in
  (`partitionForTarget`: the app partition of an app being served before its pin lands, or the tunnel profile of a
  website that has one, prepared as a tab prepares it); else the shared default session. A partition is fetched only
  for an origin that has one, so asking about an unknown origin creates nothing.
