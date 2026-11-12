# `src/main/site-storage/`: a site's browser storage, reached from a hidden document of its own origin

**What lives here.** `storage-document.ts` opens a hidden, offscreen document whose origin is a site's origin
(`openStorageDocument(session, origin)`), runs code in it, and destroys it. `storage-session.ts` finds the session
that site's own tab runs in (`storageSessionFor(origin)`). `site-storage-test-seam.ts` and
`install-site-storage-seam.ts` are the test build's `globalThis.__orivonDevSiteStorage` (`peek`, `poke`, `export`,
`import`): an ordinary build contains none of it (`npm run check:dev-grant-absent`).

`site-storage-runner.ts` copies a site's cookies, local storage and IndexedDB out to a `StorageSink` and back from a
`StorageSource` (`exportSiteStorage`, `importSiteStorage`), and checks a copy without writing it (`checkSiteStorage`); `site-storage-format.ts` is the pure part of it: the file
names, the limits and the checks that decide whether files read back are a copy. The format is specified in
[`docs/architecture/site-export-format.md`](../../../docs/architecture/site-export-format.md).

`storage-kept.ts` is a third that runs there, the one question "does this origin keep anything" (a cookie, a local storage key, a database or a cache), and `storage-kept-runner.ts` asks it with the cookies of the session (`siteKeepsData`), which the verifier's hold on a site that keeps data reads. `structured-codec.ts` and `storage-agent.ts` are the two functions that run inside that document: the first is the
lossless encoding of structured-clone data, the second reads and writes the origin's IndexedDB and local storage with it.

**Tied to Electron**, except `structured-codec.ts`, `storage-agent.ts` and `storage-kept.ts`, which are durable: plain JavaScript for any web context. An offscreen `WebContentsView` and Electron sessions. Owner stream: `shell`.

**What it depends on.** `electron`, `node:fs/promises` (the test seam only), [`../shell/lock-navigation.ts`](../shell/lock-navigation.ts),
[`../shell/app-session.ts`](../shell/app-session.ts), [`../shell/tab-partition.ts`](../shell/tab-partition.ts), [`../route/site-routes.ts`](../route/site-routes.ts), [`../../broker/grants/origin-hash.ts`](../../broker/grants/origin-hash.ts),
[`../../loader/cache/node-storage.ts`](../../loader/cache/node-storage.ts).

**What it must never import.** [`src/renderer/`](../../renderer/) code, and broker internals beyond the partition
name. It changes no handler of any session: the session it is given may be the shared default one.

## Design notes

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

- **`structuredCodec` and `installStorageAgent` are self-contained, on purpose.** Both run inside the hidden document, which
  has no module system, so each is sent as its own source (`Function.prototype.toString`; `storageAgentSource()` joins
  them) and declares every helper inside its body: no import, no module-level value. A free variable would fail only at
  run time inside the document, so each test file also runs the function from its source in a fresh context that holds
  only web globals. The agent takes the codec as an argument for the same reason.
- **The encoding, `orivon-structured/1`.** JSON, because the document answers through `executeJavaScriptInIsolatedWorld`
  and the copy is written to a file. A plain object is a JSON object whose keys beginning with `$` get one more `$`, so the
  one key `$t` marks a tagged value (`date`, `re`, `ab`, `typed`, `dv`, `blob`, `file`, `map`, `set`, `arr`, `num`, `bigint`,
  `undef`, `ref`, `skip`) and nothing a page stored can pass for one. A dense array of ordinary values is a JSON array;
  an array with holes or properties is tagged `arr`. Every object is numbered in the order it is met (a depth-first walk
  that both sides repeat), and a second visit is `{ $t: 'ref', id }`, so shared values stay shared and cycles close.
  A typed array or a DataView carries its offset and length over a buffer that is written once, so views of one buffer
  still share it. A value structured clone cannot carry (a `CryptoKey`, a file handle, a function, an error, anything
  deeper than `maxDepth`, a blob that cannot be read) is written as `skip`, decoded as `undefined` and listed with its path; encoding never throws for it.
  Decoding never evaluates anything, allocates only from checked sizes and refuses data nested deeper than `maxDepth`; the
  encoder writes nothing at that depth but a `skip`, so what it produces always decodes.
- **A page is limited by the bytes it encodes, not by its records.** A value can hold a Blob, which is read
  asynchronously and written as base64, so its size is known only after encoding. `readStore` reads a few records in one
  transaction (nothing else is awaited inside it, or the transaction would close), encodes them, and stops once the page
  holds `maxBytes`; one record always goes in, so a record larger than the limit still moves the page on. The next
  page starts after the last key, a key that is itself encoded, so a Date, binary or compound key pages the same way.
- **`clear` does not wait for a tab that keeps a database open.** A deletion another connection holds up is reported in
  `blocked` after two seconds and stays queued, so an import can tell the person to close the site instead of hanging.
- **The runner reads the whole copy before it clears anything.** An import first reads every file, checks it with
  `site-storage-format.ts` and decodes every value with the codec in the main process and checks what IndexedDB will
  want of them (a valid key in a store without a key path, a key at the key path of a store without a key counter), so
  a copy that cannot be read whole is refused with the site untouched. It hashes each page and refuses the import if a
  page read again is not the file it checked. Only then does it ask `mayWrite` (the caller's last check that no tab of
  the site has opened), clear, and write. The clearing is `session.clearData` for the origin's local storage and
  IndexedDB and the removal of the host's cookies (below), then the agent's `clear` for what is left and to report a
  database a connection still holds. A failure after the clearing says `cleared`, because the old storage is already
  gone.
- **Calls into the document carry JSON strings, both ways.** A call is `JSON.parse` of a string literal, so a key named
  `__proto__` in a page is data, and the answer is a string the runner parses once: the page crosses
  `executeJavaScriptInIsolatedWorld` as text, not as a cloned object graph. A page ends at 4 MiB of JSON, and a page of
  an import is split again into calls of about that size.
- **Cookies are listed with the session's `domain` filter, not a URL.** A URL lists only the cookies whose path
  covers `/`. The filter returns the host's cookies and its subdomains'; `storedCookieFor` keeps those whose domain
  is exactly the host (the session reports a host-only cookie's domain as the bare host) and leaves out session cookies,
  which a profile does not carry over.
- **Cookies are removed one by one, not with `clearData`.** Electron removes origin-filtered cookies for the whole
  registrable domain, which would sign the person out of every sibling site (every `*.ipfs.orivon` site shares one). The
  runner clears local storage and IndexedDB with `clearData`, then removes the cookies whose domain is exactly the host.
- **A page and a store are numbered, never named, in a path.** A database or store name is any string a site chose; its
  position in `index.json` is what the path holds, so no name reaches a path (`isStoragePath` is the whole check).
