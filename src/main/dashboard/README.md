# `src/main/dashboard/`: which page a new tab opens

**What lives here.** The choice between Orivon's own new tab and the dashboard an integration offers, the session that serves
that dashboard's page, and `INTEGRATION_LIST_0_1`, the one standard the dashboard reads to draw what the person installed.
Orivon's new tab is the built-in dashboard and is always the answer when the person's own cannot be shown: its integration
is failing, its page did not load, its session could not be made, it is not allowed in a private window, or it was removed.

| File | What it is |
|---|---|
| `dashboard-choice.ts` | `chooseDashboard`: the page a fresh tab opens, from the registry's rows, their health, the set of dashboards whose page did not load and whether the window is private; and the notice owed when the person's own is not shown. `dashboardPartition`: the session name (`persist:dashboard-<64 hex>`). No Electron |
| `dashboard-service.ts` | `createDashboardService`: makes the session of the chosen dashboard ready when the registry changes (so `pick` answers at once), remembers a page that did not load until the person tries again, and lets go of the session of a dashboard that is gone. No Electron |
| `dashboard-commands.ts` | `dashboardCommands`: choosing a dashboard. Orivon's own is chosen at once; an integration's asks one question at the highest risk, takes a second press, grants `INTEGRATION_LIST_0_1` to its origin and then changes the registry. No Electron |
| `integration-list-provider.ts` | `createIntegrationListProvider`: the core provider that answers `INTEGRATION_LIST_0_1`'s `list` from the registry. No Electron |
| `dashboard-sessions.ts` | `markDashboardSession`, `isDashboardSessionFor`: the record that a session is a dashboard's, which attributes its requests to the site's origin |
| `dashboard-subsystem.ts` | Publishes `ctx.dashboard`: the service over this process's registry, and the sealed session of the chosen dashboard made ready before a tab asks |

**Tied to Electron?** Every file but `dashboard-subsystem.ts` and `dashboard-sessions.ts` runs under plain vitest. The session is
the sealed one an integration host runs in ([`../integration-host/`](../integration-host/)): it serves the files the person accepted
for the site and nothing else, and reaches no network.

**What it depends on.** [`../../integrations/`](../../integrations/) (the registry model and its edits), [`../integrations/`](../integrations/)
(the service, health, the bundle folder), [`../integration-host/`](../integration-host/) (`openSealedSession`, the partition key),
[`../../broker/`](../../broker/) (the use plan and grant), [`../../standards/`](../../standards/) (the provider book) and
[`../shell/question/`](../shell/question/) (the question's type).

**What it must never import.** [`../shell/`](../shell/) as a value (the tab factory reads this directory, never the other way), `electron` outside `dashboard-subsystem.ts`
and `dashboard-sessions.ts`, [`../../renderer/`](../../renderer/).

**Owner stream.** `integrations`.

## Design notes

**The page runs as its site.** An integration dashboard is the ordinary page of its site's origin, in a session of its own, with the
same preload every website gets: it has `window.orivon` and never `window.orivonNewTab`, which only Orivon's own new tab holds. What
it may do is what the person granted that origin, and the one grant it needs is the list, asked when it is chosen.

**The list is a severe grant.** What is installed tells who a person is and what they can do, so the question names that and takes a
second press. The first press grants nothing.

**A page that does not load is not a broken tab.** The tab shows Orivon's new tab with the reason and two buttons, Try again and
Change. A 404 from the session is a page, not a failed load, so the tab also watches the status of the navigation.
