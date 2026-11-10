// What the Settings page may ask about a Web3site's own data: whether it is in use, its files folder, saving it as one archive, importing an export or a folder into it, opening it, and deleting it
// (with the integrations and extensions it added that the person ticked). The site is named by its canonical origin and checked as the apps domain checks it.
import type { InternalCaller, InternalDomain } from '../pages/internal-ipc.js'
import { originOf } from '../permissions/apps-domain.js'
import { KEEP_ALL } from './delete-site-data.js'
import type { DeleteChoice, DeleteReport } from './delete-site-data.js'
import type { FilesFolderState } from './site-files.js'
import type { SiteBusy } from './site-busy.js'
import type { ExportReply } from './export-site.js'
import type { ImportReply } from './import-site.js'

/** An integration or an extension the site added to the browser, as the Delete question words it. */
export interface ProvidedItem {
  readonly id: string
  readonly name: string
  /** The kind in the words a person reads: "Web3 Score", "extension". */
  readonly typeWords: string
}

/** A library the site added to the browser, as the Delete question names it. */
export interface ProvidedLibrary {
  readonly id: string
  readonly name: string
}

/** A folder the site published from this computer, as the panel words it: the short form of its content id, whether it is announced and what the pinning service holds of it. */
export interface PublishedFolder {
  readonly folder: string
  readonly announced: 'no' | 'pending' | 'yes'
  /** `none`: no service is set, or it holds nothing of this folder and was not refused; `unknown`: the service could not be asked, and `reason` says why. */
  readonly pin: 'none' | 'queued' | 'pinning' | 'pinned' | 'failed' | 'unknown'
  readonly reason?: string
}

/** What the site published from this computer, and the host of the pinning service a copy is kept at, when one is set. */
export interface PublishedStatus {
  readonly service?: string
  readonly folders: readonly PublishedFolder[]
}

export interface SiteDataStatus {
  readonly busy: SiteBusy
  readonly filesFolder: FilesFolderState
  readonly private: boolean
  /** The integrations the site added to the browser: Delete lists each, and takes away the ones the person ticks. */
  readonly providedIntegrations: readonly ProvidedItem[]
  /** The extensions the site carried and the person added: listed and ticked the same way. */
  readonly providedExtensions: readonly ProvidedItem[]
  /** The libraries the site added: no item of their own, they go with the last of its integrations. The question names them, and the Delete releases only the ones it named. */
  readonly libraries: readonly ProvidedLibrary[]
  /** How many rows of installed.json and records of grants.json this version of Orivon cannot read are kept for the site: the question lists them, ticked, and a Delete that leaves them ticked sets them aside with a copy. */
  readonly keptRecords: number
  /** How many of `keptRecords` are rows of installed.json, which the question says so, since a copy of that file is kept too. */
  readonly keptRows: number
  /** The other sites a record kept for the site names too: a Delete that sets it aside ends what their integrations were given as well, and the question says so. */
  readonly alsoFor: readonly string[]
  /** The folders the site published from this computer; absent when it published none, or from an older answer. */
  readonly published?: PublishedStatus
  /**
   * The lasting IPFS addresses the site made, when it made any: the question lists them as one item, ticked unless the person unticks it. `count` is how
   * many, left out while the IPFS node is not running or cannot say (the question never starts it).
   */
  readonly lastingAddresses?: { readonly count?: number }
  /** How many Swarm feeds the site publishes under, its integrations' included: the site's own keys stay unless the Delete question is ticked for them, and an integration's go only with that integration. */
  readonly swarmFeeds: number
  /** How many of those feeds belong to integrations installed from the site; absent when none does. */
  readonly integrationFeeds?: number
}

export type OpenFolderReply = { readonly ok: true } | { readonly ok: false, readonly reason: string }

export interface Web3siteDataDeps {
  readonly status: (origin: string) => Promise<SiteDataStatus>
  readonly openFolder: (origin: string) => Promise<OpenFolderReply>
  readonly deleteData: (origin: string, choice: DeleteChoice) => Promise<DeleteReport>
  /** Asks where to save, in the window of the page that asked. */
  readonly exportData: (origin: string, caller: InternalCaller) => Promise<ExportReply>
  /** Asks what to import (an export or a folder) and imports it, in the window of the page that asked. */
  readonly importData: (origin: string, caller: InternalCaller) => Promise<ImportReply>
  /** Opens the site in a new tab of the window of the page that asked. */
  readonly openSite: (origin: string, caller: InternalCaller) => boolean
}

/** The most ids of any kind a Delete request may name: a site adds a handful, and a larger list is not one the page made. */
const MAX_CHOSEN = 256

const idsOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string' && id.length <= 2048).slice(0, MAX_CHOSEN) : []

/** What a Delete request ticked, and the libraries it showed. Anything unreadable ticks nothing, which keeps every item, every library, every lasting address and the records this version cannot read. */
export function choiceOf (value: unknown): DeleteChoice {
  if (typeof value !== 'object' || value === null) return KEEP_ALL
  const { integrations, extensions, libraries, keptRecords, addresses, feedKeys } = value as { integrations?: unknown, extensions?: unknown, libraries?: unknown, keptRecords?: unknown, addresses?: unknown, feedKeys?: unknown }
  return { integrations: idsOf(integrations), extensions: idsOf(extensions), libraries: idsOf(libraries), keptRecords: keptRecords === true, addresses: addresses === true, ...(feedKeys === true ? { feedKeys: true } : {}) }
}

export function web3siteDataDomain (deps: Web3siteDataDeps): InternalDomain {
  return {
    pages: ['settings'],
    handle: async (command, caller) => {
      const request = (typeof command === 'object' && command !== null ? command : {}) as { type?: unknown, origin?: unknown, remove?: unknown }
      const origin = originOf(request.origin)
      switch (request.type) {
        case 'status':
          return origin === null ? undefined : await deps.status(origin)
        case 'openFolder':
          return origin === null ? { ok: false, reason: 'Orivon does not know this site' } : await deps.openFolder(origin)
        case 'delete':
          return origin === null ? { ok: false, failed: [], refused: 'Orivon does not know this site' } : await deps.deleteData(origin, choiceOf(request.remove))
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
