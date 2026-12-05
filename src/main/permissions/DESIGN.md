# Design notes: the grant list and the per-site popover

Why the code here has its shape. Read it only when changing one of these decisions; [README.md](README.md) is the map.

**A row switched off on the Uses page stays listed, off, until the popup closes, and that memory is the popup's.** A revoke removes the
grant, so `broker.use.granted` no longer lists the row; `site-info-ipc.ts` keeps the rows it switched off for this popup
(`switchedOffUses` in `site-uses.ts`) and adds them back, off, to every `SiteInfo` it sends. The same memory is what lets the switch
go back on: main accepts an on only for a row the person switched off in this popup, so a command cannot grant a code by name, and a
new popup starts with none. A row the site was granted again meanwhile is the grant's, and the memory drops it. `siteInfoFor` reads
the grants only for a site that holds some (`hasGrantsSync`), because `granted` would create state for every page the toolbar looks at.

**Each popup's commands are served on its own view, and the sender is checked before anything else.** `site-info-ipc.ts` and `site-info-tab-ipc.ts` register on the `ipc` of the popup's own view, so the handler goes with the view and each window has its own, and both verify `event.senderFrame` before doing anything, because a webContents' handlers hear every frame in it: the popup's top frame by identity (`isFromSiteInfoWindow`), and a committed URL that is the one address the view was built to show, since a `WebFrameMain` reference kept past a navigation Electron re-points elsewhere would otherwise still pass identity alone.

**An address answer that names no node is held as one no node proved when its resolver declares a node code.** The router names an answer's nodes only for the decision it holds, and a resolver that answers from its own cache names none, so an empty list cannot say that the resolver read through no node. `addressProvedByOf` reads it from the declaration instead: when a row that could have given the answer uses a code of a node of a chain (`usesChainNode`, decided from the codes and never from who the row is), the page is held to `UNNAMED_NODES_ROW`, which no row of the registry or the load order can be, and so is rated as no row is. A row that declares no such code keeps its own rating. A record a name resolver gave is held the same way: the evidence says the record names no provider its reads went through (`readersUnnamed`), and `site-trust-reader.ts` holds the page to `UNNAMED_NODES_ROW` when the resolver's row declares a code of a node, so a resolver's own cache never lends a page the resolver's rating alone.
