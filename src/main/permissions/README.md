# `src/main/permissions/`: the grant list, and the per-site popover

**What lives here.** The grant list, the Web3sites rows in Settings and the per-site popover, each behind its own controller.

- **The grant list**: `permissions.ts` (`PermissionsController`) lists every app the broker knows with what it holds
  and the files it was given, and takes a picked path away; a revoke it makes is recorded as a declined capability
  (`d-0087`). Forgetting an app entirely is `GrantLedger.forgetOrigin`. A local file is not listed here: it is not an app a
  person installed, and the privacy page lists the recorded ones.
- **The Web3sites rows in Settings**: `apps-domain.ts` (the `apps` domain, checking every field of a request) and `app-switches.ts`
  (`AppSwitches`: one row per capability an app declares or holds, built by `app-capability-rows.ts` for an app not opened this session,
  and the switch that moves one through `site-switches.ts`, the door the key popup uses). Each row also carries the metered groups the site holds with the day's use (`budgets`, from `../standards/budget-rows.ts`), and the one request that sets a daily budget (`setBudget`) names a site, a module's code, a group and a number, each checked before the broker is asked; a site that holds only a metered group is listed too. A permission is switched, never revoked
  with a button; an app switched fully off is still listed, because its record remembers the refusal. So is an app kept offline with no grant and no refusal (read from the pins on disk, which opens no partition). Each row also carries `keptOffline` (version and when), `display` (the address as the address bar shows it) and `icon` (history's, or null). A kept site with no grant is named by its kept manifest (`keptName`), else by its address.
- **One site**, off the address pill's shield and key (`d-0037`; a local file is named by its path, shows no Web3 Score, and has Turn off and Delete data): `site-info.ts` (pure, one row
  per declared capability), `site-switches.ts` (turn one capability off or on, re-validated
  against the manifest), `site-info-controller.ts` (the surface's one door to the broker and
  loader; `load-choice-access.ts` is what it may ask the verifier about where a site loads from), `site-info-tunnel.ts` (the tunnel switches of a website or an installed app, read from the routes), `site-data-runner.ts` (Cookies and site data I/O) and `site-info-panel.ts`. `address-answerers.ts` names the integrations that answered the page's host with an address, as the router answered when the tab's document was answered and for as long as the tab shows it (`../verifier/document-loads.ts`), else from the router's decision for the route the tab's front travels (the tab's tunnel choice over the website's own), so that `site-trust-reader.ts` can hold the page to their rating and the sheet can name them; an answer nothing names (an address answer with no row to name, or no decision for a name on the integration path while the verifier mounted nothing for it) is read as `unprovenAnswerOf` and held at the cap of a source nobody has rated. `site-trust-reader.ts` is the part of the controller that builds a page's trust (for a tab whose document an unprotected mount or a web server over HTTPS served, it reads that server's evidence whatever the mount the site holds says by now):
what the loader and the name's evidence show (`servedUnprotectedFor`, which stops there so that the payment gate, which asks it, never waits for a Web3 Score provider), then the providers' verdict. The controller also
reports the update a moved name offers the installed app and takes the person's choice to apply it
(`ADR-0056`). Its `siteSummaryFor` says whether the toolbar key wears a dot (`missing`: an app's declared capability is
off, or the app was never let in), and an app never let in carries `SiteInfo.notLetIn` and has `reviewPermissions`
(`ADR-0085`), and `SiteInfo.notLetInCodes`, the codes its manifest declared, as the visit that was dismissed or refused this run read
them; what it asks of the first visit (`AppEntry`) is injected by `../shell/window-panels.ts`.
`site-uses.ts` (pure) builds what the popup's Uses page lists: a `CodeUseRow` for each group of a standard code the site holds
(`SiteInfo.uses`, read from `broker.use.granted`, so it covers a site that is no registered app) and the `ExclusiveRow`s of what the
browser chose for the site, today its tunnel (`SiteInfo.chosen`). A row of a metered group carries `CodeUseRow.budget`: the day's use against the daily budget in the words of the Settings rows (`../standards/budget-rows.ts`), read from the broker's holdings for the popup's own site by `site-use-budgets.ts`, which finds the holding by the module's code the row's code belongs to; a row switched off keeps none. The controller's `useBudget` changes it with the check Settings uses (`budgetChangeOf`) and the broker's `budgets.change`, for a group the site holds for good only: a group given only this time keeps nothing and has no box, and a budget of no limit is never set for a site (it is the built-in agent's alone). The request names no site; the popup's own is taken. The controller's `useSwitch` takes a group back with its switch,
or gives it back for good (the switch is the answer to the question, so none is asked); a switch off a wallet code leaves the mark that keeps a Level 4 site from connecting again by itself, and `site-wallet-access.ts` is the controller's reach into the wallet: the address rows (`SiteInfo.wallet`), `chooseAddress` (a word and a list id, the origin and group taken here) and that mark. `site-uses.ts` also builds `SiteInfo.brings`: a `BringsRow` for each integration the site's manifest declares, `added` when the registry holds it (drawn Added, with an Open link to the card `integrationPathFor` names; one marked `onTheFly` carries its code and runs only on this site), read from the manifest the broker already has (never from the site); Add to browser goes to `ctx.integrationInstall` (`addIntegration`).

