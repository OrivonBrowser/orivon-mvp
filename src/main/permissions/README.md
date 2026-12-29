# `src/main/permissions/`: the grant list, and the per-site popover

**What lives here.** The grant list, the Web3sites rows in Settings and the per-site popover, each behind its own controller.

- **The grant list**: `permissions.ts` (`PermissionsController`) lists every app the broker knows with what it holds
  and the files it was given, and takes a picked path away; a revoke it makes is recorded as a declined capability.
  Forgetting an app is `GrantLedger.forgetOrigin`. A local file is not listed here: the privacy
  page lists the recorded ones.
- **The Web3sites rows in Settings**: `apps-domain.ts` (the `apps` domain, checking every field of a request) and `app-switches.ts`
  (`AppSwitches`: one row per capability an app declares or holds, built by `app-capability-rows.ts` for an app not opened this session,
  and the switch that moves one through `site-switches.ts`, the door the key popup uses). Each row also carries the metered groups the site holds with the day's use (`budgets`, from `../standards/budget-rows.ts`), and the one request that sets a daily budget (`setBudget`) names a site, a module's code, a group and a number, each checked before the broker is asked; a site that holds only a metered group is listed too. A permission is switched, never revoked
  with a button; an app switched fully off is still listed, since its record remembers the refusal, and so is one kept offline with neither (read from the pins on disk). Each row also carries `keptOffline` (version and when), `display` (the address as the address bar shows it) and `icon` (history's, or null). A kept site with no grant is named by its kept manifest (`keptName`), else by its address.
- **One site**, off the address pill's shield and key: `site-info.ts` (pure, one row per declared capability),
`site-switches.ts` (turn one capability off or on), `site-info-controller.ts` (the surface's one door to the broker and loader;
`site-info-controller-types.ts`, `load-choice-access.ts`), `site-info-tunnel.ts` and `tunnel-views.ts` (the tunnel switches and
list), `site-data-runner.ts` (Cookies and site data), `site-info-panel.ts`, `address-answerers.ts` and `site-trust-reader.ts`
(a page's trust), `site-uses.ts` and `site-use-budgets.ts` (the Uses page), `site-wallet-access.ts` (the address rows).
[`DESIGN.md`](DESIGN.md) says what each does.

The tunnels page also opens for a tab rather than a site: `site-info-tab.ts` (pure) words the tab's rows and
`site-info-tab-controller.ts` reads and moves its choice; it answers only the tunnel commands (`./site-info-tab-ipc.ts`).

Each popup has its own command channel: `site-info-ipc.ts` serves the popup of a site, fixed to the one origin it was opened for, never a command field; `site-info-tab-ipc.ts` serves the same popup opened from the tunnel button of a new tab or of a website in a tab, fixed to that tab.

Both popups have a second panel, Browser-wide. `site-info-browser.ts` (pure) builds `SiteInfo.browserTunnel` from the settings: the tunnel the whole browser is on (none, or one of the listed tunnels), the default one, whether the network nodes follow it (`local-node-names.ts`), why a tunnel cannot be chosen, and the tabs that keep a choice of their own. Only the popups add it (`withBrowserTunnel`), not the toolbar's read. `site-info-browser-controller.ts`, mounted by the controller, adds it from the settings: its `setBrowserTunnel` saves the tunnel before it turns the browser-wide switch on, so the route never sees the old tunnel on, and `setNodesTunnel` saves whether the nodes follow it; both are refused while the settings cannot be read or in a window held to a tunnel, and a tunnel that is off or gone is refused. The settings are reached through the `BrowserTunnels` interface that `proxy-setup.ts` implements.

The site-info popup and the Available networks popup ([`../networks/`](../networks/README.md)) share their `WebContentsView` lifecycle through `popover-view.ts`: it closes a popup on blur, on Escape
(each page asks main to close it over its own channel) and when another popup opens, hands the keyboard back to the tab in front
when the popup held it, and keys a toggle by the icon that asked, so the key and the shield swap one page for the other. A re-click on the icon that opened it is judged by the stamped press it completes (`../shell/press-stamps.ts`), so a slow click closes the popup and leaves it closed. A tunnels list opened on a tab whose first page has not committed outlives that page's arrival: the page takes the keyboard as it commits, which the popup takes back once (`popover-arrival.ts`; not when something was pressed or tapped in the page first, nor when the page took the keyboard before the popup held it), and the popup stays when the tab's address first appears if it is about that address or that tab (`closeUnlessAbout`). Rows take an
optional displayed Website level; at Level 4 their high-risk rows show softened
([`ADR-0156`](../../../docs/decisions/ADR-0156-four-risk-levels-and-softening-by-web3-score.md)).

**Tied to Electron.** `site-info-panel.ts` and `popover-view.ts` import `electron` values, and the two `site-info*-ipc.ts` files its types;
`site-info.ts` and `site-switches.ts` are pure. The loader's `electron/serve.ts` functions are
injected by `../shell/window.ts`, never imported here.

**What it depends on.** `electron`, [`../../contracts/`](../../contracts/),
[`../../broker/`](../../broker/) (`broker-contracts.ts`, `policy/`, `grants/ledger-storage.ts`
types), [`../../loader/`](../../loader/) (`index.ts`, `manifest/manifest.ts`),
[`../../trust/`](../../trust/) (types), [`../consent/`](../consent/) (`grant-*`,
`request-grant.ts`, the `SofteningFor` type of `score-softening.ts`), [`../browsing/site-trust.ts`](../browsing/site-trust.ts),
[`../extensions/registry.ts`](../extensions/registry.ts) (the `ExtensionSource` type, read by `carriedIds` in `site-uses.ts`),
[`../integrations/`](../integrations/) (`cycle-check.ts`'s `registryIdOf` and `install-refusals.ts`'s `typeWords` in `site-uses.ts`; the `AddOneReply` type in `site-info-controller.ts` and its types file),
[`../verifier/`](../verifier/) (`name-evidence.ts`, `verifier-subsystem.ts`, `scheme-claims.ts`'s `rowSourcesOf`),
[`../extensions/site-reach-runner.ts`](../extensions/site-reach-runner.ts)'s
`extensionNamesForOrigin` (`site-info-controller.ts` only -- the extensions disclosure,
`docs/planning/extensions-exploration.md`),
`../shell/renderer-entry.ts`, `../shell/lock-navigation.ts`, `../shell/press-stamps.ts`, `../shell/shell-session.ts`,
`../shell/theme-colors.ts`, `../shell/view-background-test-hook.ts`, [`../standards/`](../standards/README.md)'s `StandardsService`
(`site-uses.ts`, `site-info-controller.ts`: the registry and the provider table, read for the words and the provider of a row) and `budget-rows.ts` (`site-use-budgets.ts`: the budget rows and the check of a change, which Settings shares; `site-uses.ts`: the row type),
`../consent/code-grant-facts.ts` (the title, icon and answering provider of a code, which the question and this page both draw) and `code-grant-words.ts`, `code-row-pairs.ts`, `risk-scale.ts` (row folding),
[`../wallet/connect-hook.ts`](../wallet/connect-hook.ts) and the types of `../wallet/site-wallet.ts` and `../wallet/site-choice.ts`, and `../../wallet/policy/connect-policy.ts`'s `isWalletConnectCode` (`site-wallet-access.ts` only: the address rows and their change),
[`../install/`](../install/) (`dialog-caller.ts`; `app-updates.ts` types), [`../privacy/`](../privacy/) (`cookie-runner.ts`,
`cookie-list.ts` types), [`../route/`](../route/) and [`../site-settings/`](../site-settings/), the top-level
`channels.ts`/`registry.ts`, `node:fs/promises`, `node:path`.

**What it must never import.** Nothing bypasses either controller. Every renderer surface that
shows grants or switches reaches the broker only through `permissions.ts` or
`site-info-controller.ts`. Of the broker, `site-info-ipc.ts` takes only `policy/origin.ts`'s origin functions: every
capability decision it carries arrives already resolved through `SiteInfoController`.

**Owner stream.** `shell`. Maintenance only.

**Why it is so** is in [`DESIGN.md`](DESIGN.md): read it only when changing a decision there.
