# `src/main/install/`: a hinted manifest becomes a registered, consented app

**What lives here.** `manifest-hint.ts` turns a page's `<link rel="orivon-manifest">` hint into
an install, or into a first visit (`first-visit.ts`, `first-visit-decisions.ts`, `hint-host.ts`, `revoke-all-grants.ts`). `app-install.ts` is the loader-to-broker glue (A60, A61), and
`app-install-subsystem.ts` publishes it as `ctx.installApp`. `origin-queue.ts` serialises
concurrent `load()` calls for one origin (A62). `grant-without-install.ts` grants an origin the
install path refuses (loopback in every build; an orivon-ports `.eth` name in developer mode)
without fetching, pinning or serving a bundle, and `granted-origin-csp.ts` gives such an origin's
documents an installed app's CSP, through one handler `app-install-subsystem.ts` registers on the
default session's `webRequest` owner. `local-file-grant.ts` does the same for a file opened from this computer: its manifest
is read only from under the document's folder, the file is registered against it, and a Yes to the question that needs two
presses records the file (`../local-files/`) and grants all it declares (`ADR-0060`).

`app-updates.ts` is what happens to an installed app whose name moved (`ADR-0056`): it judges an
`update-available` verified or not (`../../trust/app-update-trust.ts`), asks through `../consent/`,
applies the offered root on Yes or a confirmed Trust & Force, and reloads every tab on the origin. From the yes, every open tab of the origin is covered at once
(`update-cover.ts`, over `../app-setup/tab-screens.ts`) with "Updating <app>" and both versions, until the new page is ready or the update fails (Design notes).
`update-watch.ts` looks again at each origin it is given: every 5 minutes at each origin with an open app tab, and, for the integrations a site offered, every 30 minutes at each origin one was added from whether or not a tab is open (`../integrations/integration-updates.ts`), leaving out what `watch-paused.ts` names (a tunnel-routed origin, an unpacked folder); and
`dialog-caller.ts` is how a question finds the tab that raised it.

`integration-install-subsystem.ts` builds the install of a site's integrations (`../integrations/`): the store of the bundles they run from, the decoder
runner, the question and the broker's doors for an integration's principal. It publishes `ctx.integrationInstall` and reads the standards of the
installed integrations back into the live registry at each start, and adds the packages the build carries (`../preinstalled/`) before the first window. It is also the one door to that folder for the rest of the browser, by three re-exports: the origins the build lists and the names of the preference files its packets list, which only read, and the helper that copies those files into a private session, which writes only inside that session's own directory. `site-extensions.ts` is the adapter that lets it install and update the extensions a site carries through the extensions subsystem (`../extensions/`), which owns their question and their record. Its removal forgets the principal's grants, its files folder (`forgetPrincipalFiles`) and its node pins. `integration-install-test-hook.ts` is the developer-build entry the end-to-end specs
drive it through.

**Tied to Electron.** `app-install-subsystem.ts`, `integration-install-subsystem.ts` and `manifest-hint.ts` import `electron`; the
others -- `granted-origin-csp.ts` included -- must not. `update-cover.ts` imports it for types only and needs just `WebContents`' events and methods, so a test fakes the tabs.

**What it depends on.** [`../../broker/`](../../broker/) (`broker-contracts.ts` type,
`policy/origin.ts`, `policy/update.ts`, `policy/manifest-patterns.ts`, `grants/origin-hash.ts`,
`transport/token-bucket.ts`), [`../../loader/`](../../loader/) (`index.ts` type,
`manifest/manifest.ts`, `electron/serve.ts`'s `liveCspHeaderFor` and
`isOriginServedFromCacheSync`), [`../app-setup/`](../app-setup/) (`TabScreens`, a type; the screens `update-cover.ts` is given), [`../integrations/`](../integrations/) (the install and removal of a site's integrations, which `integration-install-subsystem.ts` wires), [`../verifier/`](../verifier/) (`forgetCodeFiles`: the IPFS node's files of a removed integration; subsystem file only), [`../default-profile/`](../default-profile/) (`defaultProfileOn`, subsystem file only), [`../unpacked/`](../unpacked/) (the subsystem file only), [`../diagnostics/problem-hook.ts`](../diagnostics/problem-hook.ts) (`first-visit.ts` notes an app it could not set up), [`../../trust/ddoc.ts`](../../trust/ddoc.ts) (`ddocVerdict`), [`../browsing/shown-name.ts`](../browsing/shown-name.ts) (`shownAt`, the name an offer is shown at), [`../consent/`](../consent/) (`install-consent*`,
`update-outcomes*`), [`../dev/`](../dev/) (`dev-mode.ts`, `eth-resolver.ts`'s name pattern, `score-levels.ts`),
[`../extensions/extensions-subsystem.ts`](../extensions/extensions-subsystem.ts)'s `ExtensionsApi` type (`site-extensions.ts` turns it into what the integrations' install is handed), [`../extensions/site-reach-runner.ts`](../extensions/site-reach-runner.ts)'s
`extensionNamesForOrigin` (the extensions disclosure, `docs/planning/extensions-exploration.md`, wired into
the install-consent prompts here the same way `../consent/README.md` describes),
[`../sessions/web-request-owner.ts`](../sessions/web-request-owner.ts),
[`../../contracts/`](../../contracts/), the top-level `channels.ts`/`registry.ts`,
`node:async_hooks`.

**What it must never import.** `electron`, outside the files named above. No file here
constructs its own `Broker` or `Loader`: read `ctx.broker`/`ctx.loader` from `registry.ts`.

**Owner stream.** `loader`. Maintenance only.

## Design notes

