# Design notes: the grant list and the per-site popover

Why the code here has its shape. Read it only when changing one of these decisions; [README.md](README.md) is the map.

**A row switched off on the Uses page stays listed, off, until the popup closes, and that memory is the popup's.** A revoke removes the
grant, so `broker.use.granted` no longer lists the row; `site-info-ipc.ts` keeps the rows it switched off for this popup
(`switchedOffUses` in `site-uses.ts`) and adds them back, off, to every `SiteInfo` it sends. The same memory is what lets the switch
go back on: main accepts an on only for a row the person switched off in this popup, so a command cannot grant a code by name, and a
new popup starts with none. A row the site was granted again meanwhile is the grant's, and the memory drops it. `siteInfoFor` reads
the grants only for a site that holds some (`hasGrantsSync`), because `granted` would create state for every page the toolbar looks at.

**Each popup's commands are served on its own view, and the sender is checked before anything else.** `site-info-ipc.ts` and `site-info-tab-ipc.ts` register on the `ipc` of the popup's own view, so the handler goes with the view and each window has its own, and both verify `event.senderFrame` before doing anything, because a webContents' handlers hear every frame in it: the popup's top frame by identity (`isFromSiteInfoWindow`), and a committed URL that is the one address the view was built to show, since a `WebFrameMain` reference kept past a navigation Electron re-points elsewhere would otherwise still pass identity alone.
