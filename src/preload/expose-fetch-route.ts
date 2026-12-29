// The preload-side wiring that installs the routed network path into a tab's
// main world. Each installer below is a payload SERIALISED into the main
// world and may reference nothing outside its own body, while this is
// ordinary preload code that imports freely -- the reason the two live in
// different files. They run in order, handing each other their work through
// a slot on the page's window that the last step removes (README.md's
// Design notes).

import { contextBridge } from 'electron'
import { installRoutedWire } from './routed/wire.js'
import { installRoutedDial } from './routed/dial.js'
import { installRoutedCore, releaseRoutedSlot } from './routed/core.js'
import { installRoutedEvents } from './routed/events.js'
import { installFetchRoute } from './routed/fetch.js'
import { installXhrResponse } from './routed/xhr-response.js'
import { installXhrRoute } from './routed/xhr.js'
import { installEventSourceRoute } from './routed/eventsource.js'
import { installWebSocketFrames } from './routed/websocket-frames.js'
import { installWebSocketRoute } from './routed/websocket.js'

/** The literal `webPreferences.additionalArguments` flag `src/main/
 * tab-view.ts`'s `appTabArgsFor` sets -- duplicated here rather than
 * imported (src/preload/README.md forbids importing anything under
 * src/main/ except ./channels.ts, and this is not a channel), the same
 * choice `newtab.ts`'s own `--orivon-newtab-url=` flag already made. */
const APP_TAB_FLAG = '--orivon-app-tab'

/** Dependency order: each one reads what the ones before it published. */
const INSTALLERS: ReadonlyArray<(isAppTab: boolean) => void> = [
  installRoutedWire, installRoutedDial, installRoutedCore, installRoutedEvents,
  installFetchRoute, installXhrResponse, installXhrRoute, installEventSourceRoute,
  installWebSocketFrames, installWebSocketRoute
]

/**
 * Fail-open, same shape as surface/orivon.ts's own `exposeOrivon()`:
 * `contextBridge.executeInMainWorld` is `@experimental` and may be absent
 * or throw, in which case the page keeps its native globals rather than
 * preload aborting. Reads `isAppTab` synchronously off `process.argv` --
 * available here (the isolated world), unlike inside the installers, which
 * run in the main world and have no `process` -- so it crosses as a plain
 * boolean argument instead. Each installer's trailing `target` parameter is
 * left OMITTED, so its own default (the real main-world `window`) applies.
 *
 * The final `releaseRoutedSlot` call runs even when `isAppTab` is false,
 * unlike the installer loop above it: `exposeOrivon()` (surface/orivon.ts),
 * which ran before this on every ordinary tab, always leaves its own
 * private internal-net slot on `target` (surface/README.md's Design
 * notes), app tab or not, and this is what releases it.
 */
export function exposeFetchRoute (): void {
  const isAppTab = process.argv.includes(APP_TAB_FLAG)
  if (isAppTab) runInstallers()
  releaseSlot()
}

/**
 * The routed path in the main world of a sealed integration host whose type reaches the network, where there is no app tab and
 * `orivon.internal-net` is left by integration-host-net-world.ts instead of by `installOrivon`. Each request that would leave the
 * host's own origin goes over `orivonIntegration.net` as an app's does over `orivon.net`; a denied dial hands the request to the
 * native API, which the host's session cancels.
 */
export function exposeHostRoutedNetwork (): void {
  runInstallers()
  releaseSlot()
}

function runInstallers (): void {
  for (const func of INSTALLERS) {
    try {
      contextBridge.executeInMainWorld({ func, args: [true] })
    } catch (error) {
      console.error('[orivon] a routed network global was not installed', error)
    }
  }
}

function releaseSlot (): void {
  try {
    contextBridge.executeInMainWorld({ func: releaseRoutedSlot, args: [] })
  } catch (error) {
    console.error('[orivon] the routed network slot was not released', error)
  }
}
