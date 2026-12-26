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

**What it must never import.** `orivon-shim`, as the parent README says.

`library-route.ts` also reads the reference that names a library from [`../../integrations/library-ref.ts`](../../integrations/library-ref.ts), and takes the shared
copies through the `LibrarySource` it is handed; the store behind it is [`../../main/libraries/`](../../main/libraries/).

## Design notes

`readAsset`'s single failure value, `verifiedManifestFor`'s verification of its own, and which
pinned asset a path answers to (the root, a subdirectory entry, a folder's own `index.html`, the history fallback for a
navigation) are documented on `../cache/storage.ts`'s `readAsset`, `serve.ts` and `path.ts`; the folder rule's reasons are in
[`DESIGN.md`](DESIGN.md).

**A served asset streams from disk; a request costs the bytes it sends.** [`asset.ts`](asset.ts)
streams the requested range in 64 KiB chunks, so neither a 64 MiB asset nor a Range request into
one is held whole. The file is opened for each chunk and closed again: a page decides how many
responses it leaves unread, and none of them, a HEAD included, holds a descriptor of the browser.
A file whose identity changed after the headers were built, or that is cut short, fails the body
rather than send bytes the headers do not describe.

**A file held whole waits in a line, and the oldest has one file of slack** ([`byte-reserve.ts`](byte-reserve.ts)). An app on an
ordinary host has each file held whole until it is hashed, taken from a shared reserve as its bytes arrive. Files read together
that each hold part of the reserve would wait on each other for room only a finished file frees. So readers wait in a line, and
the oldest may hold the reserve plus one file (the most an app may carry): it has room to finish, and what it gives back lets the
next in line do the same. Room is not guaranteed, because a gathered file can sit waiting to be answered while its bytes stay
held. Every reader, oldest or not, is therefore refused once nothing has been taken or given in the reserve for the wait. Nothing
else limits how long an ordinary host may stay silent, so a later reader with no timer would wait for ever behind a stalled one
while the bytes it holds stay pinned. The verifier's budget differs here: every source under it has a read deadline, so only its
oldest read can be refused. A reader leaves the line once its file is gathered, but the bytes its response carries stay counted
until the body is read to its end or cancelled, so a page that leaves large responses unread is refused more rather than given
more of this process's memory. Electron reads a body tens of MiB ahead of the page and cancels it when the page goes away, so a
smaller file is given back at once.

**What an app's handler answers on its own** ([`refusal.ts`](refusal.ts)): a refusal, a stopped app and
a file the host would not give all carry `default-src 'none'; sandbox` and `nosniff`, since a document at
the app's origin with no policy of its own would be bound by none of the grants.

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
`serve.ts` and `live-serve.ts` are the only places the loader issues a redirect of its own.

**A declared library module is served from the shared copy only after the site's own file has proved the same bytes, and no request waits
on the shared copy:** [`DESIGN.md`](DESIGN.md) says how.

**A redirect from a third-party host is not passed through as sent** ([`reach-redirect.ts`](reach-redirect.ts)). The
document at the end of a chain gets the headers of the chain's first redirect and none of its own (measured, Electron
44), so a host's redirect keeps only its `Location`, cookies and caching headers (a subresource's also its type). One
that points back to the app's own origin carries the app's own policy headers, and a navigation that came back through
more than one redirect is answered with a page that loads the same address again, with no redirect in front of it.
