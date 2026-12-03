# `src/main/display-capture/`: sharing a screen, and an app's camera, microphone and screen

**What lives here.** Screen sharing for a page in a tab, website or registered app
([ADR-0055](../../../docs/decisions/ADR-0055-a-page-shares-a-screen-only-through-orivon-s-picker-and-only-by-a-call-orivon-makes.md)):
the gate that grants a capture only to the call Orivon's preload makes after the person picked, the picker, and what
the window shows while a share runs.

It also holds the app door of `media.camera`, `media.microphone` and `media.screen`
([ADR-0032](../../../docs/decisions/ADR-0032-camera-microphone-and-clipboard-read-join-the-grant-model.md),
[ADR-0055](../../../docs/decisions/ADR-0055-a-page-shares-a-screen-only-through-orivon-s-picker-and-only-by-a-call-orivon-makes.md)):
a grant in the ledger, offered at install consent with the app's other capabilities, asked at run time when the
manifest declares the kind and none is held, and revocable in Settings like any other.

| File | Job |
|---|---|
| `types.ts` | Pure: the shapes the gate, the picker, the indicators and the app media grants share |
| `display-tickets.ts` | Pure: the one-shot ticket per frame that tells the gate which `media` request with no device type is the call Orivon's preload made after the pick; refuses the first request under a ticket (the preload's canary, or a page's request ahead of it), holds the one that follows the canary's report, allows exactly one, denies the rest, and marks a frame suspect after a request with no ticket |
| `display-asker.ts` | The per-site asker that owns the `media` request with no device type, grants it only against a ticket, answers the `display-capture` check, and after a grant makes sure the display handler took the choice |
| `end-unexpected-capture.ts` | The backstop for a capture that is not the picked one: ends the tab's renderer and logs why |
| `frame-key.ts` | The ticket key of a tab's top frame |
| `display-policy.ts` | Pure: whether a page may be shown the picker (a website unless blocked, an app with its `media.screen` grant; the person's block first for a registered origin that holds no grant) |
| `display-gate.ts` | Pure: from the page's pick to the ticket: who asked, one picker per tab, fresh activation after a refusal (kept across a navigation, for the refused origin), the picker, the arm and called steps |
| `display-ipc.ts` | The tab preload's channels, read strictly: the sender is a tab's top frame, the payload has exactly its keys |
| `display-handler.ts` | What the session's display handler answers: the ticket's choice as Electron's streams; starts the share |
| `share-registry.ts` | The running shares: starts on the display handler's answer (unconfirmed until the preload reports its call received the stream), ends on the tracks of a confirmed share, a failed call, the requester's page, the shown tab's destruction, and Stop; marks a picked tab pending until its share starts |
| `install-display-capture.ts` | Wires the above into the shell: the asker (added first), the handler, the channels, the registry, the page's lifecycle |
| `bindings.ts` | Where the gate finds the picker, the app media grants and the share registry; each refuses until bound |
| `app-media-grants.ts` | Pure: `AppMediaGrants`, the interface the display gate reads. `held` reads the ledger; `request` asks once per page load for a declared kind that is not held |
| `app-media-asker.ts` | Pure: the `SiteAsker` that answers `media` for a registered app's top frame: a device request asks for its kinds, a device check reads `held`, and everything else is `undefined` |
| `install-media-grants.ts` | The installer: builds the grants over the broker and the request-grant flow, binds them where the display gate finds them, and adds the asker to the registry |
| `install-display-ui.ts` | The shell installer for the picker and the indicators: binds the picker the gate asks, and starts what draws a running share |
| `picker/` | The picker: `choose-display-source.ts` (the `ChooseDisplaySource` the gate asks), the `screen-share-picker` overlay (`picker-overlay.ts` with its pure model, view, tab list, source feed and store), and the real wiring (`picker-real.ts`, `picker-platform.ts`); the test build's picker is [`../dev/dev-display-chooser.ts`](../dev/dev-display-chooser.ts) |
| `indicators/` | What shows while a share runs: the sharing bar overlay (`sharing-bar.ts`), the sentences (`shares.ts`), one subscription to the bound registry (`share-events.ts`). The tab badges and the address-bar chip read the registry through `../shell/signals/sharing.ts` and `../shell/state/sharing.ts` |

**What it depends on.** `electron`, [`../channels.ts`](../channels.ts), [`../dev/dev-display-chooser.ts`](../dev/dev-display-chooser.ts) (the test-only picker the installer exposes in an e2e build), [`../sessions/`](../sessions/) (the permission gate and its per-site asker
registry), [`../site-settings/`](../site-settings/) (the `screenShare` kind, the stored block, `isAppOrigin` and `isRegisteredAppOrigin`),
[`../overlays/`](../overlays/) (the picker and the bar), [`../shell/`](../shell/) (the windows, tabs and tab
signals), [`../consent/grant-prompt-origin.ts`](../consent/grant-prompt-origin.ts) (how a site is written for the person) and [`../memory-saver/media-in-use.ts`](../memory-saver/media-in-use.ts). The app door also takes [`../../broker/policy/origin.ts`](../../broker/policy/origin.ts) and [`../consent/request-grant.ts`](../consent/request-grant.ts) (the `DialogCaller` type only: the question itself arrives through the context's `requestGrant`).

**What it must never import.** The renderer, or the rest of [`../consent/`](../consent/) at run time: an app's media grants
reach the gate through `bindings.ts`, bound by `install-media-grants.ts`. The app door (`app-media-*.ts` and
`install-media-grants.ts`) takes nothing of the gate beyond `types.ts` and `bindings.ts`: the question and its dialog
stay the request-grant flow's, so an app's media is asked in the same words and the same panel as its other grants.

**Owner stream.** `shell`.

**Electron dependence.** Tied to Electron. `types.ts`, `bindings.ts`, the ticket rules, and the app door's grants and
asker import no `electron` at runtime and are tested with fakes.

## Design notes

**[`display-tickets.ts`](display-tickets.ts) serves the request that follows the preload's canary, and no other.** Blink hands a
frame's display requests (`getDisplayMedia`, and the legacy `getUserMedia({ chromeMediaSource })`, from any world of the
frame) to the browser one at a time and in the order they were made, the next only once the previous was answered. Main
therefore never holds two of a frame's requests at once, and counting requests cannot tell the preload's from a page's:
a page's request made before the preload's step is first in the queue, and it can reach main late, after the ticket
opened. The preload makes two calls in one synchronous step, a canary (its own world's `getDisplayMedia({ video: true })`)
and then the real call, so nothing can be queued between them. Under an open ticket main refuses the first request at
once (it is the canary, or a page's request ahead of it), holds the one that follows until the preload reports its canary
refused, and from then on holds the one request for the real call. The report is sent when the canary's promise
rejects, and the canary is answered only after every request ahead of it, so by then every request the page made before
the step has been answered, and the next one is the real call. A page's request that reaches main with the ticket open
is the first request and is refused; the canary waits behind it for a report that cannot come, `CANARY_WAIT_MS` later
the ticket ends, and the real call meets no ticket. The real call is then allowed only when the ticket is armed with its
nonce, the canary was reported, the preload said its call was made, and no second request arrived for the quiet window
after the later of the last request and the called message. Two requests, a wrong nonce, a canary report that answers no
refused request, a rejected call (its `failed` report ends a ticket still open), the page ending or the ticket's timeout
deny everything held. A request with no open ticket is refused at once, which is what ends a legacy
`getUserMedia({ chromeMediaSource })` call: Electron gives it the same request as `getDisplayMedia`.

**A share starts unconfirmed, and the preload's report of its own call decides whether the page's renderer ends.** The display
handler runs inside the call that grants the request, so a ticket still waiting for it right after the grant means the granted
request was not a display request, and the asker ends the renderer. The canary rule above is what keeps a page's request from being
served; the confirmation is the backstop for a request it did not account for, which would take the ticket and be served to
the page. The registry therefore starts every share unconfirmed. The preload sends `received` when its own call resolves and `failed`
(with one of four names) when it rejects. Only a confirmed share is ended by the tracks ending. A `failed` with
`NotAllowedError` for an unconfirmed share means the gate refused the preload's call because another request had taken the
ticket: the stream went to the page, and [`end-unexpected-capture.ts`](end-unexpected-capture.ts) ends the renderer with
`forcefullyCrashRenderer`, however late the report comes (a page that blocks its own thread only delays it). Any other name
(`AbortError`, `NotReadableError`, `NotFoundError`) means the capture could not start, a picked window that closed for one, and
only the share ends. An unconfirmed share keeps its indicator until it is confirmed and then ended, Stop (sent again on
confirming, since the preload has no tracks to stop before), or its requester's document ends, so a busy page cannot make the
bar disappear. A reload would leave the old document running until the new one commits, and the page's server sets how long;
the tab shows the sad-tab card, whose text says only that the page stopped working, and another tab in the same renderer
process can go with it. A `NotAllowedError` that is an honest failure after the handler served (a system permission for the
screen that was withdrawn) takes the same path.

**A request that reaches main with no ticket is refused, and the frame is suspect for a while; it never ends a renderer.** An
extension content script's `getDisplayMedia` runs in its own isolated world and a ported app's callback-form
`navigator.webkitGetUserMedia` can reach main with no ticket, so such a request is no sign of a capture the page was handed.
[`display-tickets.ts`](display-tickets.ts) refuses it, marks the frame suspect for `SUSPECT_MS` (provisional; what settles it
is a measured honest page that this refuses), shows no picker and opens no ticket meanwhile, and voids a ticket whose request
is held while the frame is suspect, since that request may be its twin. A new document committing in the tab forgets the
suspicion, so a reload inside the window is not refused. A ticket that ends without the display handler taking it (two
requests, suspicion, a wrong nonce, the early slack, the timeout) lets go of the picked tab's pending mark through `onEnd`, and
the page's destruction does the same through the gate. The display handler voids the ticket when the granted request names a
frame that is gone or is not the tab's top frame any more, so the asker's check after the grant ends no honest renderer.

**The real call is made in the page's world, so the page's `CaptureController` binds.** A controller binds only to the call that
carries it in its options, and the context bridge cannot hand one to the isolated world. The preload's wrapper therefore builds,
from natives captured before any page script ran, a closure that makes the one native call, and the isolated world starts it in
the step that arms the ticket ([`ADR-0061`](../../../docs/decisions/ADR-0061-the-page-s-share-call-runs-in-its-own-world-so-its-capturecontroller-binds.md)).
What keeps the call Orivon's: the options are a prototype-free copy made when the page calls (arrays carry an iterator of their own),
so converting them runs no page code; the controller is checked by the browser; the native promise is read with the captured
`then` after it was given its own constructor and species, and its failure is named by the captured `DOMException` getters, so a
changed `Promise`, `Error` or `DOMException` forges nothing; the isolated world's verdict returns as the result of a bridge call and
settles the page's promise in the turn the call settled, and a share the isolated world could not confirm has its tracks stopped.
The page's promise is the wrapper's, so `setFocusBehavior` finds its window closed (A407).

**On Wayland the picker lists nothing, and the capture asks the system dialog itself.** The desktop portal restores a pick by a monitor's make, model and serial (a window's by app and title), so two identical monitors are one monitor to it: a listing first would hand the capture a stored pick that restores the first of them, whichever the person chose. Share on a Wayland card therefore answers with a source id from [`picker-model.ts`](picker/picker-model.ts)'s `portalSourceId` that the capture never issued, so no stored pick exists for it and the capture opens its own portal session, in which the person chooses. A screen capture's session lists windows and screens together, so the picker offers one "Window or screen" segment there, and a window-only one when the page asked for no monitors; a window picked in it reaches the page as a `monitor` surface, since the source's type is a screen. Each share takes an id never used before: a reused id could hold the previous share's pick and restore it with no dialog. The page's call resolves at the share's first frame, read by the page's world from a clone of the track that nobody else holds: cancelling in the system dialog, or Stop while it is open, ends the track before any frame and the call is refused with `NotAllowedError` (the clone goes with it, so nothing keeps the capture alive); a processor that fails hands the stream over. A window that never paints keeps the call waiting, as it would keep the person waiting on a picture. The preload also holds a second track on the source for the share's life, stopped when the page's tracks have all ended or on Stop. A source with one track and a page that calls `applyConstraints` with another format is restarted by Chromium into a new capture, and a new capture is a new portal session that restores by identity (the first of two identical monitors, or the dialog again); with two tracks the constraints apply to the live capture and nothing restarts, so the capture keeps its full size and rate for the share's life and each track is scaled to its own. A cancel, a Stop or the source ending still ends the share through the tracks the preload reports.

**A tab that is not showing in a window cannot be shared.** Chromium on Linux and Windows refuses to capture the view of a
background tab and the page's call fails with `AbortError` (macOS served such a capture in the end-to-end spec's measurement); the preload tells main when its call failed after the display handler answered, so the
registry never keeps a share that has no track. The gate does not check that a picked tab is showing: the picker has to
offer only tabs that are.

**A shared tab's page reads visible while another tab is in front.** The shared tab stays attached and keeps painting, so [`../shell/tab-visibility.ts`](../shell/tab-visibility.ts) does not tell its page it is hidden while `forCaptured` lists a share for it, and tells it again when the share ends if the tab is still behind; a minimized or hidden window still reads hidden.

**The permission check names the page as its own embedder.** Electron sets `embeddingOrigin` for a top frame too, so only an
embedder that is a different origin refuses the `display-capture` check.

**A tab share's end is read from `isBeingCaptured()` and from the tracks the preload reports.** A browser under automation
that records its views (Playwright's screencast) keeps `isBeingCaptured()` true, so the end-to-end spec proves the share's
end through the preload's report; the registry's own poll is unit-tested.

**A picked tab stays attached from the pick, not from the share.** The share starts only when the display handler answers,
a moment after the person pressed Share, and a person can leave the picked tab in between; a view taken out of the window
then cannot be captured and the page's call fails with `AbortError`. The gate tells the registry to expect the tab under the
ticket's nonce, [`../shell/tab-panes.ts`](../shell/tab-panes.ts) keeps a pending tab's view in the window, and the mark ends
when the share starts, the call is rejected, the page goes away or the ticket's lifetime is over.

**A shared tab keeps being shared when it loads another document.** Chromium keeps capturing a tab across its navigations
(measured), so the registry watches the shown tab only for its destruction or loss of renderer; the requester's navigation
still ends the share, because the page that holds the tracks is gone.

**A refused page keeps its gesture requirement across a navigation that never commits.** `endForTab` aborts the picker and voids the
ticket but keeps the tab's `needsActivation`, so a download or a 204 cannot reopen the picker in a loop; the refusal holds for
the origin it was made on, so a tab that commits another origin starts fresh.

**The app door's installer stands apart from the gate.** The gate may not import `consent/`, so its binding is filled by
[`install-media-grants.ts`](install-media-grants.ts), which may name it. The app door is one place whether the request comes
from a device request or a display request.

**The asker is registered ahead of the per-site asker.** The registry answers with the first asker whose answer is
not `undefined`, in registration order, and the per-site asker refuses every app origin. `shell-installers.ts` keeps
`media-grants` before `site-permissions`, and its test pins the order. The display gate's asker registers before both (`addFirst`) and owns the `media` request that names no device; this asker answers `undefined` for that request, so the two never shadow each other. An asker that is not an app's falls through:
a website, an embed, a request with no device type and every other permission.

**A registered app, not an app that holds a grant.** The asker's test for an app is "holds a grant or is served from
the cache, or has a manifest registered". An app whose person declined everything at install holds no grant, and
must not turn into a website that is asked per site. Site settings do show such an origin as a website, and let the
person store a block for it: that block (the site's own, or the `sites.camera` and `sites.microphone` default) wins
over the app branch, read before any grant is asked, and only for an origin that holds no grant. An origin that holds a grant is the manifest's, never the person's site rule.

**A no is remembered per page load.** The request-grant flow does not record a deny, so a page calling
`getUserMedia` in a loop would raise a question each time. The grants remember a refusal for the kind on the page
the tab shows and forget it on the next document. A grant the person gives later, in the site-info popover, is read
first, so it needs no reload.

**Revoking records a decline** (`permissions.ts`), so after Revoke the next request is refused without a question,
until the person switches it on again in the popover.
