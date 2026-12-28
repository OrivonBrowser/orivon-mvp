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
applies the offered root on Yes or a confirmed Trust & Force, and reloads every tab on the origin. From the yes, every open tab on it is covered at once
(`update-cover.ts`, over `../app-setup/tab-screens.ts`) with "Updating <app>" and both versions, until the new page is ready or the update fails (Design notes).
`update-watch.ts` looks again at each origin it is given: every 5 minutes at each origin with an open app tab, and, for the integrations a site offered, every 30 minutes at each origin one was added from whether or not a tab is open (`../integrations/integration-updates.ts`), leaving out what `watch-paused.ts` names (an unpacked folder); and
`dialog-caller.ts` finds the tab that raised a question.

`integration-install-subsystem.ts` builds the install of a site's integrations (`../integrations/`): the store of the bundles they run from, the decoder
runner, the question and the broker's doors for an integration's principal. It publishes `ctx.integrationInstall` at once, puts back beside the first
window what the installed integrations had (`put-back-installed.ts`, `putBack`), then adds the build's packages (`../preinstalled/`, `firstPass`). `site-extensions.ts` is the adapter that lets it install and update the extensions a site carries through the extensions subsystem (`../extensions/`), which asks and records them. `update-hosts.ts`: an update's stop. Its removal forgets grants, files folder (`forgetPrincipalFiles`) and node pins. `integration-install-test-hook.ts`: the specs' entry.

**Tied to Electron.** `app-install-subsystem.ts`, `integration-install-subsystem.ts` and `manifest-hint.ts` import `electron`; the
others -- `granted-origin-csp.ts` included -- must not. `update-cover.ts` imports it for types only.

**What it depends on.** [`../../broker/`](../../broker/) (`broker-contracts.ts` type,
`policy/origin.ts`, `policy/update.ts`, `policy/manifest-patterns.ts`, `grants/origin-hash.ts`,
`transport/token-bucket.ts`), [`../../loader/`](../../loader/) (`index.ts` type,
`manifest/manifest.ts`, `electron/serve.ts`'s `liveCspHeaderFor` and
`isOriginServedFromCacheSync`), [`../app-setup/`](../app-setup/) (`TabScreens`, a type), [`../integrations/`](../integrations/) (the install and removal of integrations, wired by `integration-install-subsystem.ts`), [`../web3site-data/site-deleted-hook.ts`](../web3site-data/site-deleted-hook.ts) (`tellSiteDeleted`; subsystem file only), [`../verifier/`](../verifier/) (`forgetCodeFiles`: a removed integration's partitions; `recordedResolverName`, `provingNodeRowOf`: what an offer names; subsystem file only; `GivenGrants`, a type), [`../default-profile/`](../default-profile/) (`defaultProfileOn`, subsystem file only), [`../unpacked/`](../unpacked/) (subsystem file only), [`../diagnostics/problem-hook.ts`](../diagnostics/problem-hook.ts) (`first-visit.ts` notes a failed setup), [`../../trust/ddoc.ts`](../../trust/ddoc.ts) (`ddocVerdict`), [`../browsing/shown-name.ts`](../browsing/shown-name.ts) (`shownAt`), [`../consent/`](../consent/) (`install-consent*`,
`update-outcomes*`), [`../dev/`](../dev/) (`dev-mode.ts`, `eth-resolver.ts`'s name pattern, `score-levels.ts`),
[`../extensions/extensions-subsystem.ts`](../extensions/extensions-subsystem.ts)'s `ExtensionsApi` type (`site-extensions.ts` hands it to the integrations' install), [`../extensions/site-reach-runner.ts`](../extensions/site-reach-runner.ts)'s
`extensionNamesForOrigin` (the extensions disclosure of `docs/planning/extensions-exploration.md`, wired into
the install-consent prompts as `../consent/README.md` describes),
[`../sessions/web-request-owner.ts`](../sessions/web-request-owner.ts),
[`../../contracts/`](../../contracts/), the top-level `channels.ts`/`registry.ts`,
`node:async_hooks`.

**What it must never import.** `electron`, outside the files named above. No file here
constructs its own `Broker` or `Loader`: read `ctx.broker`/`ctx.loader` from `registry.ts`.

**Owner stream.** `loader`. Maintenance only.

**Why it is so** is in [`DESIGN.md`](DESIGN.md): read it only when changing a decision there.
