# `src/main/preview/`: the tab that shows a kept folder before it is published

**What lives here.** `previewOpen(cid)` of `IPFS_0_2`'s `preview` group and `previewInspect(cid, options?)` and `previewInspectFolder(car, options?)` of its `inspect` group (groups only the browser answers: `../standards/builtin-providers/ipfs-preview.ts` is a core provider, so no installed integration is asked for them). `previewOpen` opens a tab beside the caller's that shows a folder the
caller kept on this computer, marked in the browser's frame as a preview that is not published. `previewInspect` runs such a folder in a view no window holds and answers what the page showed and reported to the caller (below); `previewInspectFolder` does the same for a folder the caller hands in as a CAR, which is never kept. `preview-rules.ts` is the
book of previews open (four on the computer, two for one site), the names a preview has (its session, its address, its short
form) and which requests stay inside it. `preview-serve.ts` is what its address answers: one file of the folder per request, under a
policy that lets a page ask for nothing. `preview-kept.ts` asks the node whether the folder is still kept before a file is
read. `preview-host.ts` is the rules of opening one over a `PreviewSurface` (`preview-ports.ts`): only a folder the asking site
keeps, a preview already open comes forward, a slot is freed once its session is emptied. `preview-surface.ts` and
`preview-session.ts` are the windows, the views and the sessions behind that surface; `preview-tab.ts` wires the tab, and
`install-previews.ts` puts the parts together for the main process. An inspection is six files more: `preview-inspect-rules.ts` (its bounds, the options, the address
of the page in the folder, the record it answers), `preview-inspect-collect.ts` (what the page's console and the session tell it, kept within those bounds, and the record made of it),
`preview-inspect-image.ts` (the ladder of encodings that makes the picture fit), `preview-inspect-host.ts` (the rules: a folder the site keeps or one it hands in, a few at a time, ended and wiped in every outcome),
`preview-folder.ts` (what a folder handed in serves, from its blocks in memory) and `preview-inspect-view.ts` (the view that runs the page and reads it).

**What it depends on.** [`../shell/`](../shell/) (`tabs.ts` to open a tab, `tab-commands.ts` for its place in the strip,
`window-registry.ts` to find the window of the page that asked, `tab-types.ts`, `page-dialogs.ts`, `tab-signals.ts` and
`load-failure.ts` for the tab's wiring); [`../route/own-proxy.ts`](../route/own-proxy.ts) (the session's proxy is its own);
[`../standards/builtin-providers/environment.ts`](../standards/builtin-providers/environment.ts) (the two reads of the node
the host asks of); [`../../protocols/verifier-host/protocol.ts`](../../protocols/verifier-host/protocol.ts) (the reply of a read) and [`code-reads.ts`](../../protocols/verifier-host/code-reads.ts) (a file read from a folder, as a kept folder's is); [`../../protocols/ipfs/`](../../protocols/ipfs/) (`car-blocks.ts` reads and checks the CAR of a folder handed in, `unixfs.ts` opens a path of it);
[`../../loader/serve/content-type.ts`](../../loader/serve/content-type.ts) (the type of a file by its name);
[`../page-tools/screenshot.ts`](../page-tools/screenshot.ts) and [`../page-tools/with-timeout.ts`](../page-tools/with-timeout.ts) (the picture of a page, visible or whole, and a clock for every wait on one: an inspection takes its pictures the way Take a screenshot does); `electron`
(`preview-session.ts`, `preview-surface.ts`, `preview-inspect-view.ts`, `install-previews.ts`).

**What it must never import.** [`../sessions/web-request-owner.ts`](../sessions/web-request-owner.ts) and
[`../sessions/website-sessions.ts`](../sessions/website-sessions.ts): a preview's session is no website's, and nothing that
guards or adjusts a website's requests may reach it. [`../shell/tab-view.ts`](../shell/tab-view.ts) (`wireView`): that
wiring files a page in history, repartitions it and remembers it for the next start, none of which a preview may have.
[`../../renderer/`](../../renderer/) code, and any preload.

**Owner stream.** `shell`.

**Electron dependence.** `preview-rules.ts`, `preview-serve.ts`, `preview-kept.ts`, `preview-host.ts`, `preview-ports.ts`, `preview-folder.ts` and the four
`preview-inspect-` files that are not the view (`-rules`, `-collect`, `-image`, `-host`) do not depend on Electron and would outlive a change of the engine beneath
it. `preview-session.ts`, `preview-surface.ts`, `preview-tab.ts`, `preview-inspect-view.ts` and `install-previews.ts` are tied to it.

## Design notes

**A preview has no way out, and each way is stopped twice.** The page is served under a policy with `connect-src 'none'`,
`form-action 'none'`, `object-src 'none'` and sources of its own files only, and the session that runs it refuses what the
policy does not name.

| Way out | Stopped by |
|---|---|
| `fetch`, XHR, EventSource, beacons, WebTransport | `connect-src 'none'`; the session cancels the request; the proxy leads nowhere |
| WebSocket | `connect-src 'none'`; the session cancels `ws:` and `wss:`; the proxy leads nowhere |
| WebRTC | the page's WebRTC policy is `disable_non_proxied_udp` and its only proxy leads nowhere, loopback included |
| Image, script, style, font, media, frame | the same policy's sources, and the session cancels what leaves the folder |
| A form post | `form-action 'none'`; a navigation away is stopped below |
| Navigation, redirect, a frame that leaves | `will-navigate`, `will-redirect` and `will-frame-navigate` stop any address that is not the folder's own |
| A new window, a link opened with a modifier | the window-open handler denies every one |
| A download | the session cancels it and no download service is given the session |
| A permission or a device | every permission, check and device is denied; screen capture is refused |
| An `http:` address | the session answers it with a refusal |
| A service worker, a resource hint | the policy's `worker-src` and `default-src`; the proxy leads nowhere; the session is emptied at close |
| A typed address | the address bar opens it in a tab of its own, never in the preview |

**The files come from the caller's own space, or from the folder it handed in, and nowhere else.** A read asks the node in the caller's partition, with the caller's
route, for one file of the folder it kept. The node fetches from the network what it lacks, and it has no mode that does not;
what keeps a read on this computer is that the folder's root is pinned (and so every block under it): the root is looked up
before each file is answered, an answer held for three seconds, and a list that cannot be read is no answer. A site that
unpins its folder ends its preview's files at the next request. An inspection of a folder handed in reads no space at all: its CAR is read into memory and every block is checked against its content id (`car-blocks.ts`: one root that is a UnixFS folder or file, every link under it present, no block left over, at most 4096 blocks, a CAR of at most 960 KiB, which is what one chunk of an import holds), and a block it lacks is `unavailable` and asked of no one. It is served through the same `servePreview`, so it has the same policy, the same index and the same listing, and its blocks are dropped when the inspection ends.

**Everything is wiped at close.** A session is in memory and has no cache. When the tab's page is destroyed the session's
connections are closed and its storage is cleared before its slot is handed out again; a session that could not be emptied is
not used again for the life of the process.

**A preview is a tab and nothing more.** It has no history entry, is not restored at the next start, is not put to sleep, is
not bookmarked or duplicated, and its address bar and tab say "Preview" and the folder's short form, never the page's name.
It has no `orivon` object, no grant and no Install.

**An inspection is a preview nobody sees, read back.** `previewInspect` is a group of its own because it returns to the caller what the page
showed, where a preview shows it only to the person. The folder is checked as a preview's is, in the caller's own pins, with the same refusal.
`previewInspectFolder` is there because keeping a folder takes three calls of the `store` group, each of which the person confirms when the caller is an AI agent: looking at a site after every change would ask the person each time. A folder handed in is kept, pinned and written nowhere, so no keeps check applies and the caller can run only bytes it supplied; it takes the same slots as `previewInspect`, so one caller and two on the computer share them, and a call that finds none is refused before the CAR is read. It runs in a
session of the same kind, the same policy and the same hooks, but in a slot of its own: two inspections on the computer and one for a site, in sessions
named `orivon-inspect-<n>`, so an inspection never takes a tab's place and a tab never takes an inspection's. The view is drawn off screen and attached to
no window, so it cannot be seen or heard, and its dialogs are off. A view no window holds has no size of its own, so its viewport is set through the debugger, held until the view ends and set on a blank page before the page that matters loads, so that the page's scripts see the size at their first line; the same session takes the picture. What the page showed is read in an isolated world, apart from the page's own scripts, so a
page that redefines what it reads of itself changes nothing in the answer; what it logged and what its scripts threw is the page's own, told as such. The answer
is bounded in every part (`preview-inspect-rules.ts` holds the numbers, a unit test holds them to the standard's), a line told twice is told once, and what the
bounds leave out is counted. Every document it serves is also sandboxed (scripts, its own origin and forms; no modal, popup or download), because `window.print()` reaches the operating system's print dialog, which the view's dialogs setting does not cover; the engine ignores it and every modal before any platform code runs, on every system, and a tab's preview is not sandboxed. Its view asks for a user's activation before a page may speak or play with sound, since speech goes through the system's voice service outside the muted page audio and an inspection never has an activation. The text and title are read only up to a little over what the answer holds, so a page with a huge body does not send it all before it is cut. A request that leaves the folder is cancelled by the session and reads in `loads` that the preview has no network; a page that never
finishes loading or answering is stopped where it stands (its renderer is ended) and answered as `timeout`, with what was heard so far. The view is destroyed and
its session emptied in every outcome, the deadline included, and a session that could not be emptied is not used again.

**The picture is made to fit.** The visible area or, asked for, the whole page (cut at 4096 pixels a side and 8 million in all) is taken the way Take a screenshot takes it,
then encoded within 256 KiB: PNG when that fits, otherwise JPEG at falling quality and then falling size, never above 2048 pixels on a side. No encoding that fits is no picture.

**The report.** `orivon://report` carries a line when a preview opens, when one is refused and why, and when one closes: how long
it was open, how many files it served and how many requests it turned away. Never a content id. An inspection adds one line when it ends: how it ended (`loaded`,
`failed`, `timeout`, `crashed` or that its session could not be set up), the bytes of its picture, how long it took, and the same two counts.
