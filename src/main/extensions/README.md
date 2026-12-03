# `src/main/extensions/`: install, register and load Chrome extensions

**What lives here.** The CRX3 verifier, the zip unpacker, the installed-extension registry
(`<userData>/extensions/registry.json`), the install/uninstall/enable runner, the install question
(`extension-install-question.ts` lays out its rows, `extension-install-prompt.ts` asks it) and the row each installed
extension has in the registry of integrations (`extension-entries.ts`), the subsystem that loads every enabled entry into `session.defaultSession` at boot; the extension
host (`extension-host.ts`) that wires the electron-chrome-extensions library into the shell
(ADR-0043) through the URL policy (`extension-url-policy.ts`) it applies to every URL an
extension asks to open; the sender-id check on `crx-msg` (`extension-sender-id-check.ts`) and the
service-worker-preload health check and one-time recovery (`extension-sw-preload-recovery.ts`,
paired with `../../preload/extension-sw-verify.ts` and `../../preload/extension-api.ts`); the
Chrome Web Store wiring (`store-runner.ts`, `store-download-seam.ts`,
`store-test-hook.ts`); where an extension's popup sits and how it is put in its window
(`extension-popup-geometry.ts`, `extension-popup-host.ts`); and the main-side half of the Extensions view of `orivon://settings/integrations` (its domain answers the Settings page): `extensions-view.ts`
(the row and details view model), `extensions-view-runner.ts` (reads a manifest, icon and locale
catalogue off a loaded entry's own folder), `extensions-picker-runner.ts` (the native pickers
Developer mode's buttons open) and `extensions-domain.ts` (the `InternalDomain` the page's
requests go through, `../pages/README.md`); and the host-access decision chrome.cookies and
chrome.tabs gate on (`extension-host-access.ts`, wired into the vendored library from
`extension-host.ts`); the activeTab-style invocation ledger `chrome.tabCapture` gates on
(`extension-tab-invocation.ts`) and the toolbar-click recorder that fills and clears it on a real
`WebContents` (`extension-tab-capture-invocation.ts`); the one list of manifest permission names
this app actually serves,
which `extensions-subsystem.ts` uses before its first `loadExtension()` to filter the
`ExtensionLoadWarning` lines Electron's own native permission schema logs for one of them
(`extension-known-permissions.ts`); and, for the same reason a person deciding about a site's
permissions should see who else can act on it, `site-reach.ts` (which enabled extensions' host
access covers a given origin) and `site-reach-runner.ts` (the real manifest reads behind it),
reused by `../consent/` and `../permissions/`. `extension-sandbox-page-query.ts` answers the
vendored preload's own synchronous "is this frame a declared sandbox page" query
(`EXTENSION_SANDBOX_PAGE_QUERY_CHANNEL`, `../channels.ts`) from the sender's real URL and its
extension's real loaded manifest -- UPSTREAM.md patch 37's own doc; and `extension-sandbox-csp.ts`
serves a manifest `sandbox.pages` document Chrome's own CSP `sandbox` directive, so it actually
gets an opaque origin rather than only withholding `chrome.*` (UPSTREAM.md patch 40); and `chrome.sidePanel`
(`side-panel-options.ts`, `side-panel-gesture.ts`, `side-panel-api.ts`, `side-panel-driver.ts`,
`side-panel-runner.ts`, `side-panel-pages.ts`, `side-panel-behavior-file.ts`): an extension's own page shown in a
window's side panel (`../side-panel/`), opened by its toolbar button, its key or its `open()` call, the last after
input on the extension's own surfaces or a click or key in a page it reaches (`side-panel-gesture.ts`); the windows an
extension opens and moves (`extension-window-geometry.ts`: the `popup` type and where a window may sit, applied by
`extension-host-impl.ts`); and
the camera and microphone for an extension's own page: the rules (`extension-media.ts`), the asker that joins them to the
permission gate (`extension-media-asker.ts`: the window a page shows in, the loaded extensions, Settings' defaults), the
answer kept per extension in `extension-prefs.ts`'s `media`, and the details page's section (`details-media.ts`). The same
rules say what the page's `navigator.permissions.query` reads for the camera and the microphone (`query`: `prompt` while
the page would be asked), which is what a wallet's webcam check goes by before it asks.

