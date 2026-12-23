# Design notes: preload

Why the code here has its shape. Read it only when changing one of these decisions; [README.md](README.md) is the map.

**[`no-drag-regions.ts`](no-drag-regions.ts) makes every element `no-drag`, on purpose, and that costs a little.** Electron's hit test answers "caption" for the rectangles a page reports, and it runs before the page sees a press, so only a press from the display shows the bug (a debugger click does not). No selector narrower than `*` is complete: a region carves out only boxes that say `no-drag` after it, so any control, custom click target or shadow-tree element inside a drag region would stay dead. Measured on a page that re-lays-out every frame, main-thread time per frame went from 8.4 to 10.1 ms at 3,000 nodes and from 50 to 63 ms at 30,000, with layout and style time unchanged; one fixed, viewport-sized `no-drag` box last in the document recovers none of it at 3,000 nodes, so the cost is a document having any region at all, not the per-element part. A page that does not re-lay-out each frame pays nothing per frame. Detecting a declared drag region first (stylesheets, inline styles) would avoid the cost, and would miss rules a script inserts later.

**[`integration-host-world.ts`](integration-host-world.ts) carries a thrown function's words out beside its code.** A function of an integration that throws is answered with the code it threw (`'unavailable'` for any other) and, when the thrown value is a text or an `Error`, its message, cut at 2,048 characters in the page's own world; [`integration-host-surface.ts`](integration-host-surface.ts) cleans it again (control characters and runs of white space become one space) and posts it as the `detail` of the failed reply. Main writes it to the debugging log for a folder loaded for testing only, and not in a private window ([`../main/integration-host/DESIGN.md`](../main/integration-host/DESIGN.md) says why) and never hands it to the asker, which reads `unavailable` as before. A message that is missing, is no text or cannot be read (a getter that throws) is left out, and the call is answered as it always was, so a bad message can never leave a call waiting for its deadline.

**`mark-face.ts` draws into a span of its own, never into the element.** A page can register `orivon-mark` as a custom element
before the preload runs and read a closed root attached to the element through `ElementInternals.shadowRoot`, and a
declarative closed root the page seeded is adopted by `attachShadow` without an error. The watcher makes a `<span>` inside the
element, attaches the closed root to it, and checks on every scan that the span is still the element's child and carries the
attribute the guard sheet names, drawing a fresh one when the page moved or removed it.
The shared mark sheet is a constructable one the root adopts, never a `<style>` element in it: a page whose policy allows no inline
style refuses the element, and the marks would come out as default buttons. Nothing in the root's `:host` rule varies
with the result: `getComputedStyle` of the host returns every `:host` declaration, and the result is the grant's to give. The
guard sheet is user-origin `!important` and lists properties, never a `:has()` rule, because a `:has()` on ancestors would rewrite
the page's own layout. A page can still hide, cover or distort a mark through an ancestor, which is why a real mark is the one a
trusted press opens a card for.

**Wrapped natives keep their platform face.** `display-capture.ts` leaves `toString`, `name` and the descriptor of `getDisplayMedia` as the platform has them; `webgpu-ask.ts` installs nothing where `GPU` is undefined (an insecure context) or in a subframe; `permission-query.ts` wraps no service worker and no subframe.

## `integration-gui.ts`: a package's own page that calls its drawing declaration's codes

A package that names the declaration drawing its page (`PackageInfo.guiHost`) has that page laid over its tab in the session of that declaration's host (`src/main/integration-host/package-gui.ts`). This preload runs only in that page's main frame, at the address the browser opened (`--orivon-integration-gui-url=`), and stands `window.orivonIntegration` with `version` and `use` and nothing else: the same `installHostApi` as a host page, told it is the calling half, so no `provide`, `condition`, `refusal`, `secrets`, `net`, `router`, tunnel or agent member exists to be reached. Its runtime is made with no code it may provide. Once the surface stands it tells main, which hands over one end of a `MessageChannelMain` port; each `use` and `call-code` travels over that port and is answered by a channel the channel hub opens for the declaration's principal (`channel-hub.ts` `openGui`), through the same broker doors, router, deadlines, rate and an AI agent's floors as a call from the declaration's own page. Main forwards only `use`, `call-code`, `pull` and `cancel` from the page and ends the page on any other message. The port is held in this isolated world, so a document of the same origin (the declaration's own page) cannot observe what the page sends: nothing is written to the origin's storage or its BroadcastChannel by this surface.

**Why [`no-drag-regions.ts`](no-drag-regions.ts) makes every element `no-drag`, and why a thrown function's words travel beside its code:** [DESIGN.md](DESIGN.md).

**[`integration-host-surface.ts`](integration-host-surface.ts)'s `progress` is paced and cleaned in the page's own world before a line
leaves it, for every call alike.** Per call it sends at most four lines in any second and keeps only the latest of those it had to hold
back, so a loop that reports a thousand times a second costs four messages. It does this work for every call in flight, because a call
that skipped it would take measurably less time and so tell its integration that no screen shows it; main drops what nobody listens to. It
forgets a call when its reply or its cancel is posted. The function the integration holds never throws and returns nothing whatever it is
given (`integration-host-world.ts`'s `progressFor` passes strings and numbers on and nothing else). A call from outside the page, in the
component seam, is given a function that does nothing: it serves no load.

**[`webgpu-ask.ts`](webgpu-ask.ts) asks; it does not guard.** It is the question, not a boundary: Electron 44 reports no WebGPU request to the browser process, so this is the one place a request is seen (ADR-0106), and a page that changes its own globals (a `then` on `GPUAdapter.prototype` or `Object.prototype` takes the adapter as Chromium resolves it), a frame, a worker, a page shown in an embed (`<webview>`) and an extension's page all get the adapter unasked (*provisional*).

**The one renderer file a preload imports as text**, [`web3-marks.css`](../renderer/pages/shared/web3-marks.css), is plain CSS with no `@import` and no `url()`, so that it stands alone in another document. Its test serves the import through Vite, and `../renderer/pages/shared/css-text.d.ts` types it.

**[`chrome-object.ts`](chrome-object.ts) runs [`../shared/chrome-object.ts`](../shared/chrome-object.ts)**, the script the main process also runs in a page's frames (`src/main/shell/frame-chrome-object.ts`), because no preload runs in them. Nothing of the browser's crosses.
