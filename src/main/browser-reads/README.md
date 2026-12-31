# `src/main/browser-reads/`: what a page may read of the browser itself

**What lives here.** The two answers behind the grants `integrations.list` and `install.id`: `orivon.integrations.installed()`, the packages
installed in this browser (`installed-list.ts`, kept between calls by `installed-lookup.ts`), and `orivon.app.clientId()`, this computer's id for
the asking site (`client-id.ts`). `browser-reads-subsystem.ts` publishes both on the context (`ctx.installedIntegrations`, `ctx.clientId`), and the
broker's control channel calls them only after it has checked the grant (`src/broker/transport/dispatch/`).

**What an answer holds.** The list is one entry per package, reduced to its name, title, version, the bundle's root hash, the integration types it
implements, how many members it has and where it was installed from (the content's address under the scheme the browser's own integrations serve for the record type of the pin the bundle store holds for the site that offered it, or that site's origin when none does; the browser's own are the ones it carries and the packets its build adds, never one a person added); no grant, no setting, no per-site data and no order the person chose (it is
sorted by name). It is built once and kept until the registry announces a change (`IntegrationsService.onChange`), and for 30 seconds at most
besides, because a bundle's pin is written a moment before the registry's change and taken back with none when an install is undone. A private
window rejects `unavailable`: its registry is the profile's, so the list would link the private session to the profile.

The id is an HMAC-SHA256 of `orivon-client-id-v1`, a NUL byte and the asking origin's isolation key (the key the grant is checked under), keyed by
the install ID. The install ID belongs to this computer, not to a profile: it comes from the operating system's machine ID, so the id is the same in
every profile and OS account, survives a reinstall, and is not changed by erasing the usage statistics. The statistics server receives the install
ID and so can compute any site's id; a site can neither compute another's nor recover the install ID. It exists only while the person's acceptance
of usage statistics is live: with none, the call rejects `unavailable` (`src/telemetry/runner.ts`'s `liveInstallId` is the one read of the install ID). A site the default
profile gives the grant to with no question (`../consent/given-sites.ts`) is answered only under an acceptance of the notice that says so (`SITES_NOTICE_VERSION`).

**Tied to Electron.** Durable: `installed-list.ts`, `installed-lookup.ts` and `client-id.ts` are plain functions over what they are handed. Only the
subsystem file reads the running browser, through the context.

**What it depends on.** [`src/contracts/`](../../contracts/), [`src/broker/errors.ts`](../../broker/errors.ts), the pin type of
[`src/broker/policy/pin.ts`](../../broker/policy/pin.ts), `isolationKeyFromUrl` of [`src/broker/policy/origin.ts`](../../broker/policy/origin.ts),
the registry's rows of [`src/integrations/`](../../integrations/README.md), `ADDRESSES` of [`src/protocols/address.ts`](../../protocols/address.ts) (the schemes integrations claim),
[`../integrations/`](../integrations/README.md) (`packages.ts` groups the registry's rows into packages and `bundle-folder.ts` says where the
bundles are kept; the names a profile holds come from `ctx.integrationInstall`), the loader's pin reader of
[`src/loader/cache/node-storage.ts`](../../loader/cache/node-storage.ts), and [`src/telemetry/runner.ts`](../../telemetry/runner.ts) (`liveInstallId`).

**What it must never import.** `electron`, `src/broker/` internals beyond the three named above, the node, verifier and wallet subsystems
(`../integrations/detail-deps.ts` pulls them in), and anything that opens a connection or a window.

**Owner stream.** `shell`.
