# `src/main/browser-reads/`: what a page may read of the browser itself

**What lives here.** The two answers behind the grants `integrations.list` and `install.id`: `orivon.integrations.installed()`, the packages
installed in this browser (`installed-list.ts`), and `orivon.app.clientId()`, this browser's id for the asking site (`client-id.ts`).
`browser-reads-subsystem.ts` publishes both on the context (`ctx.installedIntegrations`, `ctx.clientId`), and the broker's control channel
calls them only after it has checked the grant (`src/broker/transport/dispatch/`).

**What an answer holds.** The list is one entry per package, reduced to its name, title, version, the bundle's root hash, the integration types it
implements, how many members it has and where it was installed from; no grant, no setting, no per-site data and no order the person chose (it is
sorted by name). The id is an HMAC of the asking origin under the install ID, so it is the same on every call, different for every other origin,
and the install ID itself never leaves. It exists only while the person's acceptance of usage statistics is live: with none, the call rejects
`unavailable` (`src/telemetry/runner.ts`'s `liveInstallId` is the one read of the install ID).

**Tied to Electron.** Durable: `installed-list.ts` and `client-id.ts` are plain functions over what they are handed. Only the subsystem file reads the
running browser, through the context.

**What it depends on.** [`src/contracts/`](../../contracts/), [`src/broker/errors.ts`](../../broker/errors.ts), the pin type of
[`src/broker/policy/pin.ts`](../../broker/policy/pin.ts), [`../integrations/`](../integrations/README.md) (`packages.ts` groups the registry's rows
into packages; `detail-deps.ts` gives the names a profile holds), and [`src/telemetry/runner.ts`](../../telemetry/runner.ts) (`liveInstallId`).

**What it must never import.** `electron`, `src/broker/` internals beyond the two named above, and anything that opens a connection or a window.

**Owner stream.** `shell`.
