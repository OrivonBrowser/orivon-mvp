// What the Settings page may ask about a Web3site's own data: whether it is in use, its files folder, saving it as one archive, filling its files from a folder, and deleting it
// all. The site is named by its canonical origin and checked as the apps domain checks it.
import type { InternalCaller, InternalDomain } from '../pages/internal-ipc.js'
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
}

export type OpenFolderReply = { readonly ok: true } | { readonly ok: false, readonly reason: string }

export interface Web3siteDataDeps {
  readonly status: (origin: string) => Promise<SiteDataStatus>
  readonly openFolder: (origin: string) => Promise<OpenFolderReply>
  readonly deleteData: (origin: string) => Promise<DeleteReport>
  /** Asks where to save, in the window of the page that asked. */
  readonly exportData: (origin: string, caller: InternalCaller) => Promise<ExportReply>
  /** Asks for a folder and fills the site's files folder from it, in the window of the page that asked. */
  readonly importFolder: (origin: string, caller: InternalCaller) => Promise<ImportReply>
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
        case 'importFolder':
          return origin === null ? { ok: false, reason: 'failed' } : await deps.importFolder(origin, caller)
        default:
          return undefined
      }
    }
  }
}
