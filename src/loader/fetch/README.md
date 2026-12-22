# `src/loader/fetch/`: turning a hint into a validated bundle

**What lives here.** `bundle.ts` (`fetchBundle`, the orchestration), `asset.ts` (the one-asset
fetch and the bundle's bounded pool), `bounded.ts` (the bounded pool itself, which the installed apps' restore runs through too), `budget.ts` (the `Fetch` type, byte cap and idle deadline),
`install-origin.ts` (T12/A46's public-unicast guard), `verifier-origin.ts` (the hosts a protocol
serves, exempt from that guard and given a longer idle deadline), `content-root.ts` (the root-CID
request header, and the other headers shared with the verifier: the mark and run secret by which the main process names a page's partition on its own reads, and the header on every page the verifier writes itself), `own-site-request.ts` (whether the browser's Fetch Metadata says a request for a site's host is the site's own, which the verifier's server and the shell's session both ask), `own-read.ts` (the secret that marks the main process's own reads of a host the verifier serves, so the verifier never hands one to the handler of an app served at that name), `update-check.ts` (the update-check interval and conditional-request validators),
`undeclared-assets.ts` (warning about subresources the manifest doesn't declare), `read-order.ts` (the order the declared files are downloaded in), `page-reads.ts` (whether a live app's pages are still reading) and
`manifest-at-root.ts` (the manifest of the content a root CID names, and nothing else of the bundle; a 404 means "no manifest" only when it echoes that root in the root header, because a name pointing at no content answers 404 too).

**What it depends on.** [`../../contracts/`](../../contracts/), [`../manifest/`](../manifest/),
[`../ddoc-declaration.ts`](../ddoc-declaration.ts) and [`../library-modules.ts`](../library-modules.ts). Value imports run one way into
[`../cache/`](../cache/) (`bundle.ts` reads `LoaderStorage`'s type); `cache/install.ts` imports
`undeclared-assets.ts` back, so the two folders depend on each other in both directions at this
one seam.

**What it must never import.** `@orivon/shim`, as the parent README says.

## Design notes

The install-origin guard, the fetch pool and its deadlines, the same-origin redirect rule, a
root `entry`, HTML served in place of a script, and the undeclared-file warning are each
documented where they are enforced: `install-origin.ts`, `asset.ts`, `budget.ts` (the `Fetch`
type), `../electron/fetch.ts`, `../manifest/manifest.ts` and `undeclared-assets.ts`.

**[`own-site-request.ts`](own-site-request.ts) judges a request by the stamp the shell sets and the headers Chromium sets, never by anything a page can send.** A request is the site's own when the top-level page the stamp names is the site's, or, with no stamp, when Chromium marks it `Sec-Fetch-Site` `same-origin` or `none`, or when it is the navigation of a top-level document (`Sec-Fetch-Mode: navigate`, `Sec-Fetch-Dest: document`) from any site. The stamp comes first because the Fetch Metadata describes a request against the document that made it: a frame of another site that embeds the site makes `same-origin` requests for it, and a sandboxed frame of the site makes `cross-site` ones. The verifier's server hands only such a request to the shell, and the shell's session keeps only such a request out of its HTTP cache, so the two read it through this one function and cannot drift. Another site's page asking for the host is not the site's own, which is what stops it from learning that an app is kept by timing the answer.

**A file that meets a transient fault is fetched again, a bounded number of times.** A gateway's
502/503/504 or a dropped connection ([`budget.ts`](budget.ts) marks the rejection `transient`) is
retried after a pause by [`retry.ts`](retry.ts): three attempts at most (1 s and 3 s apart), or five for a file the verifier serves (1, 3, 10 and 30 s apart: behind it are gateways, a light client and, with the tunnel on, a mixnet, and the verifier host starts again when the tunnel setting changes), the bundle's deadline
cutting a pause short. A 404, a script served as HTML and a byte cap reject at once. A rejection
still marked `transient` after the last attempt means the download failed, not that the bundle is bad.

**[`read-order.ts`](read-order.ts) downloads what the entry page leads to first, on purpose.** A
manifest a publishing tool writes lists its files sorted, so a bundler's numbered chunks come before
the one program the app needs, and a page that starts that program only once it is an app tab (a script that writes the main
script when `process` exists) needs it first on the reload after Allow, while the download is still
reading the chunks in front of it and competing for the link. So the entry is read alone, and the
declared paths that the files read so far name come before the rest, in the order found. **Content
only reorders the declared list**: a name is looked up in the set of declared paths still waiting, so
a path the manifest does not list is never requested, every declared file is requested once, and each
file's checks, caps, retries and failure are its own. Only text the entry led to is read for names
(`.html`, `.htm`, `.js`, `.mjs`, `.css`, at most 1 MiB, at most 32 files), from its staged copy after
the last attempt, so a retried file is never read from a partial one; the bulk of a bundle (images,
fonts, WebAssembly, a program over 1 MiB) is none of these.
The result does not depend on the order: `fetchBundle` returns the entries as the manifest lists them,
and the tree sorts its leaves. The entry alone costs one round trip before the parallel reads begin.

**A first visit's download gives way to the page it runs beside** (`../first-visit.ts`). For an app the verifier serves
it marks each request `x-orivon-priority: background`, which the verifier answers behind the page's own reads
([`../../protocols/resolution/README.md`](../../protocols/resolution/README.md)), and it starts by asking for two files
at once (`BESIDE_PAGE_CONCURRENCY`) rather than `FETCH_CONCURRENCY`: Chromium keeps six connections to one host for the
browser's own requests, the page's live-served files among them, and a large file holds one for as long as it takes, so
four large files left the page two. A file's size is not known before it is asked for, so the limit cannot be on large
files alone. Once the app has been served live and its pages have waited on no file for `PAGE_QUIET_MS`
([`page-reads.ts`](page-reads.ts)), the download asks for `FETCH_CONCURRENCY`, so an app of many small files is not
held to half its speed. It holds to two before Allow too: what is in flight when the tab reloads as the app stays in
flight. A download of an app that is being served live to a page asks for nothing until that page has begun its first
read (`PageReads.began`): a read of the download that starts before it holds a connection, and with a source that reads
a large file's blocks in parallel the page's own files then wait for it; once the page has read, the reads of the
download give way to its own. It stops waiting when the app's serving ends (`endLive`), when the caller leaves, or after
`PAGE_FIRST_READ_MS`, since a page that has not read by then is not coming. One app's page never holds another app's
download: each origin has its own. Two, the quiet time and `PAGE_FIRST_READ_MS` are *provisional*: measurements of real apps would settle them. An ordinary host is
downloaded from as always, and no mark is sent to it. The report's `the download of ... beside its page took` line says
how long each took.

**[`bundle.ts`](bundle.ts) owns one concern**: `(fetch, hintedUrl)` in, a validated bundle out.
TOFU versus `decideUpdate()` is `../index.ts`'s job, and persistence is
[`../cache/install.ts`](../cache/install.ts)'s.

**There is no `assetPaths` parameter anywhere in this directory.** `fetchBundle` reads the file
list off the manifest (`entry` unioned with `assets`,
[`ADR-0011`](../../../docs/decisions/ADR-0011-manifests-declare-their-own-asset-list.md)), since
only it knows the well-known path: a caller of `load()` has nothing but `hintedUrl`. `entry` is
always fetched, because the entry-leaf check needs it.

**Some of `bundle.ts`'s checks are unreachable through the public API, on purpose.** They stay as
defence in depth, in case the computation they guard ever drifts:

- a hostile asset list (a cross-origin URL, path traversal, a case-fold collision, too many
  entries): `../manifest/manifest.ts` refuses each shape first, so the coverage is in
  [`../manifest/tests/manifest.test.ts`](../manifest/tests/manifest.test.ts);
- the entry-leaf check (`ADR-0009` amendment #2): `entryPath` and the asset loop's canonical path
  are the same computation for the entry;
- `bundleTree()`'s case-folding collision check, covered directly in
  [`bundle-hash.test.ts`](../../broker/policy/tests/bundle-hash.test.ts).

A redirect cannot land two declared names on one path either: every asset is pinned under the
url it requested, never `response.url` (A141).

**An installed app is checked for an update at most once an interval, and an unchanged app costs
one small request.** The last check's time is kept per origin
([`update-check.ts`](update-check.ts)), so a restart does not reset it. A 304 always means "the
manifest you have pinned": its validators are stored with the pinned manifest's leaf and sent
only while the pin still holds it. **What this assumes of a publisher:** every release changes
the manifest, at least its `version`; files changed under a byte-identical manifest are not
picked up (A236). A cache that fails verification at start forgets its record, so the next visit
checks, and heals, in full.

**A declared library module the computer holds is staged from the held copy, when the site may be told it was not asked.**
`asset.ts`'s `stageHeldModule` stages a link to the shared file instead of requesting the module, reads it back, and accepts it
only when its bytes hash to the manifest's declared hash, in the same pass that hashes its leaf; anything else is fetched like any
other file. `fetchBundle` is given the shared copies only for a site that is kept or has been answered
(`../library-modules.ts`'s `librariesForKept`, and `Loader.fetchForInstall`'s `answered`): before that, a module that goes
unrequested would tell the site what this computer holds ([`src/main/libraries/`](../../main/libraries/README.md)).
A module staged this way is a declared file like any other for [`read-order.ts`](read-order.ts): it is taken in its turn (earlier when a page
names it), it is WebAssembly and so never read for names, and the entry is still read alone before any module is staged. Nothing is
downloaded for it, so it draws nothing from the download byte budget; its size still counts towards the bundle's limits.
