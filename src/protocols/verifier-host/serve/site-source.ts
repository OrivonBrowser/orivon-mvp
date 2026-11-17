// What the page server and the fixed-record reads ask of the mount table: the shapes `Sites` and `RoutedSites` answer.

import type { FetchRoute, LoadChoice } from '../protocol.js'
import type { LoadProgress } from '../../resolution/progress.js'
import type { FixedLoad, SiteRecord } from './sites.js'

/** The lane a mount serves when the person asked to open the page it is for; a mount for anything else has none. */
export type SiteLane = 'page'

/** What the server asks to mount a site: by the route its fetches take. */
export interface SiteSource {
  /** `share`: for a mount with no partition (nothing is kept), the partition whose share of the mounts it counts against. */
  get: (host: string, partition: string | undefined, route?: FetchRoute, retry?: boolean, fresh?: boolean, choice?: LoadChoice, lane?: SiteLane, share?: string) => Promise<SiteRecord>
  /** The mount held to one record that serves `root`, when there is one (`Sites.held`). */
  held?: (host: string, partition: string, route: FetchRoute | undefined, root: string) => Promise<SiteRecord | undefined>
}

/** What a page's fetch of a record reads: the records it names, mounted in the partition of the code that asked. */
export interface FixedSites {
  getRecords: (label: string, load: FixedLoad, partition: string, route?: FetchRoute) => Promise<SiteRecord>
}

/** What the server reads: also `latest`, for a request that names the root it reads (an install's), which asks where the name points now. */
export interface ServedSites extends SiteSource {
  latest: (host: string, partition: string | undefined, route?: FetchRoute, retry?: boolean, choice?: LoadChoice, lane?: SiteLane) => Promise<SiteRecord>
  /** The load the files a page asks for after its document are counted on (`Sites.documentLoad`); a table that counts none leaves it out. */
  documentLoad?: (host: string, partition: string, route?: FetchRoute) => LoadProgress | undefined
}
