# `src/main/preview/`: the tab that shows a kept folder before it is published

**What lives here.** `previewOpen(cid)` of `IPFS_0_2`'s `preview` group (a group only the browser answers: `../standards/builtin-providers/ipfs-preview.ts` is a core provider, so no installed integration is asked for it) opens a tab beside the caller's that shows a folder the
caller kept on this computer, marked in the browser's frame as a preview that is not published. `preview-rules.ts` is the
book of previews open (four on the computer, two for one site), the names a preview has (its session, its address, its short
form) and which requests stay inside it. `preview-serve.ts` is what its address answers: one file of the folder per request, under a
policy that lets a page ask for nothing. `preview-kept.ts` asks the node whether the folder is still kept before a file is
read. `preview-host.ts` is the rules of opening one over a `PreviewSurface` (`preview-ports.ts`): only a folder the asking site
keeps, a preview already open comes forward, a slot is freed once its session is emptied. `preview-surface.ts` and
`preview-session.ts` are the windows, the views and the sessions behind that surface; `preview-tab.ts` wires the tab, and
`install-previews.ts` puts the parts together for the main process.

**What it depends on.** [`../shell/`](../shell/) (`tabs.ts` to open a tab, `tab-commands.ts` for its place in the strip,
`window-registry.ts` to find the window of the page that asked, `tab-types.ts`, `page-dialogs.ts`, `tab-signals.ts` and
`load-failure.ts` for the tab's wiring); [`../route/own-proxy.ts`](../route/own-proxy.ts) (the session's proxy is its own);
[`../standards/builtin-providers/environment.ts`](../standards/builtin-providers/environment.ts) (the two reads of the node
the host asks of); [`../../protocols/verifier-host/protocol.ts`](../../protocols/verifier-host/protocol.ts) (the reply of a read);
[`../../loader/serve/content-type.ts`](../../loader/serve/content-type.ts) (the type of a file by its name); `electron`
(`preview-session.ts`, `preview-surface.ts`, `install-previews.ts`).

**What it must never import.** [`../sessions/web-request-owner.ts`](../sessions/web-request-owner.ts) and
[`../sessions/website-sessions.ts`](../sessions/website-sessions.ts): a preview's session is no website's, and nothing that
guards or adjusts a website's requests may reach it. [`../shell/tab-view.ts`](../shell/tab-view.ts) (`wireView`): that
wiring files a page in history, repartitions it and remembers it for the next start, none of which a preview may have.
[`../../renderer/`](../../renderer/) code, and any preload.

**Owner stream.** `shell`.

**Electron dependence.** `preview-rules.ts`, `preview-serve.ts`, `preview-kept.ts`, `preview-host.ts` and `preview-ports.ts` do
not depend on Electron and would outlive a change of the engine beneath it. `preview-session.ts`, `preview-surface.ts`,
`preview-tab.ts` and `install-previews.ts` are tied to it.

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

**The files come from the caller's own space and nowhere else.** A read asks the node in the caller's partition, with the caller's
route, for one file of the folder it kept. The node fetches from the network what it lacks, and it has no mode that does not;
what keeps a read on this computer is that the folder's root is pinned (and so every block under it): the root is looked up
before each file is answered, an answer held for three seconds, and a list that cannot be read is no answer. A site that
unpins its folder ends its preview's files at the next request.

**Everything is wiped at close.** A session is in memory and has no cache. When the tab's page is destroyed the session's
connections are closed and its storage is cleared before its slot is handed out again; a session that could not be emptied is
not used again for the life of the process.

**A preview is a tab and nothing more.** It has no history entry, is not restored at the next start, is not put to sleep, is
not bookmarked or duplicated, and its address bar and tab say "Preview" and the folder's short form, never the page's name.
It has no `orivon` object, no grant and no Install.

**The report.** `orivon://report` carries a line when a preview opens, when one is refused and why, and when one closes: how long
it was open, how many files it served and how many requests it turned away. Never a content id.
