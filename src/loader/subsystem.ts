// The loader's entry in src/main/subsystems.ts's registry -- see that
// file's header (append-only, one import + one array entry) and
// docs/development/parallel-work.md.
//
// BUILDS AND PUBLISHES A REAL LOADER (`afterReady`), and restores ADR-0007
// cache-serving for every app already pinned here, beside the window (`afterWindow`).
//
// load() now has a real caller: the discovery trigger -- the `<link
// rel="orivon-manifest">` hint listener -- is wired in src/main/
// manifest-hint.ts, a separate subsystem listed after this one, since it is
// shell UI rather than loader construction. It is the ONLY trigger: there is
// no "Open as app" action, because a Web3site is the URL, not a thing a user
// converts a website into (capability-api.md's 2026-09-03 correction).
//
// dev-serve.ts's hook is the one e2e-only exception -- reachable from
// Playwright's evaluate(), never from a real page -- and it drives serving
// directly rather than load(), because install-origin.ts's
// https/public-unicast-only rule (A46) has no exception a hermetic loopback
// suite could satisfy.
//
// MUST BE LISTED AFTER brokerIpcSubsystem in subsystems.ts (that file's own
// header says so): S4-6 made this load-bearing rather than merely prudent --
// ctx.broker now reads the live grant ledger for the served bundle's CSP
// (electron/serve.ts's registerServingFor), so an undefined ctx.broker here
// would mean every app's connect-src silently narrows to 'self' only.

import { electronFetch } from './electron/fetch.js'
import { electronResolveSite } from './electron/resolve.js'
import { endLiveFor, registerServingFor, serveLiveFor } from './electron/serve.js'
import { restorePinnedServing } from './electron/restore.js'
import { maybeInstallDevServeHook } from './dev-serve.js'
import { appsDirectoryOf, nodeLoaderStorage } from './cache/node-storage.js'
import { pinFormatReading, rewritePinFormat } from './cache/pin-format.js'
import { UPDATE_CHECK_INTERVAL_MS, createLoader } from './index.js'
import { publishLoader, type Subsystem } from '../main/registry.js'
import { recordOfPin } from '../broker/policy/pin.js'
import { configurePinnedRecord, verifierContentAddress } from '../main/verifier/verifier-subsystem.js'
import { setPinFormatReader } from '../main/diagnostics/pin-format-hook.js'
import { bundlesRoot } from '../main/integrations/bundle-folder.js'
import { whenMarked } from '../main/startup/startup-marks-runner.js'

/** Installed apps served again at once until the first window is shown (its first paint is not fought for), and from then on. */
const RESTORE_WIDTH_BEFORE_WINDOW = 2
const RESTORE_WIDTH_AFTER_WINDOW = 6

/** What `afterReady` leaves for `afterWindow`: serving every pinned app again. Undefined where `afterReady` did not get this far. */
let restoreApps: (() => Promise<void>) | undefined

/** What `afterReady` leaves for `afterWindow` to run first: the rewrite of the stored pins that are not in the current form, once. It never throws. */
let rewritePins: (() => Promise<void>) | undefined

export const loaderSubsystem: Subsystem = {
  name: 'loader',
  afterReady: async (ctx) => {
    const storage = nodeLoaderStorage(ctx.app.getPath('userData'))
    const loader = createLoader({
      fetch: electronFetch,
      storage,
      now: () => Date.now(),
      // T12/A46: Chromium's OWN resolver (net.resolveHost), the SAME one
      // electronFetch's net.fetch will consult -- deliberately NOT
      // node-adapters.ts's node:dns-based resolveHost (the broker's own
      // outbound tcp.connect uses that one correctly, because it dials with
      // real node:net sockets; this loader dials nothing of the kind). See
      // electron/resolve.ts's own header for why these are two
      // implementations of two different things, not a Rule 3 violation.
      resolve: electronResolveSite,
      // ADR-0007's serve-from-cache half: whatever eventually calls
      // load() (a future consent-flow lane) gets serving registered for
      // that origin immediately, in this same run -- restorePinnedServing
      // (afterWindow) is the OTHER half, covering an app installed in a PRIOR run.
      // `ctx.broker` is threaded through so the served bundle's CSP
      // (S4-6, connect-src.ts) reads this origin's LIVE grant on every
      // request rather than none at all -- see registerServingFor's own
      // doc for why `undefined` (no broker subsystem this run) still
      // serves the app correctly, just with a narrower header.
      onInstalled: async (origin) => { await registerServingFor(storage, origin, ctx.broker, ctx.libraries) },
      serveLive: async (bundle) => { await serveLiveFor(bundle, ctx.broker) },
      endLive: endLiveFor,
      updateCheckIntervalMs: UPDATE_CHECK_INTERVAL_MS,
      contentAddress: async (origin, latest) => await verifierContentAddress(origin, undefined, latest),
      // Read per load: an installed app the person routed is not asked about from this machine.
      updatesPaused: (origin) => ctx.routes?.hub.isRouted(origin) === true,
      ...(ctx.libraries === undefined ? {} : { libraries: ctx.libraries })
    })
    publishLoader(ctx, loader)
    // An installed app's name is read again for the record it was installed from (`contenthash` when its pin names none).
    configurePinnedRecord(async (origin) => recordOfPin(await loader.pinFor(origin)))
    maybeInstallDevServeHook(async (origin) => { await registerServingFor(storage, origin, ctx.broker, ctx.libraries) })

    // ADR-0007's serve-from-cache half (electron/serve.ts): protocol.handle
    // serving for every app this machine already has a pin for, so a
    // previously-installed app keeps working offline across a restart with no
    // dependency on the consent-flow UI that triggers a fresh load(). It runs
    // in the start's tail, not here: it can take seconds on a profile with
    // many apps, and the window needs none of it. Several apps at a time,
    // more once the first window is shown (electron/restore.ts).
    restoreApps = async () => { await restorePinnedServing(storage, ctx.broker, ctx.libraries, { width: RESTORE_WIDTH_BEFORE_WINDOW, widerTo: RESTORE_WIDTH_AFTER_WINDOW, widenWhen: whenMarked('windowShown') }) }
    // The pins and pending consents written in the earlier form are rewritten once, before any app is served again, in the apps' folders and the integrations' bundle store alike.
    const userData = ctx.app.getPath('userData')
    setPinFormatReader(pinFormatReading)
    rewritePins = async () => { await rewritePinFormat({ apps: appsDirectoryOf(userData), bundles: bundlesRoot(userData), now: () => Date.now() }) }
  },
  // Runs after the route's and the extensions' tails (list order, subsystems.ts), so every session is routed before an
  // app's session is prepared. The gate on web pages opens when it ends, so no tab for an installed app is made before
  // its serving is in place (startup/DESIGN.md).
  afterWindow: async () => {
    await rewritePins?.()
    await restoreApps?.()
  }
}
