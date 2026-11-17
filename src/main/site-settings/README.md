# `src/main/site-settings/`: what a site may do: per-site permissions, content settings and the prompt that asks

**What lives here.** The per-site permission asker and everything it needs.

| File | What it is |
|---|---|
| `kinds.ts` | `SITE_KINDS`: every kind of thing a site can be asked about or told it may not do, with its label, its setting key, whether a feature enforces it yet and which answers it keeps (`remembers`: screen sharing keeps only a block, so the controller, the store and the review bubble refuse an allow for it) |
| `site-settings-store.ts` | `site-settings.json`: the answer (allow or block) per site and kind; a memory-only variant for a private session |
| `electron-names.ts` | pure: Electron's permission names and details to kinds, and the names `navigator.permissions.query` takes |
| `site-asks-engine.ts` | pure: who may ask, what is remembered, when the person is asked, what the page is told |
| `site-asker.ts` | adapts the engine to the gate's `SiteAsker` |
| `page-access.ts` | per tab, what the current page was asked and answered, for the address bar's chip and its bubble |
| `ask-site.ts` | `askSite(kinds, tab)`: the question under the address bar, through the tab slots; the ask held in main by a random id. `createOfferRestart` is the offer to start Orivon again that follows a grant which turned the graphics mode on, held the same way through one helper (a tab holds at most one) |
| `site-prompt-overlay.ts`, `site-prompt-text.ts` | the `site-prompt` overlay (the question, the offer to restart, and the review bubble under the chip) and the words it shows |
| `webgpu-ask.ts`, `webgpu-ask-ipc.ts` | the question a website's page for WebGPU is asked: the decision (pure) and the IPC channel the page's preload (`../../preload/webgpu-ask.ts`) asks it on |
| `site-settings-controller.ts` | pure: the one door the site-info popup and the Settings page read and change answers through, over the per-site store and the notifications store; only available kinds, never an app's origin |
| `site-permissions-view.ts` | pure: what the popup lists for its one site, and the two things it may do |
| `sites-domain.ts` | the Settings page's `sites` domain: the defaults, the sites with an answer, one site's rows, a change, a reset |
| `site-settings-runner.ts` | builds the controller over the services; one per process |
| `install-site-permissions.ts`, `install-content-settings.ts` | the installers `../shell/shell-installers.ts` runs at start: the permission asker, and the content settings below |
| `popup-policy.ts`, `tab-interaction.ts`, `popup-blocks.ts`, `popup-blocker.ts`, `site-popups.ts` | the pop-up blocker: the rule (pure), when the person last clicked or pressed a key in each tab, what each page tried to open, the join of the three, and the process-wide instance `shell/tab-view.ts` asks from the window-open handler |
| `popups-overlay.ts`, `popups-view.ts` | the `popups-blocked` overlay under the address bar's pop-up chip: the list of refused addresses, opening one on purpose, always allowing the site |
| `content-rules.ts` | pure: which sites have JavaScript, images or sound switched off, and the response header that switches scripts off |
| `effective-page.ts` | pure: the web address whose rules a document follows: a blank or `blob:` page takes the site of the page that opened it, and one whose site cannot be told gets the kind's default |
| `site-content-blocks.ts` | `siteContentBlocks`, the rule and the change signal behind the mark on the address bar's key (`shell/state/content-blocked.ts`) |
| `site-sound.ts` | `siteSound`, the rule `shell/signals/audio.ts` asks when it decides a tab's mute |
| `auto-downloads.ts` | holds a second download a page starts without a click and asks about it as the `autoDownloads` kind |

