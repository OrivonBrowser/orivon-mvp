// Watches every tab for a page that fails to load, so the load-error sheet can say so (load-error-watch.ts).
import { requestSlot } from '../overlays/tab-slots.js'
import { upgradeTracker } from '../privacy/https-fallback.js'
import { partitionAfterFileBlock } from '../local-files/partition.js'
import { loadRefusals } from '../route/load-refusals.js'
import { pendingRefusals } from '../route/pending-namespace-guard.js'
import { bridgeSheetWordFor } from '../route/bridge/bridge-sheet.js'
import { relayReasonFor } from '../route/name-relay/relay-status.js'
import type { ShellInstaller } from '../shell/shell-installers.js'
import { forgetLoadErrors, watchLoadErrors, type LoadErrorDeps } from './load-error-watch.js'

/** Chromium's code for a CONNECT that was answered with a failure, which is what the name relay's refusal of a secure connection comes to. */
const TUNNEL_FAILED = -111

export const installLoadErrors: ShellInstaller = {
  name: 'load-errors',
  install: (_app, services) => {
    const deps: LoadErrorDeps = {
      findTab: (contents) => services.windows.findTab(contents),
      ask: requestSlot,
      claimed: (id, url, code) => upgradeTracker.claims(id, url, code),
      refused: (id, url) => loadRefusals.claims(id, url),
      heldNamespace: (id, url) => pendingRefusals.claims(id, url),
      relay: (url, code) => code === TUNNEL_FAILED ? relayReasonFor(url) : undefined,
      bridge: (contents, url, code) => bridgeSheetWordFor(contents.session, url, code),
      movesTab: (partition, url, code) => partitionAfterFileBlock(url, code, true, partition) !== undefined
    }
    services.tabLifecycle.subscribe({
      tabCreated: (contents) => { watchLoadErrors(contents, deps) },
      viewReplaced: (old, contents) => { forgetLoadErrors(old); watchLoadErrors(contents, deps) }
    })
  }
}
