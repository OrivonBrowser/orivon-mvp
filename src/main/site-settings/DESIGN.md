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

**The script and image handlers are on the owner only while a rule can block that kind.** `install-content-settings.ts`
registers the response-header handler while the `sites.javascript` default is `block` or any site is stored as blocked
for JavaScript (`SiteSettingsStore.hasBlock`), and the image handler likewise, and re-evaluates on every settings and
site-settings change. With no such rule an image or document request makes no round trip through the main process for them.