**What it depends on.** `electron` (types), [`../shell/`](../shell/) (`ShellInstaller`, `ShellServices`, the
window registry, the prompt anchor, `signals/audio.ts`'s `applyMuted`, `open-from-browser.ts`'s `openFromActiveTab`), [`../downloads/`](../downloads/) (`StartInfo`),
[`../sessions/notification-decisions.ts`](../sessions/notification-decisions.ts) (through the runner), [`../sessions/web-request-owner.ts`](../sessions/web-request-owner.ts) (the one owner of the default session's request events), [`../overlays/`](../overlays/) (`requestSlot`),
[`../sessions/site-asks.ts`](../sessions/site-asks.ts) (the registry the asker joins), [`../sessions/top-frame-origin.ts`](../sessions/top-frame-origin.ts) (the top frame a page's message speaks for),
[`../consent/grant-prompt-origin.ts`](../consent/grant-prompt-origin.ts) (how a site is written for the person),
[`../graphics/x11-vulkan-runner.ts`](../graphics/x11-vulkan-runner.ts) (what this run did with the WebGPU-on-X11 setting, and its name, for `install-site-permissions.ts`), [`../launch/relaunch.ts`](../launch/relaunch.ts) (the restart the offer runs), [`../startup/startup-plan.ts`](../startup/startup-plan.ts) (`startupRestoresSession`, whether the next start brings the tabs back),
[`../../broker/policy/origin.ts`](../../broker/policy/origin.ts).

**What it must never import.** [`../shell/tabs.ts`](../shell/tabs.ts) or [`../shell/tab-view.ts`](../shell/tab-view.ts): a feature here
reaches tabs through the `ShellServices` and window registry it is handed.

**Owner stream.** `shell`.

**Electron dependence.** The installers, the overlay, `ask-site.ts` and the asker are tied to Electron; the store, the
engine, `electron-names.ts`, `page-access.ts`, `webgpu-ask.ts` and the prompt text import no `electron` at runtime.

## Design notes

**One answer per site and kind, asked once.** A main frame on an `http(s)` site that does not hold grants is asked
the first time; Allow and Block are both remembered, and closing the prompt decides nothing (the site may ask again
after the next page load, not before). A frame never asks. A `block` default for a kind refuses without asking.

**The check handler never allows on the person's behalf.** It answers `true` only for a stored allow whose site is the
page's own, and a cross-origin frame (which Electron reports with an `embeddingOrigin`) never borrows its embedder's
answer. It notes the allowance on the page's record so the chip can show it, but writes no store.

**A page's own `permissions.query` reads `prompt` where a request would ask.** Electron answers the Permissions API from the
check handler, which can only say true or false, so an undecided kind would read `denied` and a page that checks before it
asks would never ask. The engine's `query` gives the state from the decision a request takes: `granted` for a stored allow,
`denied` for a stored block, a default of block, a question the page closed on this load, a registered app, and a location
allow (the page is told no whatever is stored), `prompt` otherwise, and it reads, never asks, stores or notes. Where a tab is
shown is not a decision, so a tab out of sight still reads `prompt`. The names are `electron-names.ts`'s `queryKindOf`;
notifications are not among them, because their answers are kept in `sessions/site-notifications.ts`. The page-side half is
[`../../preload/permission-query.ts`](../../preload/permission-query.ts), and
[`../sessions/permission-query-ipc.ts`](../sessions/permission-query-ipc.ts) is where main answers it.

**WebGPU is asked from the page, because Electron 44 never reports it.** `setPermissionRequestHandler` is not called for WebGPU, and no permission name covers it, so the kind `webgpu` has no Electron name in `electron-names.ts`. The tab preload wraps `GPU.prototype.requestAdapter` in the page's world ([`../../preload/webgpu-ask.ts`](../../preload/webgpu-ask.ts)); it makes the real call first and tells main only whether an adapter came back. `webgpu-ask.ts` decides, taking the site from the frame the message came from and never from the message, and calls the engine's `request` directly, so the stored answer, a default of block, the tab in front, the page that moves on and a closed question all behave as they do for the camera. With an adapter, the answer decides whether the page keeps it. With none, nobody is asked (the engine still reads a stored answer, which it notes for the address bar's chip and the site popup), except on an X11 session whose run did not start in the graphics mode, outside a private window: there the question carries a restart flag, and a grant sets `graphics.webgpuOnX11` first and then offers the restart. A site that already has an answer is never asked on that path, so a person who turned the mode off is not sent back to it by a site they granted. A page with a real origin that is not a web one (a local file, `file://`) is no website and keeps the adapter Chromium gave it, unasked; a page with an opaque origin (`Content-Security-Policy: sandbox`, a sandboxed `data:` page) gets no adapter and no question, as Chromium refuses an opaque origin every permission, so a site cannot leave the question by sandboxing its own document; a site served over ipfs, ipns, bzz or an `.eth` name runs at an `https:` origin of its own and is asked as any website is. An origin that holds grants is answered `true` unasked, like every kind, unless the person's default for WebGPU is block, which still wins; a stored per-origin answer is never read for it, as for every kind. The wrapper is the question, not a boundary: a page that changes its own globals, a page's frames and workers, a page shown in an embed and an extension's page get the adapter unasked (*provisional*, ADR-0106). The restart offer reuses the overlay's guard: a click or key meant for the page cannot start it. It stays up through the site's own pages, because a game that gets no adapter may move to a page of its own for that and the allow it stored would never offer again, and ends when the tab leaves the site (another origin) or closes; a press on the address bar's chip does not end it, as it does not end a question. A tab holds at most one offer: a grant that finds it up (two calls that shared one question, or a later grant of a site whose answer was reset) neither turns the setting on again nor makes a second. It says what the start that follows brings back when it is made (`reopensAfterRestart`), and decides again what the restart opens when Restart is pressed, from the tab's tunnel choice and the start-up choice as they are then, so a change between the two never opens a site the settings now say not to: the note keeps the words it was shown with. When the start-up choice restores the session, the note says the tabs and windows open again and the restart names no page, because the quit saves the session (with the tab's tunnel choice) and an address on the command line opens the page a second time. When it does not, the note says the site opens again and the restart names it, by its origin alone (a path can hold an invite or a sign-in link, and a command line is readable by every user of the computer). A tab that has a tunnel choice of its own is the exception: a launch tab does not carry it and would fetch the page over the default route, so the restart names no site and the note says nothing of it.

**The script and image handlers are on the owner only while a rule can block that kind.** `install-content-settings.ts`
registers the response-header handler while the `sites.javascript` default is `block` or any site is stored as blocked
for JavaScript (`SiteSettingsStore.hasBlock`), and the image handler likewise, and re-evaluates on every settings and
site-settings change. With no such rule an image or document request makes no round trip through the main process for them.

**Camera and microphone are one question** when a page asks for both, and each is stored. Chromium reports both plain and
system-exclusive MIDI as `midiSysex`, so that request carries the stronger wording and Allow covers both.

**Location is asked, and answered "unavailable".** Orivon has no location provider, so an allowed page still gets a
position error; the prompt says so before the person allows it.

**Notifications are one more kind with their own store.** Their answers stay in `notification-decisions.json`; the controller
reads and writes them through an adapter, so the popup and the Settings list show Notifications beside the rest. A change to
either store reaches the Settings page as `sites.changed`.

**"Default" is not a stored value.** A row's choice is `default`, `allow` or `block`; `default` forgets the answer, so the
setting for the kind decides again. The choice that says what the default already says is offered only while it is what is
stored, so a select never lists two ways to say the same thing.

**An app's origin has no row.** An origin that holds grants is bounded by them; an installed app that holds none is a website here, asked and listed as any site is. The controller lists
no row for an origin that holds grants and refuses to write one, so a stored answer for an origin that later became an app is never shown as if it counted.

**A pop-up is blocked unless the person's own input opened it.** `HandlerDetails` reports no user gesture, so
`popup-policy.ts` uses the person's input instead: a mouse press, a touch when it is lifted or a key press (not an Escape, a modifier alone, a function key or a key held with Control, Alt or Meta; a key is named by `before-input-event` only, so `tab-interaction.ts` reads each keystroke from that event and the `input-event` after it) in the opener's tab within five
seconds (Chromium's own transient-activation lifetime, so a sign-in popup opened after a short network call still
opens) lets one window through; a second needs a new input. Input a script synthesises with `dispatchEvent` never
reaches the browser process, so it counts for nothing. A registered app, a shell page and an
extension are outside the rule. A tab still at a blank or `blob:` address (a popup its opener's script drives) is judged by the site that opened it, in the pop-up blocker, the automatic-download asker and the per-site sound mute alike (`effective-page.ts`); one whose opener cannot be read gets the kind's default, and an automatic download from such a page is refused unasked unless its site allowed it, since there is no page to ask about.

**JavaScript is switched off with a response header, not a view setting.** `webPreferences.javascript` is fixed when a
view is created and a tab outlives its site, so `install-content-settings.ts` adds a second `Content-Security-Policy:
script-src 'none'` header to the page's document and to every frame in it (policies intersect, so it can only remove
what a script may do, and the page's own policy is kept). It covers inline handlers and `javascript:` addresses; it
applies to a response served from the HTTP cache too. A page a service worker answers from its own cache never passes
the header, so a site's service workers are taken off when its JavaScript is blocked (every site's, when blocking
becomes the default): its next page comes from the network, and with scripts blocked no worker registers again.
Images are cancelled at the request. Both settings are the top-level site's and take effect on the
next load, in the default session only: a tab in a partition an app runs in on its own is never touched.

**A site's sound is composed with the tab's mute, never replaced by it.** `mutedFor` in `signals/audio.ts` is the tab's
mute or the site's setting; the tab menu and the speaker badge change the first only. The tab's badge reports a
site-silenced tab as muted by site settings, and does nothing when pressed.

**An automatic download waits by pausing it.** The download service has set the save path by the time `auto-downloads.ts`
hears of a start, so the item is paused rather than deferred; a file small enough to finish before the pause takes
hold is already on disk when the question is answered.
