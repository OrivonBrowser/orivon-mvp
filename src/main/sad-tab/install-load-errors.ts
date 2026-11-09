// Watches every tab for a page that fails to load, so the load-error sheet can say so (load-error-watch.ts).
import { requestSlot } from '../overlays/tab-slots.js'
import { upgradeTracker } from '../privacy/https-fallback.js'
import { partitionAfterFileBlock } from '../local-files/partition.js'
import { onionRefusals } from '../route/onion-guard.js'
import { pendingRefusals } from '../route/pending-namespace-guard.js'
import type { ShellInstaller } from '../shell/shell-installers.js'
import { forgetLoadErrors, watchLoadErrors, type LoadErrorDeps } from './load-error-watch.js'

export const installLoadErrors: ShellInstaller = {
  name: 'load-errors',
  install: (_app, services) => {
    const deps: LoadErrorDeps = {
      findTab: (contents) => services.windows.findTab(contents),
      ask: requestSlot,
      claimed: (id, url, code) => upgradeTracker.claims(id, url, code),
      onionRefused: (id, url) => onionRefusals.claims(id, url) !== undefined,
      heldNamespace: (id, url) => pendingRefusals.claims(id, url),
      movesTab: (partition, url, code) => partitionAfterFileBlock(url, code, true, partition) !== undefined
    }
    services.tabLifecycle.subscribe({
      tabCreated: (contents) => { watchLoadErrors(contents, deps) },
      viewReplaced: (old, contents) => { forgetLoadErrors(old); watchLoadErrors(contents, deps) }
    })
  }
}