The list of sites an extension is limited to: `site-access-patterns.ts` (what a person types as a site, and the
intersection of two match patterns), `manifest-stage-site-access.ts` (the stage that cuts the manifest down to the list),
`site-access-host-rule.ts` (the host-access rule that holds the list at once) and `details-site-access.ts` (the details
page's "Site access" card and its `setSiteAccess` request).

What the revocation list does to an extension a Web3site carries: `revoked-extensions.ts` (the site and file hash the list is asked
about, and the pass that switches off each enabled copy it names).

What a card in the list says at a glance: `extensions-summary.ts` (three chips for each extension: its source, how far it reaches
in the colours of the one risk table, and its Web3 Score, which is the `judgement` its registry entry keeps; a row part, so the page reads them as `parts.chips`).

**What it depends on.** `electron` (every file except `side-panel-api.ts`, `side-panel-behavior-file.ts`,
`side-panel-driver.ts`, `side-panel-gesture.ts`, `side-panel-options.ts`, `side-panel-pages.ts` (types only), `action-pins-runner.ts`, `action-pins.ts`, `base-manifest-source.ts`, `crx.ts`, `crx3-format.ts`,
`extension-popup-geometry.ts`, `extension-window-geometry.ts`, `profile-demand.ts`,
`details-media.ts`, `details-optional.ts`, `details-private-windows.ts`, `details-site-access.ts`, `dnr-action-options.ts`, `extension-data.ts`, `dnr-api.ts`, `dnr-match-log.ts`,
`effective-manifest.ts`, `electron-chrome-extensions-lib.d.ts`, `extension-commands.ts`,
`extension-entries.ts`, `extension-host-access.ts`, `extension-install-question.ts`, `extension-known-permissions.ts`, `extension-permission-check.ts`,
`extension-media.ts`, `extension-prefs-runner.ts`, `extension-prefs.ts`, `extension-sender-id-check.ts`,
`extension-tab-details.ts`, `extension-tab-invocation.ts`, `extension-url-policy.ts`,
`extensions-detail-parts.ts`, `extensions-domain.ts`, `extensions-install-test-hook.ts`,
`extensions-menu-command.ts`, `extensions-menu-model.ts`, `extensions-menu-names.ts`,
`extensions-menu-overlay.ts`, `extensions-menu-points.ts`, `extensions-menu-private.ts`, `extensions-page-commands.ts`,
`extensions-view-runner.ts`, `extensions-view.ts`, `granted-host-rule.ts`, `granted-reconcile.ts`,
`install-lifecycle.ts`, `install-private.ts`, `install-site-runner.ts`, `install-store-runner.ts`,
`manifest-stage-granted.ts`, `manifest-stage-site-access.ts`, `optional-permissions.ts`,
`permission-nag-limit.ts`, `permission-prompt-overlay.ts`, `registry-runner.ts`, `registry.ts`, `request-frames.ts`, `revoked-extensions.ts`,
`shortcuts-page.ts`, `extensions-summary.ts`, `site-access-host-rule.ts`, `site-access-patterns.ts`, `site-reach-runner.ts`, `site-reach.ts`, `store-download-seam.ts`,
`store-runner.ts`, `store-test-hook.ts` and `unpack-runner.ts`), `node:crypto`, `node:fs`, `node:path`,
`adm-zip`, `pbf`,
[`../verifier/`](../verifier/) (`forgetCodeFiles`, the subsystem file only),
[`../route/site-partition.ts`](../route/site-partition.ts) (durable: which profile a session name stands for, and the names of the two profile sessions), [`../sessions/web-request-owner.ts`](../sessions/web-request-owner.ts)'s `webRequestOwnerFor`/
`RUN_LAST` and [`../install/granted-origin-csp.ts`](../install/granted-origin-csp.ts)'s
`withAppendedCsp` (`extension-sandbox-csp.ts`'s own dependencies -- the same header-composition
seam `granted-origin-csp.ts` itself uses, reused rather than duplicated),
[`../../broker/policy/extension-manifest.ts`](../../broker/policy/extension-manifest.ts)
(durable: the manifest facts, the stripped-manifest copy, the words of what an extension reaches, and the
words `extensions-view.ts` reuses for the page),
[`../../broker/policy/extension-install-description.ts`](../../broker/policy/extension-install-description.ts)
(durable: the install question as rows, from those words, the standards the extension uses and the Web3 Score of the copy),
[`../../standards/risk-table.ts`](../../standards/risk-table.ts)'s `integrationGrantRisk` and
[`../consent/risk-scale.ts`](../consent/risk-scale.ts)'s `riskLevelOf` (durable: the risk of a row of the install question is read from the one table),
[`../../integrations/registry-edit.ts`](../../integrations/registry-edit.ts)'s `addExtension`, `remove` and `setState` and
[`../integrations/integrations-service.ts`](../integrations/integrations-service.ts)'s `IntegrationsService` type
(`extension-entries.ts` keeps the row of each installed extension through them),
[`../../integrations/publisher.ts`](../../integrations/publisher.ts)'s `Publisher` type (the baseline `install-site-runner.ts` keeps with an extension a site carries),
[`../integrations/builtins/extensions.ts`](../integrations/builtins/extensions.ts)'s `builtInRowOf` and `isBuiltInExtension` (`extension-entries.ts` and `extensions-summary.ts` find the extension the build ships through them, and `install-runner.ts` keeps its id for Orivon's own copy),
[`../../integrations/revocations.ts`](../../integrations/revocations.ts)'s `indexRevocations` and `RevocationSubject`, with [`../integrations/revocation-store.ts`](../integrations/revocation-store.ts)'s `revocationsInForce` and [`../integrations/bundled-revocations.ts`](../integrations/bundled-revocations.ts) (the list in force before the registry of integrations is published),
[`../consent/grant-prompt-origin.ts`](../consent/grant-prompt-origin.ts)'s `formatOriginForDisplay` (`install-site-runner.ts` names the site that carries a copy as the question reads it),
[`../shell/question/`](../shell/question/)'s `QuestionSpec` (the question `extension-install-question.ts` builds),
[`../../broker/policy/extension-host-patterns.ts`](../../broker/policy/extension-host-patterns.ts)
(durable: the Chrome match-pattern matcher `extension-host-access.ts` uses for chrome.cookies'
and chrome.tabs' own host-access checks, and `site-reach.ts` uses for a person's own popups),
[`../../broker/policy/origin.ts`](../../broker/policy/origin.ts)'s `originFromUrl` (durable;
`extension-tab-capture-invocation.ts`'s own recorder keys on it),
[`../../broker/adapters/atomic-write.ts`](../../broker/adapters/atomic-write.ts)'s
`writeFileAtomic`, [`../pages/internal-ipc.ts`](../pages/internal-ipc.ts)'s `InternalDomain`,
[`../channels.ts`](../channels.ts)'s `EXTENSION_SANDBOX_PAGE_QUERY_CHANNEL`,
[`../sessions/tab-capture-grants.ts`](../sessions/tab-capture-grants.ts)'s `mintTabCaptureGrant`
(durable; `permission-gate.ts`'s own `'media'` carve-out reads the same ledger),
[`../shell/attach-view.ts`](../shell/attach-view.ts)'s `attachShown` (`extension-popup-host.ts` puts a popup's view in its window the way every other view is),
[`../settings/`](../settings/) (Developer mode is a setting there),
[`../default-profile/default-profile.ts`](../default-profile/default-profile.ts) (`package-extensions.ts` adds the extensions the default profile lists from the package that carries each, with `installBundled`, loaded in place from the folder `bundled-folder.ts` unpacks at build and recorded as carried by that package and declaration; `refreshBundledExtensions` keeps each on it and records the package of one installed before it was recorded, and `restoreBundledExtension` installs one of them again from the same folder when the person turns its row on in Integrations),
[`../side-panel/`](../side-panel/) (the window's panel and its guest slot, which `side-panel-runner.ts` fills),
[`../site-settings/tab-interaction.ts`](../site-settings/tab-interaction.ts)'s `DELIBERATE_INPUT` (what counts as the person's input on an extension's page), `TabInteraction` and `InputTab` (`side-panel-gesture.ts` keeps the person's last click or key in a tab with them),
[`../window-state/placement.ts`](../window-state/placement.ts)'s `Rect`, `clamp` and `displayFor` (`extension-window-geometry.ts` places the window an extension opens or moves by the rules the shell's own windows follow),
[`../shell/window-frame.ts`](../shell/window-frame.ts)'s `MIN_WINDOW_WIDTH`, `MIN_WINDOW_HEIGHT` and `defaultWindowSize` (the smallest and the default size of a shell window),
[`../site-settings/electron-names.ts`](../site-settings/electron-names.ts), `kinds.ts` and `site-prompt-text.ts` (which devices a `media` request names, the settings key of each, the words of the question), [`../sessions/site-asks.ts`](../sessions/site-asks.ts) (the registry `extension-media-asker.ts` joins first), [`../shell/showing-window.ts`](../shell/showing-window.ts) (the window a page is on screen in),
[`../shell/window.ts`](../shell/window.ts)'s `createShellWindow`,
[`../shell/shell-services.ts`](../shell/shell-services.ts)'s `ShellServices` type and
[`../registry.ts`](../registry.ts)'s `Subsystem`/`SubsystemContext` types and
`publishExtensions`, [`../../protocols/builtin.ts`](../../protocols/builtin.ts)'s
`BUILTIN_ADDRESSES`, and two vendored libraries.
[`vendor/electron-chrome-web-store`](../../../vendor/electron-chrome-web-store): `id.ts`, and, for
the store, `index.ts`, `installer.ts` and `types.ts`, whose `UPSTREAM.md` says how patch 4 routes
every install through Orivon's own path. `vendor/electron-chrome-extensions`: reached by
`extension-host.ts` only through the seven virtual specifiers `electron-chrome-extensions-lib.d.ts`
declares (that file's header says why), never its real path.

**What it must never import.** [`src/renderer/`](../../renderer/): this is main-process code,
same rule as the rest of `src/main/` (`../README.md`). Nothing under `vendor/` beyond an import
(`crx3.ts` is the one exception this directory does NOT import -- see Design notes for why;
`electron-chrome-extensions/src/browser/{index,partition,router}.ts` and
`electron-chrome-extensions/src/browser/api/{browser-action,cookies,tab-capture,tabs}.ts` are the
same exception, reached only through the virtual specifiers above).

**Tied to Electron**, except the files named above with no electron import.

**Owner stream.** `shell`.

**The codes an extension asks for are decided in the install question, and recorded only once the install has succeeded.**
`extension-code-grants.ts` words each group of each code for `finishInstall`'s question and, after the extension loaded,
replaces what the principal `chrome-extension://<id>` holds with those groups, marked as asked at install. A declined or failed
install records nothing, an update that widens `orivon.codes` asks again through `updateRequiresConsent`, and `uninstall`
forgets the principal and lets go of what it kept in the IPFS node (`forgetKept`, wired in `extensions-subsystem.ts` to `forgetCodeFiles` of [`../verifier/`](../verifier/README.md)), because the slot keeps its key and a reinstall gets the same id. A private window reads the extension's `codes.json` from the copy `private-extensions.ts` makes for an
extension allowed there, and keeps every change in memory.

**The install question names how far an extension reaches, in the colour the one risk table gives it.**
`extension-install-question.ts` lays out the rows `describeExtensionInstall` words: the host-access row at the table's risk for
`extension` (all sites is 9, high and red; a list of sites is 5, medium and amber), then the API permissions, then one row for each
standard the extension uses from the browser at the risk its group has, and, above them under the message, the Web3 Score of the copy as a line
("not judged" unless a site carried the copy and the judgement was given for the very bytes being installed). The button that adds
the extension needs two presses while a high or severe row is on. More than eight standards collapse into an "and N more" row that
keeps the highest risk among them, so a row that does not fit can still make the press a double one. The same question is asked for
a folder, a file and the Web Store (`beforeInstall` and the store test hook), and an update shows what is new in the same words.
`installFromFile` takes the judgement a site carries for its copy together with the SHA-256 of the file it was given for, and the
line shows it only when the bytes installed hash to that value. The judgement the site's provider gave the copy is kept with the extension, whether or not a question showed it (an update from a site that does not widen access asks none): `finishInstall` writes
the level and the provider as the registry entry's `judgement`, and the card's score chip reads `L<n> (<provider>)` from it. An install with
none (a store, file or folder install, or a copy no provider judged) keeps none, the chip then reads 'Not judged', and an
update, which writes the entry again, replaces the judgement with the new one or drops it.

**The row an extension has in the registry of integrations is kept in memory and put back at each start.**
`extension-entries.ts` adds it once an install has landed, switches it with the extension's own switch and removes it with the
extension; `restoreExtensionEntries` puts every row back after a start from this directory's registry, which stays the record of what
is installed. The row is the extension's own principal (`chrome-extension://<id>`) under the key `extension`, and is not written to
the integrations files, so nothing can hold a row for an extension that is gone. uBlock Origin keeps its built-in row; the extension is never removed through the page, the Extensions menu or the right-click menu of its icon (the menu's row is marked `locked` by
`extensions-menu-private.ts`, the icon's menu is built without Remove in `action-pins-runner.ts`, and main refuses the request whatever a page sends), and the row is off while it is not installed. A refused
or failed change to the registry of integrations is logged and never undoes or blocks an install, a switch or a removal.

**An id Orivon ships is held by Orivon's own copy alone.** A manifest `key` is public, so a `.zip` or a folder can carry the key of
uBlock Origin and so its id. `finishInstall` refuses any install whose id is a built-in's unless `installBundled` made it
(`PendingInstall.bundled`), which keeps `isBuiltInExtension` true only of the copy Orivon installed: what shows 'Built in', what
has no Remove, and what the built-in row stands for.

**The revocation list reaches an extension a Web3site carries by the site and the file it was added with.** The registry keeps
both in `source`; the row in the registry of integrations keeps them as `carrier`, so a list that names the file's hash or the
site turns the row off (`../../integrations/revoked-rows.ts`) and its health reads 'Turned off by Orivon: <reason>'. A copy from
the store, a file or a folder has neither, and the list names nothing of it. `extensions-subsystem.ts` leaves a named copy out
of the boot load (the list is read from the build and the profile before the registry of integrations exists, in a private
runtime from the copy the profile kept), switches it off in the registry like the person's own switch does, so it stays off at
the next start, and does the same when the revocation feed takes a newer list (`turnOffRevoked`). Turning it on is refused as long
as the list names it, on the page (`extensions-domain.ts`) and in the subsystem; removing it is allowed. A row of a named copy
is added off, because the registry of integrations refuses any change that leaves a named row running.

**The question for a copy a site carries is not the store's.** `install-site-runner.ts` hands the question the name of the site;
the title reads 'Add "X" from <site>?', the first fact says 'Carried by: <site>, not from the Chrome Web Store', and the score line
says whose copy it judges, judged or not.

## The suffix rule, applied here

| File | Layer |
|---|---|
| `crx.ts`, `crx3-format.ts`, `revoked-extensions.ts`, `registry.ts`, `extensions-view.ts`, `extension-commands.ts`, `extension-action-anchor.ts`, `extension-pages-reload.ts`, `store-download-seam.ts`, `extension-prefs.ts`, `extension-media.ts`, `effective-manifest.ts`, `manifest-stage-granted.ts`, `manifest-stage-site-access.ts`, `extensions-detail-parts.ts`, `extensions-page-commands.ts`, `extension-permission-check.ts`, `install-private.ts`, `optional-permissions.ts`, `permission-nag-limit.ts`, `granted-host-rule.ts`, `granted-reconcile.ts`, `details-optional.ts`, `details-media.ts`, `details-private-windows.ts`, `request-frames.ts`, `extension-code-grants.ts`, `extension-install-question.ts`, `extension-entries.ts` | The decision -- no `electron`, unit-tested under plain vitest |
| `crx.ts`, `crx3-format.ts`, `registry.ts`, `extensions-view.ts`, `extension-commands.ts`, `extension-action-anchor.ts`, `extension-pages-reload.ts`, `store-download-seam.ts`, `extension-prefs.ts`, `extension-media.ts`, `effective-manifest.ts`, `manifest-stage-granted.ts`, `manifest-stage-site-access.ts`, `extensions-detail-parts.ts`, `extensions-page-commands.ts`, `extension-permission-check.ts`, `install-private.ts`, `optional-permissions.ts`, `permission-nag-limit.ts`, `granted-host-rule.ts`, `granted-reconcile.ts`, `details-optional.ts`, `details-media.ts`, `details-private-windows.ts`, `details-site-access.ts`, `extensions-summary.ts`, `site-access-host-rule.ts`, `site-access-patterns.ts`, `request-frames.ts` | The decision -- no `electron`, unit-tested under plain vitest |
| `unpack-runner.ts`, `registry-runner.ts`, `install-runner.ts`, `install-store-runner.ts`, `install-site-runner.ts`, `install-lifecycle.ts`, `extension-data.ts`, `extension-storage-clear.ts`, `extensions-view-runner.ts`, `store-runner.ts`, `extension-prefs-runner.ts`, `effective-manifest-runner.ts`, `extension-page-open.ts` | The real I/O |
| `extension-commands-runner.ts`, `install-extension-commands.ts`, `shortcuts-page.ts` | The keys of extension commands: the table and what a key runs (fakes for everything it reaches), the real session, registry and shell behind it, and what the shortcuts page may ask |
| `extension-install-prompt.ts`, `extensions-picker-runner.ts` | The install question, asked into the panel of the tab it belongs to through `askQuestion`, and the native file and folder pickers (`dialog.showOpenDialog`), parented to the extensions page's window |
| `action-pins.ts`, `action-context-menu.ts`, `extensions-menu-model.ts`, `extensions-menu-names.ts`, `extensions-menu-points.ts`, `extensions-menu-deps.ts` | The decision for the toolbar's pins and the Extensions menu -- which extensions sit on the toolbar, the menu's rows and requests, the right-click template, and the slots a feature adds to the menu through |
| `action-pins-runner.ts`, `extensions-menu-overlay.ts`, `extensions-menu-command.ts`, `loaded-extensions.ts` | The pins acted on (the toolbar list, `chrome.action.getUserSettings`, `onUserSettingsChanged`, the right-click menu), the menu's `OverlayDef`, the `extensions.menu` command and the loaded-extension count the button follows |
| `permissions-api.ts`, `permission-prompt-overlay.ts` | `chrome.permissions` and the sheet it asks in (an `OverlayDef` queued through `requestSlot`) |
| `extension-popup-geometry.ts` | The decision for where a popup sits in its window -- no `electron`, unit-tested with no display |
| `extension-popup-host.ts` | The real I/O for a popup: attaches its view above the window's other views, places it, gives the keyboard back; the panel the overlay host restacks |
| `extension-pending-navigation.ts` | Which pages have a main-frame navigation that has not yet committed or failed, for a popup opened over one |
| `side-panel-options.ts`, `side-panel-gesture.ts`, `side-panel-api.ts`, `side-panel-driver.ts`, `side-panel-behavior-file.ts`, `side-panel-pages.ts` | `chrome.sidePanel`'s decisions: what each extension set and which panel a tab shows, the short-lived record of the person's input that `open()` needs, the argument and tab rules of the API, what each window's panel does as tabs and options change, the saved toolbar behaviour, and which window a panel page belongs to (fakes for everything they reach) |
| `side-panel-runner.ts` | `chrome.sidePanel` in the real browser: the page of an extension's panel (a `WebContentsView` per window and extension), the session's load and unload, the shell's tabs, input on the extension's own pages, the toolbar click |
| `extension-host.ts`, `extension-host-impl.ts`, `extension-popup-policy.ts`, `extension-options-tab.ts`, `extension-event-filter.ts` | The library wiring: construction and tab lifecycle, the shell callbacks, the popup and background-page window policy, the options page's one tab, the per-listener event filter |
| `api/` | Main-side handlers for the namespaces Orivon adds to `chrome.*`, and the one permission check (`api/README.md`) |
| `dnr/`, `dnr-api.ts`, `dnr-action-options.ts`, `dnr-match-log.ts`, `dnr-webrequest.ts`, `extensions-dnr.ts` | `declarativeNetRequest`, applied by Orivon rather than Electron ([`ADR-0051`](../../../docs/decisions/ADR-0051-orivon-applies-extensions-declarativenetrequest-rules-itself.md)): the Electron-free engine and its disk reads (`dnr/README.md`), the `chrome.declarativeNetRequest` handlers and badge counts, and the handlers registered on the session's one `webRequest` owner |
| `web-request/`, `web-request-api.ts`, `web-request-dispatch.ts` | `chrome.webRequest`, served by Orivon rather than Electron: the Electron-free filter, visibility, details and merge rules (`web-request/README.md`), the three router handlers an extension registers listeners through, and the dispatcher that sends each request to the page holding a listener, through the session's one webRequest owner |
| `extensions-subsystem.ts` | Registers everything into the running app via `../registry.ts`, including the Chrome Web Store (`store-runner.ts`); also gives each profile session its library instance and the extensions it holds (`prepareProfileSession`, `wakeProfileSession`), and the request rules to a plain-http profile kept in memory |
| `profile-extensions.ts`, `profile-demand.ts`, `profile-hosts.ts`, `profile-registry.ts` | The person's extensions in a persistent profile session (`../route/site-partition.ts`): one copy of each loaded in the session and kept in step with the default session's, on or off as a whole (`profile-extensions.ts`); whether a website is open in the session, which is what each profile's copies follow (`profile-demand.ts`, no `electron`); the library instance, rules and lifecycle each profile session gets (`profile-hosts.ts`); and the table the host reads to give a tab the instance of its own session (`profile-registry.ts`) |
| `toolbar-partition.ts` | Points the toolbar's list in a window at the session of the tab in front |
| `store-test-hook.ts` | Test builds only -- exposes the store methods on `globalThis` for `test/extensions/e2e-extensions-store.test.ts` |
| `extensions-domain.ts` | The Extensions view's `InternalDomain` -- validates every request, wires the pieces above to what the page asks |

## Design notes

**The person's extensions run in the profile sessions through a library instance of each.** A website with an entry of
its own lives in `persist:tunnel-profile` (Nym), `persist:proxy-profile` (the person's proxy) or `persist:direct-profile` (`../route/README.md`), one session for every such
website. The vendored library keeps one instance per session, so each profile session gets its own
(`extension-host.ts`'s `createProfileExtensionHost`), built synchronously when the session is made ready and before any view
is made in it (`profile-hosts.ts`'s `prepare`), and given what the default session's has but the side panel: the same API
modules on its own router (`api/api-registry.ts`'s `PROFILE_EXTENSION_APIS`), the `declarativeNetRequest` handlers over the
one rule engine, and the `webRequest` bridge on that session's own request owner, so a blocking listener (uBlock Origin) filters
a page of the profile as it does a page of the default session. The extension host tracks each tab with the instance of
its own session, and tells the others no tab of theirs is in front; the toolbar's list is moved to the session of the tab in
front (`toolbar-partition.ts`), so a click acts on that session's copy; a page of the extension that an instance opens
(`chrome.tabs.create`, the options page) is a tab of the same session (`openTrusted`'s `partition`), so that it talks to
the copy the call came from. One copy of each extension is loaded per profile, never per website. **Each copy has storage of its
own**, so the settings of an extension (uBlock Origin's lists and whitelist) are kept per profile and are not carried across;
the popover and Settings say so. An uninstall empties the extension's data in both profile sessions (`extension-data.ts`: through its own origin where the copy
is loaded, and by removing its settings folders from disk where it is not). What the copies share, being the process's: the
rules an extension adds at run time (one `declarativeNetRequest` engine keyed by extension id, so the last copy to write wins),
history, bookmarks and top sites, and the answer of `runtime.onInstalled`, which the first copy to ask takes. What a profile does not have: the side panel, the keyboard shortcuts of extension commands, and any
extension in a plain-http website's profile, which is kept in memory, where Electron loads none.

**A profile's copies run only while a website of that profile is open.** `profile-demand.ts` counts the pages of the session
from the shell's tab events; `profile-hosts.ts` loads the copies when the first one opens (a view about to be made counts at
once, so the requests of the session wait for the copies, as they wait for the route) and removes them, with their pages and
workers, when the last one closes, the same for the tunnel profile and the direct profile. An idle profile therefore holds no
extension page, worker or memory (each active profile costs about 100 to 400 MB with the real uBlock Origin), and with the whole
browser on the tunnel an extension makes no direct request while no excluded website is open. A page that shows an extension is
no website, and neither is a lookup with no tab (a tab icon, a score), which holds the session on its route and loads nothing
(`../route/site-sessions.ts`). The copies never load before the session is held on its route. Each profile's extension
settings are on disk, so they survive an unload.


**An extension's side panel is a guest of the window's own panel, and `open()` needs the person's input.**
`side-panel-runner.ts` fills the guest slot of `../side-panel/` with one `WebContentsView` per window and extension,
in the default session with the popup's web preferences (native dialogs off), and attaches it only after its first load
has ended, so it takes no keyboard. A page that leaves the extension's own address is cancelled and opened as a tab
through `extensionOpenedUrl`; a page's `window.close()` closes the panel. `chrome.sidePanel.open` is accepted only within
five seconds of input the browser process itself saw on that extension: a toolbar click or key, a context-menu item, or a
click or key on a page at `chrome-extension://<id>/` (`side-panel-gesture.ts`). Nothing a page reports about itself
counts, and an offscreen document has no input. `open` rejects when nothing can show (no panel for the tab, a window below
the panel's minimum width, a kiosk), so an extension that falls back to its popup does. A panel for a tab is released when
a tab without one comes forward and shown again, without the keyboard, when one returns. A reload Orivon makes keeps the
page (`reloading` in `extension-host.ts`); any other unload, and an uninstall before its storage is emptied, closes it.
The five seconds are provisional: Chrome's own window is not measured here.

**What the person chose is kept apart from what the extension shipped.** `extension-prefs-runner.ts`
keeps one record per extension in `<userData>/extensions/prefs.json` (`ExtensionsApi.prefs`; a private runtime
starts from the copy it was given and keeps every change in memory). The manifest the extension loads is the installed one with those choices
applied: `finishInstall` writes the installed manifest as `<slot>/manifest.base.json`, and
`effective-manifest-runner.ts` writes `effectiveManifest(base, prefs)` into the version folder's
`manifest.json` and reloads (`ExtensionsApi.applyManifest`: `now`, or `quiet` once no page of the
extension is open, and at the next launch when that never happens). A feature adds its stage to
`MANIFEST_STAGES` (`manifest-stage-granted.ts`, `manifest-stage-site-access.ts`). A store update is
judged against the base copy, so a choice that narrowed the loaded manifest never makes an update
look like it asks for more.

**A site-access list only narrows what an extension loads.** With "Only these sites" chosen,
`manifest-stage-site-access.ts` keeps of each host permission and each content script's `matches` the part a listed
site covers (`site-access-patterns.ts`), and drops a content script no site covers. A listed site is one http or
https host, so an entry that is wider (a wildcard over a top-level name such as `*.com` included), has a port or names another scheme is refused, and a stored one is dropped.
`site-access-host-rule.ts` answers no for a URL outside the list ahead of the reload and over a grant. "When you
click" is not offered, because the library holds no activeTab grant for page access, and a stored `click` limits like
the list. Two path globs with inner wildcards and no cover between them intersect to nothing: the extension then holds
less than the list allows, never more.

**An extension's popup is a view inside the window, so Orivon decides where it goes.** The library
builds a `WebContentsView` and never attaches it (UPSTREAM.md patch 68); `extension-popup-host.ts`
mounts it with `attachShown` above the bars, the side panel's guest and a new tab's view, places it
with `extension-popup-geometry.ts` (right edge on the anchor's, 5 px below it, 8 px inside the window,
capped to the room), and gives the keyboard back to the page in front only when the popup held it.
Its `panelFor` is adopted by the overlay host (`../shell/window-panels.ts`): each state push lifts an
open popup again, and the host never closes it, because a tab the popup's own extension opens in its
window must not (`extension-host.ts`'s `keepOpenOnBlur`, which names the popup: another extension's tab, or a
tab in another window, does not count). The popup then takes the keyboard back once that hand-over is over,
so the next click elsewhere closes it. A popup opened while the page in front is mid-navigation also stays through the blur
that page's commit causes (`extension-pending-navigation.ts` records which pages have a main-frame navigation that has not
committed; the library follows the one in front, and a mouse button down in the window still closes it). An anchor is measured in the chrome page, which shares
the window's content coordinates: the pinned icon, else the Extensions button, else the toolbar's
right end (`extension-action-anchor.ts`). A virtual display never reports a page's preferred size,
so the library measures the page's content after half a second, and again while it still renders; a real display's size, and the placement
on Wayland, are *provisional* until a person's desktop shows them.

**A toolbar click opens the popup whatever page is in front.** A click, `chrome.action.openPopup()` and a command key
(`_execute_action`) act on what is in front of the window they belong to when they run, not on the tab a toolbar last
drew. An `orivon:` page, or a tab of a session no extension is in, is in none of the instances' tabs, and
`extension-host.ts`'s `tabActivated` tells every instance that no tab of theirs is in front of that window (the cached
`active` of the window's tabs goes false with it); its `frontTracked` answers whether the front page is a tab any
instance tracks. Over a page none tracks the popup opens under that window with no tab (UPSTREAM.md patch 76): its
`chrome.tabs.query({ active: true, currentWindow: true })` finds no tab, and `getContexts` reports it with tab `-1`, as in
Chrome on a `chrome://` page. `onClicked` carries a tab, so an action with no popup hears nothing; no tab-capture
invocation is recorded; and the side panel's click interceptor (`side-panel-runner.ts`) is given the window, so an
`openPanelOnActionClick` extension's panel opens in it. Over a tab of another instance (a profile session's) an instance
opens nothing: the toolbar speaks to the instance of the front tab, `openPopup` returns, and a command key, which speaks to
the default session's instance alone, finds no popup to open.

**The Chrome Web Store page keeps its own `chrome.webstorePrivate`.** Every extension load makes the
renderer rebuild `chrome.*`; the preload defines `webstorePrivate` and `management` as accessors that
refuse redefinition (UPSTREAM.md of `vendor/electron-chrome-web-store`, patch 8), because the native
`webstorePrivate` crashes the main process when the page's status poll reaches it. `store-runner.ts`
therefore starts in every runtime: a private one blocks every install by policy before any
question or icon fetch, and runs no updater.

**A private window runs the extensions the person allowed there, as copies.** `privateWindows` in an extension's prefs is
the switch on its details page (`details-private-windows.ts`). When a private session's folder is made,
[`../launch/private-extensions.ts`](../launch/private-extensions.ts) copies each enabled extension with the switch on:
its slot folder, a registry and a prefs file of just those (an allowlist of the choices, so a camera answer given in a
normal window is not carried), and its own storage (`Local Extension Settings`, `Sync Extension Settings`, its IndexedDB,
its service worker cache) from the default session and from the tunnel profiles' sessions. The private runtime then loads
its own registry like any other and keeps every later change in memory, so nothing returns to the profile. What websites
share is never copied (`Local Storage`, cookies, history, caches, service worker registrations), so an extension's
`localStorage` starts empty. A private runtime installs, removes and turns off nothing. Orivon cannot stop an allowed
extension from recording what the person visits in a private window; the switch says so.

**Whether a new extension is pinned is decided once, at its install.** `finishInstall` records
`pinned` from `extensions.pinInstalled` (off) for a fresh install with no pin, before the load, and
puts it back to unchosen if the load fails; `extensions.pinNew` is read only for an extension with
no recorded pin (`action-pins.ts`).

**A later permission request is asked, never granted unasked.** `permissions-api.ts` replaces the
library's `permissions.*` handlers: `optional-permissions.ts` classifies a request against the
manifest (held, never grantable, undeclared, or to ask), the sheet in `permission-prompt-overlay.ts`
is the only way to a grant, and the answer lands in `prefs.granted`. Library checks follow at once
(`extension-permission-check.ts` reads the grants, `granted-host-rule.ts` answers host questions);
Chromium's own checks follow at the quiet reload, because `manifest-stage-granted.ts` merges the
grants into the loaded manifest. Orivon never grants `nativeMessaging`, `webRequest*` or
`declarativeNetRequest*`, which stay governed by the strip list.
**An extension's commands are keys in Orivon's own dispatcher, never a second listener.**
`extension-commands.ts` reads the manifest's `commands` and decides which key each one ends up
with: the person's choice (`prefs.shortcuts`, `''` for one they cleared), else the suggested key
when Orivon and every earlier-installed command leave it free. `extension-commands-runner.ts` keeps
that table and answers `../shortcuts/dispatcher.ts`, which asks Orivon's own commands first, so an
extension never takes a key Orivon binds and a bare key or an editing key is never offered. A key
that runs a command is consumed; every other key still reaches the page. `_execute_action` opens
the popup as a click on the icon does, under the icon or else the Extensions button
(`extension-action-anchor.ts`); a named command reaches `chrome.commands.onCommand` through
`ElectronChromeExtensions.sendCommand` with the active tab, and counts as an invocation of the
extension on that tab. A tab no extension can see (an Orivon page, or a tab in a session with no extensions, such as an app run from
its pinned copy) is passed as no tab: a named command still reaches the extension and the key is consumed,
`_execute_action` opens the popup in the window with no tab, as a click on the icon does there (UPSTREAM.md patch 76),
and `_execute_side_panel` does nothing and leaves the key with the page. A site that holds
Orivon permissions is a tab like any other. `commands.getAll` (`api/commands-api.ts`) answers with the live key. The
table is empty until `installShortcuts` says the saved shortcuts are read, because a lookup before
that would cache the defaults. The macOS reading of `Command` and `MacCtrl` is *provisional*: it
is unit-tested and has not run on a Mac.

**`extension-sw-preload-recovery.ts` must import nothing beyond `electron`'s ambient types.**
Its own exports (the two health-check channel constants, `extensionIdFromScope`) are imported by
`src/preload/extension-sw-verify.ts`, a PRELOAD script that runs in every extension service
worker. A real import added to `extension-sw-preload-recovery.ts` -- even one nothing in that
file ever calls -- bundles that whole dependency's module graph into that preload script too: a
bundler's tree-shaking works per used export, not per file, and cannot prune an import with real
side effects (disk I/O, a vendored library) just because the importing file's own exports never
reach it. Measured directly: adding `extensions-dnr.ts` as an unused import there added several
seconds to a single e2e run seeding four real extensions (dNR's own vendored rule engine and its
`node:fs` I/O layer riding along into every service worker's preload). `watchForMissedServiceWorkerPreload`'s
`onReloadBoundary` parameter is how a caller-side concern (dNR's own reload marking, wired from
`extension-host.ts`'s call site instead) reaches this file's generic hook without this file ever
importing that caller's module itself. Its `onReloaded` parameter is the same hand-off for the pages: a
page of the extension opened while it was removed (the welcome tab a first worker opens on install)
fails to load, and one opened before keeps a dead context. `extension-host.ts` navigates each open tab
of that extension again through `extension-pages-reload.ts`, and a tab whose load fails while the
extension is removed, or within a few seconds after it is loaded again, is navigated again once the
extension is back: the failure can be reported after the reload ended, when the tab held no URL yet.
The extension's hidden offscreen document is never navigated.

**[`site-reach.ts`](site-reach.ts) returns none for an app that runs in a partition of its own,
without ever looking at the installed extensions.** ADR-0045 has extensions run on every page,
including a Web3site given permissions, with its page menu entries, command keys, side panel,
`webRequest` and `declarativeNetRequest` rules and `chrome.tabCapture`, and an allowed Web3 site
runs in the session websites run in (`../shell/app-session.ts`), so they reach it as they reach any
website; one with a tunnel entry of its own runs in that entry's profile session, as a website does, and the
extensions loaded there reach it. An app that runs in a partition of its own (a plain `https` host or a
loopback address the shell serves from a kept copy) has a session that no extension reaches: no content
script, request, menu entry, tab API or side panel, and a named command key reaches an extension with no tab.
Only history is shared, since it is the person's one list for every session: `chrome.history` and
`chrome.topSites` list that app's pages. `GRANTED_APPS_CLAUSE`
(`../../broker/policy/extension-manifest.ts`) carries the one exception: "except those that run in a
session of their own". Naming extensions on such an origin's site-info popup or grant prompt would say
something false, so this file matches that exception exactly rather than letting its own answer drift from
what the install prompt and the extensions page already say. The check is an injected predicate
(`runsApart`, real implementation `hasOwnPartition` in `../shell/app-session.ts`), so this file stays pure
and testable against a fake, the same shape
[`../permissions/site-info-controller.ts`](../permissions/site-info-controller.ts)'s
`SiteTrustSources` already uses it in.

**Why `loadableManifest` (`../../broker/policy/extension-manifest.ts`) strips `webRequest*`,
`declarativeNetRequest*` and `nativeMessaging`, and why `extensions-subsystem.ts` is listed in
`../subsystems.ts` right after `verifierSubsystem`.** Measured
(`docs/planning/spike-results/extension-netfetch-probe.json`): with either permission present,
Chromium proxies the session's URL loader, bypassing `protocol.handle` and crashing the main
process on the first `net.fetch` -- every permission shape tested, in 10 of 10 runs without an
embedder `webRequest` listener. `stripped` records exactly what was removed, so a later feature
can serve those APIs itself from Orivon's own request-filtering engine; the verifier's own
`webRequest` listener, attached before any extension loads, is a second line of defence.

**`readExtensionManifest`'s `version` grammar, and `finishInstall`'s own path check, are two
independent layers over the same risk.** A `version` is Chrome's own grammar (one to four
dot-separated integers, each 0-65535, no leading zeros) --
[`../../broker/policy/extension-manifest.ts`](../../broker/policy/extension-manifest.ts) refuses
anything else, so a value shaped like a path (`../../../../.config/autostart`) never reaches
`install-runner.ts`'s `join(extensionsRoot, slot, version)` as a plausible version. `finishInstall`
also refuses unless the resolved slot and version-numbered directories land strictly inside their
own parent (`isStrictlyInsideDirectory`, the same shape `unpack-runner.ts`'s `checkZipEntryPath`
applies to a zip entry), independent of that grammar holding. A fresh install (no previous version
in its slot) whose write succeeded but whose load failed afterward has its own just-written folder
removed, the same as a same-version reinstall's own rollback does.

**chrome.cookies and chrome.tabs gate on host access, not only on holding the `cookies`/`tabs`
API permission -- and host access means `hostPermissions` (explicit host_permissions and MV2's
host-pattern entries in `permissions`), never a content_scripts match on its own.**
`extension-host-access.ts`'s `hasApiPermission`/`hasHostAccess`/`hasApiOrHostAccess` read an
extension's OWN loaded manifest (`event.extension.manifest`) the same way `readExtensionManifest`
reads one at install time, and match its `hostPermissions` against a URL with Chrome's own
match-pattern grammar
([`../../broker/policy/extension-host-patterns.ts`](../../broker/policy/extension-host-patterns.ts)).
`extension-manifest.ts`'s own doc on `hostPermissions` says why a content-script match does not
count: Chrome keeps two separate host sets (explicit_hosts vs. scriptable_hosts,
`extensions/docs/permissions.md` in Chromium's own source), and only explicit_hosts gates API
access. `hostPatterns`, the union of both, stays reserved for the install prompt's wording, which
Chrome's own prompt warns about either kind of host reach.
`extension-host.ts`'s `createExtensionHost` installs several hooks the vendored library calls back
into, the same shape as the sender-id check (`extension-sender-id-check.ts`): `setEventListenerFilter`
(router.ts, UPSTREAM.md patch 15) gates or strips a broadcast event per listener --
`cookies.onChanged` needs both the `cookies` permission and host access to the cookie's own URL;
`tabs.onCreated`/`onUpdated` strip `url`/`pendingUrl`/`title`/`favIconUrl` unless the listener
holds `tabs` or host access to the tab's URL; a `webNavigation.*` event needs the `webNavigation`
permission outright. `setCookieHostAccessCheck` (api/cookies.ts, patch 16) and
`setTabUrlAccessCheck` (api/tabs.ts, patch 18) apply the same two rules to a direct
`chrome.cookies`/`chrome.tabs` call, not only a broadcast event. `webNavigation.getFrame`/
`getAllFrames` require the `webNavigation` permission through router.ts's own `permission` option
(patch 19), the same mechanism `api/cookies.ts` uses for the `cookies` permission. The same rules
reach the rest of the library's surface: `chrome.windows.*` returns a window's tabs only when
asked (`populate`) and filtered the way `chrome.tabs` filters them; `chrome.tabs.insertCSS` needs
host access to the tab (`setTabHostAccessCheck`); a tab `chrome.tabs.create` opens in a granted
app's own session stays open for the person but never joins the library's store, so the
extension gets an error, not its id; `chrome.notifications` needs the `notifications`
permission; a popup URL must be the extension's own page; and `window.open` from a popup or a
background page goes through the same URL policy and `openTrusted` path as `chrome.tabs.create`.
**`chrome.offscreen` and `chrome.tabCapture` (UPSTREAM.md patches 32-33) follow the same
hook shape, for the one thing neither Electron nor the vendored library had at all.**
`chrome.offscreen.createDocument` hosts a never-shown, sandboxed `WebContentsView` per extension
(`api/offscreen.ts`) -- never a `BrowserWindow`: measured that a never-attached `WebContentsView`
still gets the library's own preload and messaging, and unlike a `BrowserWindow` it never counts
toward `BrowserWindow.getAllWindows()`, so an open offscreen document can no longer keep this
process alive past the last shell window closing. `window.open` from it is denied outright and
its own navigation is locked to the extension's own origin; a renderer crash
(`'render-process-gone'`) drops its own bookkeeping immediately, without also calling `close()`
on the crashed `WebContents` (measured: that call hangs, reproducing as a Chromium watchdog
FATAL). It closes by `Session`'s own `'extension-unloaded'` event too, so disable, uninstall and a
crash all tear it down the same way; `chrome.runtime.getContexts` (`api/runtime.ts`) reads it, the
currently open popup (`browser-action.ts`'s new `getOpenPopup`) and the running service worker to
answer for real, instead of leaving an extension's own existence check to fall back to
`clients.matchAll()`, which does not see a document this library creates.
`chrome.tabCapture.getMediaStreamId` (`api/tab-capture.ts`) refuses a tab in four cases before
calling Electron's own `webContents.getMediaSourceId`: a tab outside this session, a non-`http(s)`
tab (another extension's own page included), a tab the extension was never invoked on (`setTabCaptureInvocationCheck`,
`extension-tab-invocation.ts`'s ledger, filled ONLY by a real toolbar click reaching
`browser-action.ts`'s `activateClick` over `crx-msg-remote` -- never a local `crx-msg` call, and
never `chrome.action.openPopup()`, which reaches the same code with no click at all -- and cleared
on that tab's own close, cross-origin navigation, or the extension's own unload), and a tab this
SAME extension is already capturing (Chrome's own "Cannot capture a tab with an active stream.").
A successful call
also mutes the tab locally (Electron duplicates a captured tab's audio instead of diverting it the
way Chrome does, measured directly), tracks consumption and release per (extension id, target tab
id) rather than per extension, watches whichever `WebContents` actually consumes the stream (the
offscreen document or an explicit `consumerTabId`) for its own destruction or crash, and mints a
short-lived record `permission-gate.ts`'s own `'media'` carve-out (`../sessions/tab-capture-grants.ts`)
reads -- keyed the same way, so one tab's redemption never marks a different tab the same
extension is also capturing.

Every `crx-msg`, `crx-add-listener` and `crx-remove-listener` message must name its sender's own
extension id (`extension-sender-id-check.ts`): the handlers that need no extension context are
reached only over `crx-msg-remote`, which admits a chrome view alone.

**[`crx3-format.ts`](crx3-format.ts) reads the CRX3 header protobuf itself, instead of importing
`vendor/electron-chrome-web-store/src/browser/crx3.ts`.** That vendored, pbf-generated reader does
not typecheck under the root tsconfig's `exactOptionalPropertyTypes` -- measured, `npx tsc --noEmit
-p tsconfig.json` reports two `TS2375` errors at its own lines the moment anything under `src/`
imports it. `crx3-format.ts` reads the same four fields, with the same `pbf` library and message
shapes, with types that satisfy the flag.

**`extension-host.ts` reaches `ElectronChromeExtensions` through a virtual specifier, not its real
path -- the same problem as `crx3-format.ts` above, at a much larger scale.** Importing
`vendor/electron-chrome-extensions/src/browser/index.ts` by its real path pulls its whole tree
(`api/*.ts`, `store.ts`, `router.ts`, `popup.ts`, `manifest.ts`) into the root tsconfig's stricter
settings -- measured, ~66 diagnostics across 16 files that satisfy `vendor/tsconfig.json`'s own,
deliberately looser ones (ADR-0043: "its TypeScript checks under `vendor/tsconfig.json`").
Patching all of it would mean reformatting most of the vendored tree, the opposite of what
ADR-0043 asks for. `electron-chrome-extensions-lib.d.ts` declares ambient types for
`orivon:crx-extensions`/`-partition`/`-router`/`-cookies`/`-tabs`/`-browser-action`/
`-tab-capture`, seven specifiers no real file matches; tsc falls back to those declarations, and
`electron.vite.config.ts`'s
`main.resolve.alias` maps each to the
real vendored file for Rollup to bundle. `src/preload/shell.ts`'s own import of
`vendor/.../src/browser-action.ts` (a shallow, single-file leaf: only `electron`) instead got
patched directly (UPSTREAM.md's patches 7-8), the same choice `crx3-format.ts` made for a small
file -- this boundary is for the one import that is genuinely too large to patch its way through.

**Who updates an extension is always shown** (`registry.ts`'s own doc on
`InstalledExtension.updater`): every entry carries an `updater` independent of `source`, because
an unpacked folder and a `.zip` file are both "no automatic updates" for different reasons, and a
Chrome Web Store install's `updater.kind: 'store'` carries its own check-cadence state that has
nothing to do with where the bytes came from.

**Every installed copy's manifest carries a `key`** (`registry-runner.ts`'s `resolveInstallKey`),
so Electron derives the same extension id from every version loaded into a slot, the way the
Chrome Web Store expects. Without one, Electron derives an unpacked extension's id from its own
load path (Chromium's `id_util::GenerateIdForPath`), which embeds the version number and so
changes on every update, silently losing `chrome.storage`, logins and every other
per-extension setting keyed by id. Order: a `.crx`'s verified developer public key wins outright
(Chrome itself ignores a packed CRX's manifest `key`, so a `.crx` install does too -- a manifest
`key` that differs is replaced, never kept); else, for a folder or `.zip` install, the manifest's
own `key` (Chrome keeps it there); else a key Orivon generates once per slot and persists at
`<userData>/extensions/<slot>/key.pub`, reused for every later install into that slot. An id
resolving to an entry already installed under a DIFFERENT slot is refused outright
(`install-runner.ts`'s `finishInstall`), so this ordering can never hand two slots the same id. A
manifest `key` is read the way Chromium reads it (`canonicalizeManifestKey`: PEM armour and
whitespace stripped, strict base64, parsed as an SPKI public key and re-exported), so the id
Orivon computes is the id Electron loads; a key that does not parse is refused, and a copy whose
loaded id still differs is unloaded and rolled back like a failed load. A keyed `.zip` whose id
matches an installed `.zip` entry installs into that entry's slot as its update; one whose id matches
an entry installed from a signed `.crx` is refused (`refuseUnsignedOverSigned`), since the key in a
`.zip` is public and proves nothing.

**Every read-modify-write of the registry runs under `withRegistryLock`** (`registry-runner.ts`):
the extensions page, the store page's IPC and the store updater's background checks can all touch
the registry at once, so each call re-reads it inside the lock and writes only its own change. A
new call site that reads and then writes the registry must take the lock too.

**A folder install refuses a symlink anywhere in the tree** (`unpack-runner.ts`'s
`writeFolderCopy`, checked before and after the copy). Electron follows an extension's symlinks
wherever they point, so one would give the extension read access to the file system; the `.zip`
path refuses symlink entries for the same reason.

**The previous version is found by slot** (`install-runner.ts`'s `finishInstall`). The slot,
`<userData>/extensions/<slot>/`, is where every version of one install lives; the version segment
beneath it is what changes on an update. A reinstall of the SAME version (Developer mode's Reload
with no version bump, or a same-version store reinstall) targets its own existing folder: that
folder is moved aside before the new copy is written and loaded, and only deleted once the new
copy has actually loaded -- a failure restores it and reloads it, so a person never ends up with
neither.

**`allowFileAccess` is never `true`, anywhere in this directory.** An extension with file access
could read `file://` pages, including a page-cache-served `file://` URL the shell
itself never grants an ordinary web page. Because no extension ever gets it, a `file:` URL is
never covered by an extension's host permission: `<all_urls>` leaves `file` out
(`../../broker/policy/extension-host-patterns.ts`'s `ALL_URLS_SCHEMES`), and
`dnr/host-permissions.ts`'s `createHostAccessChecker` and `extension-host-access.ts`'s
`hasHostAccess` refuse a `file:` request, initiator or url whatever pattern would otherwise match.

**An explicit host pattern names only a scheme of Chrome's grammar.** `matchesHostPattern` takes a pattern's own
scheme only for `http`, `https`, `ws`, `wss`, `ftp`, `file` and `chrome-extension`: `file` is in the grammar and
is refused where host access is decided, and `chrome-extension` is there for an extension's own pages. So `orivon-shell://*/*`
(the new-tab page's scheme) or `orivon://*/*` matches nothing; `web-request/visibility.ts`'s
`isShellOwnUrl` keeps both schemes out of every extension's request rules and listeners.

**The extensions page reads an entry's own loaded folder for what a list needs, never the
registry alone.** A name or description can be a `__MSG_...` reference into `_locales/<default_locale>/messages.json`,
and an icon is a path inside the same folder -- `extensions-view-runner.ts` resolves both, the
same way Chrome does, from the manifest actually loaded (`entry.path`), confined to that folder
(`readInside`, the same shape `src/main/pages/serve.ts` uses for a page's own assets).

**"Where it runs" and the install prompt's Web3 line share their wording** (`GRANTED_APPS_CLAUSE` and `GRANTS_STAY_WITH_APPS`,
`../../broker/policy/extension-manifest.ts`), so a person reading the details view after
installing sees the same fact in the same words, not a second description that could drift from
the first.

**The Chrome Web Store install and update path is Orivon's own, not the vendored library's.**
`store-runner.ts` registers the library's store-page preload and its IPC handlers
(`chrome.webstorePrivate` on chromewebstore.google.com's own top frame only -- vendor's
`api.ts`/`chrome-web-store.preload.ts`), but every actual write goes through
`install-store-runner.ts`'s `installFromStoreCrx`, the same `finishInstall` every other install uses:
`verifyCrx3` with `requirePublisherProof: true`, the id checked against what was requested, and,
for an update, `updateRequiresConsent` (`extension-manifest.ts`'s T19 subset rule) held back
rather than installed silently if it widens what the person already granted -- `registry.ts`'s
`ExtensionUpdater.pendingUpdate` records what a held-back update would need, for the page's
"Update" button to re-fetch and prompt on. A fresh store install shows one prompt, from the store
page's own manifest, through the library's `beforeInstall` hook, before any byte downloads; a
background update prompts nobody, and holds back rather than widening silently; the "Update"
button's own installs go through the same ordinary prompt a fresh install would. The store page
reaches only store installs: it cannot overwrite an extension installed from a file or a folder
with the same id, and it removes an extension only after the person confirms, and only one the
store installed (`store-runner.ts`).

**An extension a Web3site carries is installed and updated by `install-site-runner.ts`, through the same `finishInstall`.**
The caller (`../integrations/carried-extensions.ts`) reads the `.crx` from the site's verified bundle and hands over its bytes
with the hash the declaration pins; `installFromSite` refuses bytes that hash to anything else, a package without the
developer's proof, a private window, and any extension of that id already installed from another source (the copy a site
carries never takes over the updates of one the person got elsewhere). `updateFromSite` moves it to a newly pinned file only if
it is the same extension, not an older version, and installs it without a question when `updateRequiresConsent` finds nothing
wider; otherwise the install question is asked again, and a no records the declined hash in the entry's `updater`
(`kind: 'site'`) so the same file is not asked about twice. `updater.publisher` is the baseline the standing look compares the
site's publisher against, and a changed publisher holds the extension at the version it runs.
