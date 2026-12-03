# `src/loader/serve/`: answering a request against the pinned bundle

**What lives here.** `serve.ts` (`createAppRequestHandler`, `fetchThirdParty`,
`resolveVerifiedBundle`, `resolveBundleAtStart`, `verifiedManifestFor`), `page-loads.ts` (the main-frame loads a tab started, kept for the one request each makes, which is how `live-serve.ts` marks a page load for the verifier), `asset.ts` (streams one asset, Range support), `path.ts` (maps a request
path to a pinned asset), `verify.ts` (checks the pin and the manifest at a start, verifies the whole tree), `range.ts` (Range header
parsing), `content-type.ts` (Content-Type from the file extension), `csp.ts` (builds the CSP
header), `pin-coverage.ts` (per-session pin coverage counters), `live-serve.ts` (answers an app not yet
pinned, from its own host or a verifier), `byte-reserve.ts` (how many bytes of files `live-serve.ts` holds whole at once)
and `library-route.ts` (a declared library module of a pinned site served from the shared copy when one is held, and kept
from the site's own file when none is).

**What it depends on.** [`../../contracts/`](../../contracts/), [`../cache/`](../cache/)
(`storage.ts`'s `openAsset`) and [`../leaf-hash.ts`](../leaf-hash.ts). `serve.ts` imports
[`../reach/`](../reach/) for `fetchThirdParty`'s dial; `reach/` imports only `serve.ts`'s types
back (`ReachDial`), so the value dependency runs one way, from `serve/` into `reach/`.

**What it must never import.** `@orivon/shim`, as the parent README says.

`library-route.ts` also reads the reference that names a library from [`../../integrations/library-ref.ts`](../../integrations/library-ref.ts), and takes the shared
copies through the `LibrarySource` it is handed; the store behind it is [`../../main/libraries/`](../../main/libraries/).

## Design notes

`readAsset`'s single failure value, `verifiedManifestFor`'s verification of its own, and which
pinned asset a path answers to (the root, a subdirectory entry, a folder's own `index.html`, the history fallback for a
navigation) are documented on `../cache/storage.ts`'s `readAsset`, `serve.ts` and `path.ts`; the folder rule's reasons are in
[`DESIGN.md`](DESIGN.md).

**A served asset streams from disk; a request costs the bytes it sends.** [`asset.ts`](asset.ts)
streams the requested range in 64 KiB chunks, opening the file only when first read, so neither
a 64 MiB asset nor a Range request into one is held whole, and a HEAD holds no file open. One
open handle serves the whole body, so a file replaced mid-response keeps serving the bytes it
started with; a file whose identity changed after the headers were built, or that is cut short,
fails the body rather than send bytes the headers do not describe.

**A file held whole waits in a line, and the oldest has one file of slack** ([`byte-reserve.ts`](byte-reserve.ts)). An app on an
ordinary host has each file held whole until it is hashed, taken from a shared reserve as its bytes arrive. Files read together
that each hold part of the reserve would wait on each other for room only a finished file frees. So readers wait in a line, and
the oldest may hold the reserve plus one file (the most an app may carry): it has room to finish, and what it gives back lets the
next in line do the same. Room is not guaranteed, because a gathered file can sit waiting to be answered while its bytes stay
held. Every reader, oldest or not, is therefore refused once nothing has been taken or given in the reserve for the wait. Nothing
else limits how long an ordinary host may stay silent, so a later reader with no timer would wait for ever behind a stalled one
while the bytes it holds stay pinned. The verifier's budget differs here: every source under it has a read deadline, so only its
oldest read can be refused. A reader leaves the line once its file is gathered, not when its response is sent, because the ceiling
already bounds what a page that never reads can hold.

**An app's files are verified before its first answer of a run, and its manifest and pin at the start** ([`verify.ts`](verify.ts)).
[`ADR-0007`](../../../docs/decisions/ADR-0007-cached-bundles-served-at-their-own-origin.md) requires the pinned tree to be
re-verified between runs, and [`ADR-0117`](../../../docs/decisions/ADR-0117-an-installed-app-s-files-are-verified-before-its-first-answer-of-a-run-not-at-every-start.md)
says when. A `protocol.handle` registration does not survive a restart (`protocol_registry.cc`: a session's handler map is
process-local), so every run registers each app again. What that needs is the app's manifest, to hydrate its grants and to say what
it serves, so a start checks that the pin's own leaves produce its bundle hash and that the manifest is the file the pin names
(`resolveBundleAtStart`): the manifest is then a leaf of the hash-pinned bundle, and no other file is read. Hashing the rest costs a
read of every file of every installed app (a profile of 35 apps and 810 MB took 4 to 8 s warm), for the few apps a person opens in a
run. So the handler of an app restored at a start holds every request, a third-party one included, until one verification of the
whole tree has said yes (`verifyOnFirstUse`), and the same promise answers every request. An install verifies in full before it
serves, since a fresh install is about to be opened. A file rewritten on disk after its app's check is not caught until the next
run: hashing per request would re-hash an app's whole JS bundle on every navigation, against a threat (write access to a running
browser's profile) with larger consequences than a stale file. The verification of an app that nobody has opened also runs in the
background, one app at a time, once the start has ended (`verifyDeferredTrees`).

**A tree that fails at its first answer denies the origin for the rest of the run.** By then the origin is registered and its
grants hydrated, and a handler that stopped answering would let the origin fall through to the network, which its partition must
never do (`../electron/README.md`). So every request is denied, a third-party one before its grant is asked, and the app's check
record is cleared and a mark is left beside its pin (`LoaderStorage.writeFullCheckMark`). The next start verifies a marked app in
full before it registers it, as an install does; if it still fails it is not served, so its next visit loads it as a website and
reinstalls it, and a passing verification or a reinstall clears the mark. Provisional.

**What the served bundle's CSP admits, and why** ([`csp.ts`](csp.ts)). Set on every served
response (`onHeadersReceived` never fires for one, A110) and rebuilt from the live grants per
request. `csp.ts` gives the reasons for `script-src`'s eval sources and for the `data:`/`blob:`
schemes, and for leaving `'unsafe-inline'` out of `script-src`: an inline `<script>` or event
handler in an app's markup does not run, whoever wrote it. `cspHeaderValue` takes `inlineScripts` for the one
caller whose session loads no extension, a granted local file (`../../main/local-files/`), and adds it there only.

- **`frame-src 'self' data: blob:`, and no third-party frame.** A `data:` or `blob:` frame is
  opaque-origin, gets no preload and inherits this policy (measured), so it can do nothing its
  parent cannot. A live third-party document is a bigger step than any subresource, and nothing
  asks for it.
- **`connect-src`** holds `'self'`, the local schemes, `tcp.connect`'s bare `host:port` sources
  and `https.connect`'s `https://host:port` sources, never a `ws:`/`wss:` source.
  `tcp.connect`'s `*` contributes nothing (A43).
- **A `*` host in `https.connect` emits `https:`** in `connect-src`, `img-src`, `font-src` and
  `media-src`. Every request it admits reaches this app's own `protocol.handle`, workers
  included, and `fetchThirdParty` re-authorises it, still refusing loopback and private
  addresses (measured). A native WebSocket is the one thing the handler cannot re-check, and
  `https:` does not admit `wss:` (measured, `test/app-loading/e2e-served-csp.test.ts`).
- **A `tcp.listen` grant adds `http://localhost:*` and `http://127.0.0.1:*` to
  `img-src` and `media-src`, and to nothing else** (`ownListenerMedia`, ADR-0069; no `[::1]`, which
  CSP's grammar cannot express and Chromium drops with a warning, measured). An app that runs
  its own HTTP server in its page points its `<video>` at it. CSP cannot name the port the
  listener was given, so the policy admits any port and `../../main/sessions/own-listener-media-gate.ts`
  cancels a request to a loopback port the page's own listeners do not hold. `fetch` and sockets
  already go through the broker, and `frame-src` is `web.embed`'s, so neither is widened.
- **An `fs` grant adds the `orivon-file:` scheme to `img-src` and `media-src`, and to nothing else**
  (`appFiles`, ADR-0070). An app's page shows its own files at `/orivon/app/<path>`; the main process
  redirects that request to `orivon-file:` (`../../main/sessions/app-files-by-url.ts`), so the policy
  must admit the scheme. The scheme alone decides nothing: its URLs carry a MAC the main process makes.
- **No `form-action`.** Restricting it would also refuse a form-post sign-in's redirects, and
  would bound nothing: top-level navigation is not governed by CSP (A42).
- **`object-src 'none'`.** `default-src 'self'` alone still admits a same-origin
  `<object>`/`<embed>` document, and Chromium reports such a document's response to
  `onHeadersReceived` as resource type `object` (measured, Electron 44) -- a granted-without-
  install origin's `'unsafe-inline'`-free policy reaches it only because
  `../../main/install/granted-origin-csp.ts`'s own filter and `documentOriginOf` also treat
  `object` as a document type. `object-src 'none'` is the second, unconditional lock: even if
  that filter's document-type list were ever wrong, no such document loads at all.

**A redirect the loader issues carries the destination's policy headers** ([`asset.ts`](asset.ts)'s `redirectResponse`).
`/` answers 302 to an entry in a subdirectory (query kept), and a folder's address without its closing slash answers 302 to its slash form, so the document's relative URLs resolve against its own directory. On a
session with any `webRequest` listener, which is every session of the product, Electron gives the page the
redirect's status and headers together with the final hop's body (measured on 44.0, 44.7 and 45 beta, for fetch,
XHR and navigation), so a bare 302 would load the entry with no served CSP, no nosniff and no isolation. The 302
therefore carries the same `policyHeaders` and content type the file it leads to carries. The `fetch` status still reads 302.
`serve.ts` and `live-serve.ts` are the only places the loader issues a redirect; a third-party hop is passed through
as the host sent it.

**A declared library module is served from the shared copy only after the site's own file has proved the same bytes, and no request waits
on the shared copy.** [`library-route.ts`](library-route.ts) hashes the pinned file a manifest names as a library module, once for
each handler, whether or not a shared copy is held. A site that declares a hash it does not ship therefore learns nothing of what
this computer holds (a kept site can learn it from a download, see the decision record's Consequences). Only then is the shared copy
looked for, in the background and once for each module: it is opened and hashed, or, when none is held, the site's own file is offered
to the store and the copy it becomes is hashed. Until that has found the copy intact, every request is answered from the site's own file,
so the first answers are the same work, with the same bytes and headers, held or not, and a page that fetches the module in a loop drives
a fixed number of hashes for each handler and none for each fetch. Afterwards a request opens the shared copy to describe it and serves it unhashed; a copy
that is no longer the file that was hashed (replaced, or removed) sends the request to the site's own file and starts the search again.
What remains visible to a page is the main process's load while that search runs: one hash of a file of at most 64 MiB when the copy is
held, and a verified write of it into the store plus one hash when none is held, once for each module and handler. A copy found not to hash to its name is marked unusable in the store (nothing is removed, and its entry stays), the site's own file
is served, and the file offered to the store replaces the copy; a copy that cannot be read to its end changes nothing. A copy held when the handler is built is linked at once, before any response exists; one found later is linked when it is first served, and a
response built from the site's own file before then is read from the linked file (`ownFile`). The link replaces the pinned file with the
store's file (`../cache/library-link.ts`), so the bytes are on disk once. A search that ends with no copy to be had (the store refused the file) is not repeated by that handler. A
handler built without a store (a private session) serves every file as pinned.
