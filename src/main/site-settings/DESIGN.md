# `src/main/site-settings/`: design notes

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
