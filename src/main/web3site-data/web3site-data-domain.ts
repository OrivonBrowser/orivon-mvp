// What the Settings page may ask about a Web3site's own data: whether it is in use, its files folder, saving it as one archive, importing an export or a folder into it, opening it, and deleting it
// all. The site is named by its canonical origin and checked as the apps domain checks it.
import type { InternalCaller, InternalDomain } from '../pages/internal-ipc.js'
import type { ProvidedIntegration } from '../integrations/install-entry-points.js'
import { originOf } from '../permissions/apps-domain.js'
import type { DeleteReport } from './delete-site-data.js'
import type { FilesFolderState } from './site-files.js'
import type { SiteBusy } from './site-busy.js'
import type { ExportReply } from './export-site.js'
import type { ImportReply } from './import-site.js'

export interface SiteDataStatus {
  readonly busy: SiteBusy
  readonly filesFolder: FilesFolderState
  readonly private: boolean
  /** What the site added to the browser (its integrations), which Delete takes away with it; the armed line names them. */
  readonly providedIntegrations: readonly ProvidedIntegration[]
}

export type OpenFolderReply = { readonly ok: true } | { readonly ok: false, readonly reason: string }

export interface Web3siteDataDeps {
  readonly status: (origin: string) => Promise<SiteDataStatus>
  readonly openFolder: (origin: string) => Promise<OpenFolderReply>
  readonly deleteData: (origin: string) => Promise<DeleteReport>
  /** Asks where to save, in the window of the page that asked. */
  readonly exportData: (origin: string, caller: InternalCaller) => Promise<ExportReply>
  /** Asks what to import (an export or a folder) and imports it, in the window of the page that asked. */
  readonly importData: (origin: string, caller: InternalCaller) => Promise<ImportReply>
  /** Opens the site in a new tab of the window of the page that asked. */
  readonly openSite: (origin: string, caller: InternalCaller) => boolean
}

export function web3siteDataDomain (deps: Web3siteDataDeps): InternalDomain {
  return {
    pages: ['settings'],
    handle: async (command, caller) => {
      const request = (typeof command === 'object' && command !== null ? command : {}) as { type?: unknown, origin?: unknown }
      const origin = originOf(request.origin)
      switch (request.type) {
        case 'status':
          return origin === null ? undefined : await deps.status(origin)
        case 'openFolder':
          return origin === null ? { ok: false, reason: 'Orivon does not know this site' } : await deps.openFolder(origin)
        case 'delete':
          return origin === null ? { ok: false, failed: [], refused: 'Orivon does not know this site' } : await deps.deleteData(origin)
        case 'export':
          return origin === null ? { ok: false, reason: 'failed' } : await deps.exportData(origin, caller)
        case 'import':
          return origin === null ? { ok: false, reason: 'failed' } : await deps.importData(origin, caller)
        case 'openSite':
          return { ok: origin !== null && deps.openSite(origin, caller) }
        default:
          return undefined
      }
    }
  }
}