The tunnels page also opens for a tab rather than a site (ADR-0104): for a new tab, and for every website in a tab, whether or not the tab carries a choice and the website an entry. `site-info-tab.ts` (pure) words the tunnel rows of "This tab" for the tab's own choice (and, while the tunnel settings cannot be read, for the one tunnel every website takes then), and for a website builds them from the website's facts with the tab's laid over them (`tabSiteTunnel`). `site-info-tab-controller.ts`, which the controller mounts, reads and moves that choice through the tab manager (`../shell/tab-tunnel-choice.ts`): `tabInfoFor`, `setTabTunnel` (a row sets the tab, and the website's entry too while "Always use for this site" is on) and `setSiteAlways` (saves what the rows show as the website's entry, or takes the entry away, with `../route/site-always.ts` deciding each step). The popup opened this way is bound to the tab, not to an origin: the website a command is about is read from the tab at the moment it arrives, and the popup's `shownOrigin` is only a check that it still shows that website, refused when it does not. It answers only the tunnel commands (`./site-info-tab-ipc.ts`), and the website of "Always use for this site" is read from the tab, never from a command field. For a tab that shows a page of the shell (`TabTunnels.choiceOf`'s `internal`, read from the tab's record) `tabInfoFor` answers `SiteInfo.browserOnly`, the Browser-wide panel alone, and `setTabTunnel` and `setSiteAlways` refuse, so a popup page that sends one anyway changes nothing; `setTunnel` takes only a canonical web origin, so no entry is ever written for an `orivon://` one.

Each popup has its own command channel. `site-info-ipc.ts` serves the popup of a site, fixed to the one origin it was opened for, never a command field; `site-info-tab-ipc.ts` serves the same popup opened from the tunnel button of a new tab or of a website in a tab, fixed to that tab. Both register on the `ipc` of the popup's own view, so the handler goes with the view and each window has its own, and both verify `event.senderFrame` before doing anything, because a webContents' handlers hear every frame in it: the popup's top frame by identity (`isFromSiteInfoWindow`), and a committed URL that is the one address the view was built to show, since a `WebFrameMain` reference kept past a navigation Electron re-points elsewhere would otherwise still pass identity alone.

Both popups have a second panel, Browser-wide. `site-info-browser.ts` (pure) builds `SiteInfo.browserTunnel` from the settings: the tunnel the whole browser is on (none, Nym, the person's proxy or the installed tunnel), the default one, whether the IPFS and Swarm nodes follow it, why a tunnel cannot be chosen, and the tabs that keep a choice of their own. Only the popups add it (`withBrowserTunnel`), not the toolbar's per-tab read. `site-info-browser-controller.ts`, which the controller mounts, reads the settings and adds it: its `setBrowserTunnel` saves the tunnel before it turns the browser-wide switch on, so the route never sees the old tunnel switched on, and `setNodesTunnel` saves whether the nodes follow it; both are refused while the settings cannot be read and in a window held to Nym, and the installed tunnel is refused while none is active. The settings are reached through the `BrowserTunnels` interface that `proxy-setup.ts` implements.

The site-info popup and the Available networks popup ([`../networks/`](../networks/README.md)) share their `WebContentsView` lifecycle through `popover-view.ts`: it closes a popup on blur, on Escape
(each page asks main to close it over its own channel) and when another popup opens, hands the keyboard back to the tab in front
when the popup held it, and keys a toggle by the icon that asked, so the key and the shield swap one page for the other. A re-click on the icon that opened it is judged by the stamped press it completes (`../shell/press-stamps.ts`), so a slow click closes the popup and leaves it closed. A tunnels list opened on a tab whose first page has not committed outlives that page's arrival: the page takes the keyboard as it commits, which the popup takes back once (`popover-arrival.ts`; not when something was pressed or tapped in the page first, nor when the page took the keyboard before the popup held it), and the popup stays when the tab's address first appears if it is about that address or that tab (`closeUnlessAbout`). Rows take an
optional displayed Website level; at Level 4 their high-risk rows show softened
([`ADR-TBD`](../../../docs/decisions/ADR-TBD-four-risk-levels-and-softening-by-web3-score.md)).

**Tied to Electron.** `site-info-panel.ts` and `popover-view.ts` import `electron` values, and the two `site-info*-ipc.ts` files its types;
`site-info.ts` and `site-switches.ts` are pure. The loader's `electron/serve.ts` functions are
injected by `../shell/window.ts`, never imported here.

**What it depends on.** `electron`, [`../../contracts/`](../../contracts/),
[`../../broker/`](../../broker/) (`broker-contracts.ts`, `policy/`, `grants/ledger-storage.ts`
types), [`../../loader/`](../../loader/) (`index.ts`, `manifest/manifest.ts`),
[`../../trust/`](../../trust/) (types), [`../consent/`](../consent/) (`grant-*`,
`request-grant.ts`, the `SofteningFor` type of `score-softening.ts`), [`../browsing/site-trust.ts`](../browsing/site-trust.ts),
[`../extensions/registry.ts`](../extensions/registry.ts) (the `ExtensionSource` type, read by `carriedIds` in `site-uses.ts`),
[`../integrations/`](../integrations/) (`cycle-check.ts`'s `registryIdOf` and `install-refusals.ts`'s `typeWords` in `site-uses.ts`; the `AddOneReply` type in `site-info-controller.ts`),
[`../verifier/`](../verifier/) (`name-evidence.ts`, `verifier-subsystem.ts`),
[`../extensions/site-reach-runner.ts`](../extensions/site-reach-runner.ts)'s
`extensionNamesForOrigin` (`site-info-controller.ts` only -- the extensions disclosure,
`docs/planning/extensions-exploration.md`),
`../shell/renderer-entry.ts`, `../shell/lock-navigation.ts`, `../shell/press-stamps.ts`, `../shell/shell-session.ts`,
`../shell/theme-colors.ts`, `../shell/view-background-test-hook.ts`, [`../standards/`](../standards/README.md)'s `StandardsService`
(`site-uses.ts`, `site-info-controller.ts`: the registry and the provider table, read for the words and the provider of a row) and `budget-rows.ts` (`site-use-budgets.ts`: the budget rows and the check of a change, which Settings shares; `site-uses.ts`: the row type),
`../consent/code-grant-facts.ts` (the title, icon and answering provider of a code, which the question and this page both draw),
[`../wallet/connect-hook.ts`](../wallet/connect-hook.ts) and the types of `../wallet/site-wallet.ts` and `../wallet/site-choice.ts`, and `../../wallet/policy/connect-policy.ts`'s `isWalletConnectCode` (`site-wallet-access.ts` only: the address rows and their change),
[`../install/`](../install/) (`dialog-caller.ts`; `app-updates.ts` types), [`../privacy/`](../privacy/) (`cookie-runner.ts`,
`cookie-list.ts` types), [`../route/`](../route/) and [`../site-settings/`](../site-settings/), the top-level
`channels.ts`/`registry.ts`, `node:fs/promises`, `node:path`.

**What it must never import.** Nothing bypasses either controller. Every renderer surface that
shows grants or switches reaches the broker only through `permissions.ts` or
`site-info-controller.ts`. Of the broker, `site-info-ipc.ts` takes only `policy/origin.ts`'s origin functions: every
capability decision it carries arrives already resolved through `SiteInfoController`.

**Owner stream.** `shell`. Maintenance only.

## Design notes

**A row switched off on the Uses page stays listed, off, until the popup closes, and that memory is the popup's.** A revoke removes the
grant, so `broker.use.granted` no longer lists the row; `site-info-ipc.ts` keeps the rows it switched off for this popup
(`switchedOffUses` in `site-uses.ts`) and adds them back, off, to every `SiteInfo` it sends. The same memory is what lets the switch
go back on: main accepts an on only for a row the person switched off in this popup, so a command cannot grant a code by name, and a
new popup starts with none. A row the site was granted again meanwhile is the grant's, and the memory drops it. `siteInfoFor` reads
the grants only for a site that holds some (`hasGrantsSync`), because `granted` would create state for every page the toolbar looks at.

**An app's route switch lives on its card and its state in the popover.** `apps-domain.ts` lists each app's route state and
what blocks turning it on (no proxy, no active tunnel integration, or the app's files are not held here), and `setRoute` turns it on only when
nothing blocks it; while a tunnel integration is the active one its card lists it as a third choice (`route.integration`), and an app that chose it is shown as going through it; the popover's `SiteInfo.route` carries the state of a routed app so it can say where the traffic goes
and when the tunnel is not answering. An installed app and a page the tab does not decide for (an app's popup, a temporary route) have the switches in the popover's tunnels page (the page the address bar's tunnel button opens) for the origin; a website's are the tab's: `SiteInfo.tunnel` says which tunnel it goes through (`via`: Nym, the person's own proxy, or none), whether that is the browser's default it follows, why each tunnel cannot be chosen now (no proxy address, Nym switched off, an app's files not held here), which first move into a profile needs the storage notice first (never for an app), whether it is a Swarm address, which does not open while a tunnel is on for it, and whether the page does not choose here (`fixed`: a page opened through an app's tunnel, or by an app whose session it runs in; `inSession` sets that from the tab's session); `setTunnel(origin, kind | null)` takes the choice through the route's one switch path. The person's proxy is set from the same page: `SiteInfo.tunnel.proxy` carries the saved address and how many tabs, sites and apps go through it, `setProxyAddress` checks an address as Settings does (`../settings/proxy-checks.ts`) and saves it through the settings store (`proxy-setup.ts`), and `testTunnel` is Settings' Test (`../route/route-domain.ts`'s `testTunnel`). Both are refused in a window held to Nym. While a tunnel integration is the active one, `SiteInfo.tunnel.integration` names it (its name and the site it came from) and the page lists it as a third tunnel beside Nym and the proxy, `via` can be `integration`, and a site that chose it after it went away carries `removed`, the move to a built-in tunnel the page tells; with none active, and in a private window that does not allow it, there is no third tunnel. The route itself is [`../route/`](../route/README.md)'s.

**[`site-info-controller.ts`](site-info-controller.ts)'s `extensionsOnSite` (the extensions disclosure,
`docs/planning/extensions-exploration.md`) is computed once, ahead of the registered/
unregistered branch in `siteInfoFor`.** Which extensions can act on a site does not depend on
whether that site is also a registered app with its own capabilities -- the popup shows it on an
ordinary website too, which is the case the exploration says still matters most (no enforcement
exists there at all). Computing it once, before the branch, keeps both arms of `siteInfoFor`
(registered, unregistered, and the manifest-read failure path) from having to remember it
separately.

**The site-info popup's "Manage" link opens the Extensions view of `orivon://settings/integrations` through `../shell/tabs.ts`'s
`openInternal`, the same mechanism `../pages/pages-domain.ts` uses for one internal page to open
another.** `openSiteSettings` (the "Site settings" row) has the same shape (close the popup, then
act); both are wired in at `../shell/window-panels.ts`.

**The popup's Permissions section is the one place a person changes what the site in front of them
may do.** `../site-settings/site-permissions-view.ts` builds it for the popup's fixed origin, from
`../site-settings/site-settings-controller.ts`, and the popup's `sitePermissions` and
`setSitePermission` commands carry no origin of their own. The toolbar key shows on every `http(s)`
page for that reason (`siteSummaryFor`'s `asked`); an app origin gets no Permissions section, its
capability rows being the whole of what it may do.
