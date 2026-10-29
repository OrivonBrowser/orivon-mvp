// Test builds only: lets an end-to-end spec add or remove the integrations a site offers, which only the pages of the
// Web3sites screen reach otherwise, and read how each ended. The install itself is the real one, its question included: a
// spec answers it in the panel (test/support/question-support.ts). Reachable only from Node code already running in this
// process (Playwright's ElectronApplication.evaluate()), never from a renderer-reachable surface, and absent from an ordinary
// build: same gate and reasoning as ../shell/question/question-test-hook.ts.
import type { InstallFromReply } from '../integrations/install-entry-points.js'
import type { IntegrationInstall } from '../integrations/integration-install.js'
import type { InstallRunResult } from '../integrations/install-runner.js'
import type { RemoveResult } from '../integrations/remove-integration.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

export interface IntegrationInstallTestHook {
  /** Starts an install of what `url` offers; its outcome is appended to `outcomes` once the question is answered. */
  readonly install: (url: string, ids?: readonly string[]) => void
  /** The Integrations page's 'Add from a site...': starts an install of the site at the typed `address`; the reply is appended to `replies`. */
  readonly installFrom: (address: string) => void
  /** Removes the integration `id` (`<origin>#<declarationId>`); how it ended is appended to `removals`. */
  readonly remove: (id: string) => void
  readonly outcomes: InstallRunResult[]
  readonly removals: RemoveResult[]
  readonly replies: InstallFromReply[]
}

declare global {
  // Undefined except inside a process this hook was installed in.
  var __orivonDevIntegrationInstall: IntegrationInstallTestHook | undefined
}

export function installIntegrationInstallTestHook (service: IntegrationInstall): void {
  if (!SEAM_ENABLED) return
  const outcomes: InstallRunResult[] = []
  const removals: RemoveResult[] = []
  const replies: InstallFromReply[] = []
  globalThis.__orivonDevIntegrationInstall = {
    outcomes,
    removals,
    replies,
    installFrom: (address) => {
      void service.installFrom(address).then((reply) => { replies.push(reply) }).catch((error: unknown) => { console.error('[integrations] the test hook\'s install from an address failed:', error) })
    },
    install: (url, ids) => {
      void service.install({ hintedUrl: url, ...(ids === undefined ? {} : { ids }) }).then((outcome) => { outcomes.push(outcome) }).catch((error: unknown) => { console.error('[integrations] the test hook\'s install failed:', error) })
    },
    remove: (id) => {
      void service.remove(id).then((outcome) => { removals.push(outcome) }).catch((error: unknown) => { console.error('[integrations] the test hook\'s removal failed:', error) })
    }
  }
}
