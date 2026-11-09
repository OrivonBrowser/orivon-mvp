# `src/main/dashboard/`: which page a new tab opens

**What lives here.** The choice between Orivon's own new tab and the dashboard an integration offers, the session that serves
that dashboard's page, `INTEGRATION_LIST_0_1`, the one standard the dashboard reads to draw what the person installed, and the
widgets: the pages of other Web3sites the person added, `WIDGETS_0_1`, through which a dashboard places them, and what Orivon's own new tab
asks to show them in its Widgets row.
Orivon's new tab is the built-in dashboard and is always the answer when the person's own cannot be shown: its integration
is failing, its page did not load, its session could not be made, it is not allowed in a private window, or it was removed.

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

**Tied to Electron?** Every file but `dashboard-subsystem.ts`, `dashboard-sessions.ts`, `widget-host.ts` and `install-widgets.ts` runs under plain vitest. The session is
the sealed one an integration host runs in ([`../integration-host/`](../integration-host/)): it serves the files the person accepted
for the site and nothing else, and reaches no network.

**What it depends on.** [`../../integrations/`](../../integrations/) (the registry model and its edits), [`../integrations/`](../integrations/)
(the service, health, the bundle folder), [`../integration-host/`](../integration-host/) (`openSealedSession`, the partition key),
[`../../broker/`](../../broker/) (the use plan and grant), [`../../standards/`](../../standards/) (the provider book) and
[`../shell/question/`](../shell/question/) (the question's type), and, for `widget-host.ts` alone, [`../shell/`](../shell/) (the tab view factory, the one way a view is attached, the window registry, `tab-tunnel-facts.ts`'s `noteTabVisit`) and [`../route/tab-tunnel.ts`](../route/tab-tunnel.ts) (a type).

**What it must never import.** [`../shell/`](../shell/) as a value outside `widget-host.ts` (the tab factory reads this directory, never the other way), `electron` as a
value outside `dashboard-subsystem.ts` and `dashboard-sessions.ts`, [`../../renderer/`](../../renderer/).

**Owner stream.** `integrations`.

## Design notes

**The page runs as its site.** An integration dashboard is the ordinary page of its site's origin, in a session of its own, with the
same preload every website gets: it has `window.orivon` and never `window.orivonNewTab`, which only Orivon's own new tab holds. What
it may do is what the person granted that origin, and the one grant it needs is the list, asked when it is chosen.

**The list is a severe grant.** What is installed tells who a person is and what they can do, so the question names that and takes a
second press. The first press grants nothing. A dashboard installed with nothing else active is still not active: an installed
dashboard starts idle, and only choosing it, after this question, makes it the dashboard.

**The list belongs to the dashboard, not to the site.** The grant is the site's, and an ordinary tab of the same site holds it as much
as the dashboard does, so the provider answers only a page that runs in the dashboard's own session, for the dashboard in use. The
grant itself ends with the dashboard: when the person goes back to Orivon's new tab, chooses another dashboard, switches it off or
removes it, the origin loses it unless one of its other dashboards is still in use. A private window starts with the dashboard in use
only when the profile still held the grant when the window was made (`../launch/private-integrations.ts` leaves it out otherwise),
and gives it that grant in memory. A private window opened from a private window starts with Orivon's new tab, because nothing of the
first one's grants is on disk.

**A page that does not load is not a broken tab.** The tab shows Orivon's new tab with the reason and two buttons, Try again and
Change. A 404 from the session is a page, not a failed load, so the tab also watches the status of the navigation.

**A widget is a row of the dashboard type that no dashboard choice takes.** Its key is `widget:<id>` and its id `<origin>#widget:<id>`, in
a group of its own that is additive, so adding one never changes the dashboard a new tab opens. The choice page, the list a dashboard
reads and the command that makes a dashboard the one in use all leave a widget row out. It holds the widget as the site declared it
when the person added it and nothing else: no principal, no declaration and no files.

**A widget runs as its site and is locked to its page.** Its view has the session and the preload any tab of that site would get
when the tab that placed it has the same tunnel choice: a tab sent through Nym shows its widgets through Nym, and a widget is made
again in the session of a choice the tab takes after it was placed. Every popup is refused, and a navigation of the main frame that
leaves the widget's origin and path is cancelled. The view is not a tab, so no tab list, history or session restore sees it. A
question its page asks has no tab to be drawn in, so it is refused (`widget-pages.ts`), never drawn over the tab in front.

**A placement is bound to the tab that made the call.** The router hands only the browser's own providers the page behind a call,
and `place`, `move` and `remove` refuse a call whose page has left the origin that holds the grant. The host ends a tab's placements
when the tab's main frame commits a new document, when the tab is destroyed, and when no window holds it.

**Orivon's own new tab places widgets through the same host, as the tab that asked.** It is no integration and holds no grant, so it
asks over its own channel ([`../ipc/newtab-ipc.ts`](../ipc/newtab-ipc.ts), which checks the sender is the new tab's own top frame on every
call) and `newtab-widgets.ts` answers with the same checks `WIDGETS_0_1` makes: a widget the list shows, a rectangle that is one, room for
what the widget needs. The owner of a placement is the web contents the call came from and never a value the page sends. The page can
move a widget past the one beside it in the list and remove one, and cannot name any other row of the registry. The list is cut at
eight, the most a page may place; a private window lists only what the person let in and changes nothing. A widget is moved past a
neighbour the page shows, not past a row that is off, so one press always changes what the person sees.

**A widget is shown whole or enough of it.** A page may place a widget partly outside its area, which cuts the view to the part inside.
The cut is shown only while it keeps at least the width and height the widget declared, in the page's own pixels, and at least 48
window pixels whatever the page asked for: below that the view is taken out of the window until the page moves it
back, so a page cannot leave a few pixels of another site's page under the pointer.

**The view goes directly over its tab.** The question panel, the sheets and the popovers are put at the top of the window's children
each time they open, so a widget placed just above its tab stays below them. The host puts the views back whenever the tab list, the
window size or the registry changes, and every half second for what no event announces; a stale position is one report late, never
wrong for long.
