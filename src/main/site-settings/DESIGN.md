# Design notes: site-settings

Why the code here has its shape. Read it only when changing one of these decisions; [README.md](README.md) is the map.

**WebGPU is asked from the page, because Electron 44 never reports it.** `setPermissionRequestHandler` is not called for WebGPU, and no permission name covers it, so the kind `webgpu` has no Electron name in `electron-names.ts`. The tab preload wraps `GPU.prototype.requestAdapter` in the page's world ([`../../preload/webgpu-ask.ts`](../../preload/webgpu-ask.ts)); it makes the real call first and tells main only whether an adapter came back. `webgpu-ask.ts` decides, taking the site from the frame the message came from and never from the message, and calls the engine's `request` directly, so the stored answer, a default of block, the tab in front, the page that moves on and a closed question all behave as they do for the camera. With an adapter, the answer decides whether the page keeps it. With none, nobody is asked (the engine still reads a stored answer, which it notes for the address bar's chip and the site popup), except on an X11 session whose run did not start in the graphics mode, outside a private window: there the question carries a restart flag, and a grant sets `graphics.webgpuOnX11` first and then offers the restart. A site that already has an answer is never asked on that path, so a person who turned the mode off is not sent back to it by a site they granted. A page with a real origin that is not a web one (a local file, `file://`) is no website and keeps the adapter Chromium gave it, unasked; a page with an opaque origin (`Content-Security-Policy: sandbox`, a sandboxed `data:` page) gets no adapter and no question, as Chromium refuses an opaque origin every permission, so a site cannot leave the question by sandboxing its own document; a site served over ipfs, ipns, bzz or an `.eth` name runs at an `https:` origin of its own and is asked as any website is. An origin that holds grants is answered `true` unasked, like every kind, unless the person's default for WebGPU is block, which still wins; a stored per-origin answer is never read for it, as for every kind. The wrapper is the question, not a boundary: a page that changes its own globals, a page's frames and workers, a page shown in an embed and an extension's page get the adapter unasked (*provisional*, ADR-0106). The restart offer reuses the overlay's guard: a click or key meant for the page cannot start it. It stays up through the site's own pages, because a game that gets no adapter may move to a page of its own for that and the allow it stored would never offer again, and ends when the tab leaves the site (another origin) or closes; a press on the address bar's chip does not end it, as it does not end a question. A tab holds at most one offer: a grant that finds it up (two calls that shared one question, or a later grant of a site whose answer was reset) neither turns the setting on again nor makes a second. It says what the start that follows brings back when it is made (`reopensAfterRestart`), and decides again what the restart opens when Restart is pressed, from the tab's tunnel choice and the start-up choice as they are then, so a change between the two never opens a site the settings now say not to: the note keeps the words it was shown with. When the start-up choice restores the session, the note says the tabs and windows open again and the restart names no page, because the quit saves the session (with the tab's tunnel choice) and an address on the command line opens the page a second time. When it does not, the note says the site opens again and the restart names it, by its origin alone (a path can hold an invite or a sign-in link, and a command line is readable by every user of the computer). A tab that has a tunnel choice of its own is the exception: a launch tab does not carry it and would fetch the page over the default route, so the restart names no site and the note says nothing of it.

## A grant takes no ordinary web function away

The rule goes one way: a permission of Orivon's may leave a site more than a website has, never less
([ADR-0133](../../../docs/decisions/ADR-0133-an-orivon-permission-takes-no-ordinary-web-function-away.md)).

- **An app is asked, listed and blocked as a website is** for camera, microphone, location, clipboard, MIDI, idle
  detection, window management, notifications and devices.
- **A kind its manifest declares** (camera, microphone, screen, HID: `declaresCapability` in `app-origin.ts`) is its
  grant's to answer. The controller offers no allow for it and lists a row only for a block, which wins over the grant.
  Until the app registers in this run, an app on record has each of these kinds answered "no" rather than asked.
- **What an app has beyond a website stays**: WebGPU with no question, pop-ups with no click, and repeat downloads.
  Only the person's own block stops them: the site set to "Block", or the default for all sites where that default is a
  block ("Ask" and "only after a click" are not).
- **A website that becomes an app keeps its stored answers**: they are the person's about that origin.
- **Removing an app's data forgets its answers**; a website keeps its own, as its data is not its permissions.
- **JavaScript cannot be switched off for an app served from its pinned files**: the header that does it goes on
  responses from the network, and the loader answers those pages itself. Such an app has no JavaScript row, rather than
  one that does nothing. A block of images or sound does reach it.

**JavaScript is switched off with a response header, not a view setting.** `webPreferences.javascript` is fixed when a
view is created and a tab outlives its site, so `install-content-settings.ts` adds a second `Content-Security-Policy:
script-src 'none'` header to the page's document and to every document in it, a frame's or an `<object>`'s (policies intersect, so it can only remove
what a script may do, and the page's own policy is kept). It covers inline handlers and `javascript:` addresses; it
applies to a response served from the HTTP cache too. A page a service worker answers from its own cache never passes
the header, so a site's service workers are taken off when its JavaScript is blocked (every site's, when blocking
becomes the default): its next page comes from the network. A page open from before the block can still register
one, so a registration at a blocked site is taken off as it completes, and a session first seen later has the blocked
sites' workers taken off then, or, while blocking is the default, those of every site not allowed. Both spellings of a host name, with and without the trailing dot, are cleared.
A site's workers are cleared with `clearData`, which also takes those of third parties framed in the site (stored
under it, and kept by `clearStorageData`).
Images are cancelled at the request. Both settings are the top-level site's and take effect on the
next load, in the default, tunnel and app sessions.

**The script and image handlers are on the owner only while a rule can block that kind.** `install-content-settings.ts`
registers the response-header handler while the `sites.javascript` default is `block` or any site is stored as blocked
for JavaScript (`SiteSettingsStore.hasBlock`), and the image handler likewise, and re-evaluates on every settings and
site-settings change. With no such rule an image or document request makes no round trip through the main process for them.

## A blocked automatic download

Block refuses the first unclicked download of a page load too, the site's own setting for any page and the default for a
website (an app keeps its first under the default). A page that loads itself again with nothing pressed is the same visit,
so it is not given another first one; a load the browser starts, or one after a press, starts over.
