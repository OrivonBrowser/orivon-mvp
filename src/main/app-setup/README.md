# `src/main/app-setup/`: what a tab shows while an app's first visit runs

**What lives here.** The shell's side of a published app's first visit
([`ADR-0076`](../../../docs/decisions/ADR-0076-a-first-visit-loads-as-a-website-while-the-app-is-asked-about-and-cached.md), which builds on
[`ADR-0075`](../../../docs/decisions/ADR-0075-a-published-app-is-let-in-when-allowed-and-each-file-is-checked-as-it-is-served.md)).
The order itself (the page loads, ask and cache beside it, reload as the app once something is granted, check each file, pin) is [`../install/first-visit.ts`](../install/first-visit.ts); this folder is
what the person sees and how a tab is sent into the app. `block-tabs.ts` covers the tabs of an app found bad, and `pages-of-origin.ts` finds every page of its origin. `first-visit-hook.ts` is the default session's `onBeforeRequest`
handler that notices a tab's top-level GET to an origin Orivon has never held and starts the visit beside it, `tab-host.ts` is the way a visit enters or leaves one tab,
`tab-screens.ts` is the cover and the sheets for one tab (an app update's "Updating" cover and its reload under it too, asked by [`../install/update-cover.ts`](../install/update-cover.ts)), `cover-ended-tabs.ts` covers the tabs a first serving ends, `setup-sheet-overlay.ts` is the sheet (a security warning, or "Couldn't download" with Try again; each notes its failure as it is shown and offers Report this problem, opening the report form there), `setup-text.ts` is every word on
them and the failure each sheet notes, `install-app-setup.ts` wires the hook, and `tab-setup-ref.ts` holds what the visit reads from the shell, `entry-changes.ts` tells the chrome an app's permissions changed so its key asks again for its dot (the screens, and the first visit that `../install/app-install-subsystem.ts` builds). The cover is the loading-screen overlay,
shown only under a sheet ([`../loading-screen/`](../loading-screen/README.md)); the sheet's page is [`../../renderer/overlay/app-setup/`](../../renderer/overlay/app-setup/).

**What it depends on.** [`../install/`](../install/) (`first-visit.ts` types), [`../diagnostics/`](../diagnostics/) (`problem-hook.ts` and the type of a note), [`../loading-screen/`](../loading-screen/) (the cover's overlay name and
the claim that keeps the protocol's own screen off), [`../overlays/`](../overlays/) (`requestSlot`), [`../integration-host/host-view.ts`](../integration-host/host-view.ts)'s `isIntegrationHost`,
[`../shell/`](../shell/) (`navigation-hold.ts`, `window-registry.ts`, `home.ts`, types of the tab), [`../sessions/web-request-owner.ts`](../sessions/web-request-owner.ts),
[`../verifier/verifier-subsystem.ts`](../verifier/verifier-subsystem.ts)'s `verifiedHostFilter` and `uncheckedSourceNow`, [`../verifier/loaded-under-origin.ts`](../verifier/loaded-under-origin.ts) (which integration served the page a question is put on),
[`../../loader/fetch/verifier-origin.ts`](../../loader/fetch/verifier-origin.ts), `../registry.ts` (`windowForSender`).

**What it must never import.** The loader's or the broker's code, other than types: what to ask and what to install is decided in `../install/`.

**Tied to Electron.** The hook, the installer and the sheet's overlay; `tab-screens.ts` and `setup-text.ts` need only `WebContents`' events and are tested with fakes.

**Owner stream.** `loader`. Maintenance only.

## Design notes

**The first page is never held.** The request goes on in `onBeforeRequest` and the page loads as the ordinary website it is, in the default session, with no
grants and no Node globals; the visit runs beside it. The ways out of the visit: leave the page as it is (a site that is no app, a question closed with every switch off, a block's sheet read), or
send the tab, through the address bar's own path, to the address its page is at by then while that is still the app's origin (something was granted), so the tab swaps to the view an app needs before the page loads again, now as the app.

**The visit follows the tab, not the page.** A question about a page that has not committed cannot ask the page which origin it is on, so the tab
counts as still there until it starts a navigation to another origin, commits a document of one (a redirect, or a navigation that started before the
screens were built) or is destroyed (`TabScreens.moved`). The screens are built as soon as the visit is possible, before the origin is looked up,
and a hint-started visit also asks its page's main frame for its origin.

**A hint-started visit leaves its page running too.** A page on an ordinary https site reports its manifest hint after it has loaded; the visit then asks beside the running page, and a grant loads the address again as the app. Contents that no window holds as a tab have no screens to draw: the question is the only screen there, and entering reloads them.

**Nothing acts on a tab the person left.** `navigate`, `leavePage` and `stop` end the screens first, then act only if the tab is still where the visit began; `signal` aborts the caching when it is not. A block that finds bad data before the answer withdraws the question too (`DialogCaller.signal`), so the warning has the tab to itself.

**A bad app's pages are found in every session.** `pages-of-origin.ts` lists the pages of the origin in the app's own partition, if it has one, and every page that shows an address of the origin in any session, since an app that runs in the shared session has no partition of its own to list; the block stops and closes each. The hidden documents of an integration's host are not among them.

**A bad app's tabs are named, not only found.** `block-tabs.ts` finds tabs by the address they show, and adds the tab the visit let in by reference
(`TabScreens.tab()`): its first page may have failed to load, so it shows no address of the origin, and entering swapped its contents for ones in the
session the app runs in. The named tab is left alone once it shows another origin: the person has moved on in it. Each is stopped, emptied in place, covered with the sheet, and sent back or home when the person has read it.