**[`update-cover.ts`](update-cover.ts): a taken update is visible from the yes to the new page.** The cover goes up when the person has answered (after the
Trust & Force confirmation for an unverified offer, after the Yes of a verified one or the key's Update), before the new root is fetched, which over IPFS
can take many seconds. It ends in exactly one of two ways, whichever is called first: the install reloads every tab of the origin from the network
(`reloadIgnoringCache`), a covered one keeping its words until the new document's own `dom-ready` after a commit, so the protocol's loading screen for the
reload (held off by the claim, `../loading-screen/claim.ts`) never replaces them; or any other outcome (a refusal, a failed fetch, an offer that moved,
a throw) takes the words away at once, reloads nothing, and `deps.prompts.failed` explains. A tab opened during the update is not covered and is
reloaded the same way; a tab that navigated to another site loses its cover and is left alone; a destroyed tab is skipped.

**[`first-visit.ts`](first-visit.ts) is the order of a first visit, and [`app-install.ts`](app-install.ts) is every visit after it
(`ADR-0076`, on `ADR-0075`).** An origin Orivon has never held (no registration, pin or saved version, and not refused) loads at once as an ordinary
website while it is asked about as soon as its manifest is read, and the app is cached beside the question (`first-visit-keeper.ts`: every file
downloaded and judged against the tree its site declares, nothing granted or pinned before the answer), once the first page has finished loading, at Allow if that comes first, and at the latest after `FIRST_PAGE_HOLD_MS`, so the page's own files are not queued behind the app's. On Grant all, or Close with some switches on, it is served, registered, granted what was switched on and the
tab loads the address again as the app (`letIn`), the staged files are pinned (or, when the caching has not finished, the pin follows the live serving), and Close with every
switch off or a pressed Escape drops what was cached (an Escape keeps it for the run: `askAgain` lets it go, and forgets the dismissal and the refusal, for the key popup's Review permissions). The loader's `readManifest`, `readDeclaration` and `serveLive` are the reads and the serving, `fetchForInstall` and
`installFetched` the caching and the pin. Bad data from anywhere (a served file, the caching) takes the origin away whole through one function, once: before
the answer it stops the page and withdraws the question, after it the grants, the registration and the version floor go too (`Broker.forgetOrigin`); the tabs
are covered (`../app-setup/block-tabs.ts`) and the storage is kept. While the pin is made the origin reads as `settling` and holds its queue, so a page's own hint installs nothing beside it. What was allowed is kept (`rememberConsent`) until the pin lands: `resume` serves it again at start, checked, and a name or site that has moved is followed to its current version (`first-visit-keeper.ts`'s `fresh` and `switchTo`), never blocked.
`installFromHint` keeps the update, re-consent and rollback paths of an app Orivon already holds. A first visit that began from a page's hint
(`hint-host.ts`, the `https` apps) runs after the page has loaded, the same way: the page keeps running as the website it is, and Grant all loads the address
again as the app. A verifier-served origin's visit starts from its first request, in [`../app-setup/`](../app-setup/README.md). A refused origin (`visitKind` `declined`, the record in
`declined-apps.ts`, written by a Close with every switch off only) is ignored by the hint listener. Nothing is granted before the answer is yes
(`../consent/install-consent-ask.ts`); `revoke-all-grants.ts` takes back what an earlier version left to a blocked origin.

**[`app-install-subsystem.ts`](app-install-subsystem.ts) is the one wiring of
`installFromHint`.** Two call sites building their own deps could drift, one forgetting
`consent`, and every app would silently install with nothing granted.

**[`grant-without-install.ts`](grant-without-install.ts): a loopback origin is asked, not
refused,** so a local server gets the prompt a published app shows (`d-0118`). Its header lists
the bounds, and [`local-manifest-note.ts`](local-manifest-note.ts) tells `orivon://report` of a refusal.

**[`granted-origin-csp.ts`](granted-origin-csp.ts): such an origin gets the installed CSP**
(`d-0050`), because a port that works on its own server and breaks once installed was never
tested against what it ships into. It is appended to the server's own policy, on documents and
on a worker's own script (a `script` response, provisionally, as the filter's own doc says); the
isolation headers stay on documents, since COOP/COEP on the wrong response can break a working
page. A
hot-reload WebSocket on the page's own host and port passes `connect-src 'self'` (measured in
Electron 44); one on another port is refused (A241).

**[`granted-origin-csp.ts`](granted-origin-csp.ts): one handler for every such origin, not one
registration per grant.** `defaultSessionGrantedOriginCsp` decides the document's origin from the
response itself (`documentOriginOf`) and checks that origin's live grant and cache-served status
fresh on every response, so a grant, a revoke or an origin starting to be served from the pinned
cache all reach the very next load with nothing to re-register.
[`app-install-subsystem.ts`](app-install-subsystem.ts) registers it once, at startup, on
[`../sessions/web-request-owner.ts`](../sessions/web-request-owner.ts)'s default-session owner,
last among that session's `onHeadersReceived` handlers so Orivon's own policy is applied after
anything else. A cache-served origin's network-delivered document, committed in the default session
before its tab moves to the app's partition, gets this policy too; its pinned copy, served through
`protocol.handle`, never reaches this handler and carries its CSP from `csp.ts` (A110). An app that runs in the default
session is served through the verifier (`../shell/app-session.ts`), so its pinned copy reaches this handler as well and
carries the policy twice, which the browser enforces together.

**A site that holds only a code grant is served no policy of its own.** The handler never reads code grants: a document or
worker script of a site with no app grant is returned as the server sent it, whatever the site was let use through `orivon.use`.
Its inline scripts, inline handlers and `blob:` scripts run as they do on any site, and so do the ones an extension with access to the
site puts into the page, which the caller filter of `orivon.use` counts as the page's own code
(`docs/architecture/security-model.md` T52, `ADR-TBD-a-site-that-holds-a-code-grant-is-served-no-script-policy`).
