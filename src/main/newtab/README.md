# `src/main/newtab/`: what a new tab opens, what a profile chose about it, and the dashboard's channel to main

**What lives here.** Orivon's own new tab and the dashboard a person may choose in its place.

The new tab's own choices: `featured-state.ts` holds what a profile chose about the featured apps as a plain value: the dock and the Home grid as the person arranged them (apps and
folders; the dock is null until they change anything, so the page shows the one the build ships), the apps they hid, and the app the profile was given first. It reads the page's message
piece by piece and keeps only what is an arrangement. `featured-store.ts`
keeps that value in `<userData>/new-tab.json` (memory only in a private session) and tells the open new tabs of a change. The new tab reads and changes it
through [`newtab-ipc.ts`](newtab-ipc.ts), its one command channel: the bookmarks that are web addresses, the featured
apps, the background picture, the update button, the search mode with the engine of each mode (`newtab-search.ts`, which reads what the address bar reads) and the switch of it, navigating the tab that asks or a new one beside it, and its Widgets screen (the list, placing, moving and removing a widget, answered by `newtab-widgets.ts`, and told to the dashboards that asked by `newtab-widget-watch.ts` when the person's widgets change); the apps themselves are data shipped with the
page, in [`../../renderer/newtab/featured/featured.json`](../../renderer/newtab/featured/featured.json).
`background-image.ts` says what file may become the background picture (five formats, told by their leading bytes by the reader's `sniffImageType`, up to 20 MB);
`background-store.ts` copies a chosen file into `<userData>/new-tab-background` and answers what the page draws given the
`appearance.newTabBackground` setting, and how bright it is drawn (`appearance.newTabBrightness`, a percent from 20 to 180, 100 being the
picture as it is and 80 the setting's default); `background-domain.ts` is what Settings may ask: to choose a picture (the file picker is handed in).

The dashboard: the choice between Orivon's own new tab and the dashboard an integration offers, the session that serves
that dashboard's page, `INTEGRATION_LIST_0_1`, the one standard the dashboard reads to draw what the person installed, and the
widgets: the pages of other Web3sites the person added, `WIDGETS_0_1`, through which a dashboard places them, and what Orivon's own new tab
asks to show them on its Widgets screen.
Orivon's new tab is the built-in dashboard and is always the answer when the person's own cannot be shown: its integration
is failing, its page did not load, its session could not be made, it is not allowed in a private window, or it was removed.

**The sender of a command is checked on every call.** `newtab-ipc.ts` serves every dashboard tab in every window, so it
registers on `ipcMain` once per process and has no single webContents to compare against. It verifies
`event.senderFrame` before doing anything, because a webContents' handlers hear every frame in it: the sender's own top
frame, and a committed URL that is the dashboard's, since a `WebFrameMain` reference kept past a navigation Electron
re-points elsewhere would otherwise still pass identity alone, and a dashboard tab is an ordinary tab that can leave.

| File | What it is |
|---|---|
| `dashboard-choice.ts` | `chooseDashboard`: the page a fresh tab opens, from the registry's rows, their health, the set of dashboards whose page did not load and whether the window is private; and the notice owed when the person's own is not shown. `dashboardPartition`: the session name (`persist:dashboard-<64 hex>`). No Electron |
| `dashboard-service.ts` | `createDashboardService`: makes the session of the chosen dashboard ready when the registry changes (so `pick` answers at once), remembers a page that did not load until the person tries again, and lets go of the session of a dashboard that is gone. No Electron |
| `dashboard-commands.ts` | `dashboardCommands`: choosing a dashboard. Orivon's own is chosen at once; an integration's asks one question at the highest risk, takes a second press, grants `INTEGRATION_LIST_0_1` to its origin and then changes the registry; `restoreListGrant` gives the list back to the dashboard in use at an origin whose own code grants were taken (the Delete of its site, when the dashboard stays installed). No Electron |
| `list-grant.ts` | `INTEGRATION_LIST_CODE`, its one group, and `holdsListGrant`: whether stored rows hold it. Plain values, so the launch can ask a profile without importing the commands |
| `integration-list-provider.ts` | `createIntegrationListProvider`: the core provider that answers `INTEGRATION_LIST_0_1`'s `list` from the registry, to the page of the dashboard in use and to no other page, with the health a row has for itself (`listedHealthOf`): a payment stuck at a facilitator is the person's, not what a dashboard reads. No Electron |
| `dashboard-sessions.ts` | `markDashboardSession`, `isDashboardSessionFor`: the record that a session is a dashboard's, which attributes its requests to the site's origin |
| `widget-entries.ts` | `addedWidgets`: the widgets a window can place (the rows that are on, and in a private window those the person let in). `createWidgetAdder`: reads the site's manifest, asks one low-risk question and adds the row. `widgetUrl`. No Electron |
| `widget-placement.ts` | The rectangle arithmetic (`readRect`, `inWindow`, `clampToArea`, `meetsMinimum`, `showsEnough`), `samePage`, and `PlacementBook`, which holds each page's placements and the limit of eight. No Electron |
| `widget-provider.ts` | `createWidgetsProvider`: the core provider that answers `WIDGETS_0_1`. `place`, `move` and `remove` need the tab behind the call and refuse a page that has left the origin holding the grant. No Electron |
| `widget-pages.ts` | `markWidgetPage`, `isWidgetPage`: which web contents are a widget's page, which is no tab, so the places that draw a question refuse it. Plain TypeScript over a WeakSet |
| `widget-host.ts` | `createWidgetHost`: a `WebContentsView` for each placement, in the session the placing tab's tunnel choice calls for, laid directly over the tab that placed it, cut to the area the tab fills, moved when the page reports a new position, shown only while the tab is in front and enough of it is in view, and closed with the placement. Unit-tested over fakes of the window, tabs and views (`tests/widget-host.test.ts`) and end to end |
| `newtab-widgets.ts` | `createNewTabWidgets`: what Orivon's own new tab asks about the widgets (`ctx.newTabWidgets`): the list in the person's order, `place`, `move` and `unplace` for the tab that asked, and moving or removing a widget; the list says (`orderHeld`) when a move would be refused because a file of the integrations cannot be used, so the page shows the move buttons off with the reason. Checks every field the page sends. No Electron |
| `install-widgets.ts` | The shell installer that makes the host, adds the provider and publishes `ctx.newTabWidgets` once the window registry exists |
| `dashboard-subsystem.ts` | Publishes `ctx.dashboard`: the service over this process's registry, and the sealed session of the chosen dashboard made ready before a tab asks. In a private window it gives the dashboard in use its list grant in memory; in every window it takes the grant from an origin when its dashboard stops being the one in use |
| `newtab-widget-watch.ts` | `createWidgetWatch`: tells the new-tab pages that asked for the widgets when the person's widgets change (registered by `newtab-ipc.ts`), and drops a page that has left the dashboard |

**Tied to Electron?** The featured and background files: no. They are plain JSON and one file under the profile folder, and would outlive a change of the engine; the file picker is opened by `../pages/start-internal-pages.ts`.
The dashboard's files run under plain vitest but `dashboard-subsystem.ts`, `dashboard-sessions.ts`, `widget-host.ts`, `install-widgets.ts`, `newtab-widget-watch.ts` and `newtab-ipc.ts`, which are tied to Electron. The session is
the sealed one an integration host runs in ([`../integration-host/`](../integration-host/)): it serves the files the person accepted
for the site and nothing else, and reaches no network.

**What it depends on.** `node:fs`, [`../../broker/adapters/atomic-write.ts`](../../broker/adapters/atomic-write.ts), for the background [`../settings/settings-store.ts`](../settings/settings-store.ts) (types and the `appearance.newTabBackground` setting), [`../pages/internal-ipc.ts`](../pages/internal-ipc.ts) (the domain's type) and [`../reader/reader-images.ts`](../reader/reader-images.ts) (`sniffImageType`, the one table of image signatures);
for the dashboard [`../../integrations/`](../../integrations/) (the registry model and its edits), [`../integrations/`](../integrations/)
(the service, health, the bundle folder), [`../integration-host/`](../integration-host/) (`openSealedSession`, the partition key),
[`../../broker/`](../../broker/) (the use plan and grant), [`../../standards/`](../../standards/) (the provider book) and
[`../shell/question/`](../shell/question/) (the question's type), and, for `widget-host.ts` alone, [`../shell/`](../shell/) (the tab view factory, the one way a view is attached, the window registry, `tab-tunnel-facts.ts`'s `noteTabVisit`) and [`../route/tab-tunnel.ts`](../route/tab-tunnel.ts) (a type). `newtab-ipc.ts` also takes `electron` (`ipcMain`), [`../browsing/bookmarks.ts`](../browsing/bookmarks.ts), [`../shell/window-registry.ts`](../shell/window-registry.ts), [`../self-update/update-pill.ts`](../self-update/update-pill.ts) (types: the update button's source), `newtab-widgets.ts` (types only), `newtab-widget-watch.ts` and the top-level `channels.ts`.

**What it must never import.** [`../shell/`](../shell/) as a value outside `widget-host.ts` (the tab factory reads this directory, never the other way), `electron` as a value outside `dashboard-subsystem.ts`, `dashboard-sessions.ts` and `newtab-ipc.ts` (the other files name its types only), [`../../renderer/`](../../renderer/). `newtab-ipc.ts` imports nothing of [`../../broker/`](../../broker/): it grants nothing.

**Owner stream.** `shell` for the featured and background files, `integrations` for the dashboard's.

Rationale for the choices here is in [`DESIGN.md`](DESIGN.md).
