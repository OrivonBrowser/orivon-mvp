// What the page server and the fixed-record reads ask of the mount table: the shapes `Sites` and `RoutedSites` answer.

import type { FetchRoute, LoadChoice } from '../protocol.js'
import type { LoadProgress } from '../../resolution/progress.js'
import type { FixedLoad, SiteRecord } from './sites.js'

/**
 * The lane a mount serves: `'page'` when the person asked to open the page it is for, `'background'` when the shell read the site for no tab (a request that carries the run's own-read secret and
 * `BACKGROUND_READ_HEADER`, which the shell makes for no website); a mount for anything else has none.
 */
export type SiteLane = 'page' | 'background'

/** What the server asks to mount a site: by the route its fetches take. */
export interface SiteSource {
  /**
   * `signal` ends this caller's wait; the mount itself ends when no caller is left waiting for it. `unspaced` is a read no page started (`Sites.get`): with no mount of the site to join, it is mounted in no partition and kept nothing.
   */
  get: (host: string, partition: string | undefined, route?: FetchRoute, retry?: boolean, fresh?: boolean | 'app', choice?: LoadChoice, lane?: SiteLane, signal?: AbortSignal, unspaced?: boolean) => Promise<SiteRecord>
  /** The mount held to one record that serves `root`, when there is one (`Sites.held`). */
  held?: (host: string, partition: string, route: FetchRoute | undefined, root: string, version?: string) => Promise<SiteRecord | undefined>
}

/** What a page's fetch of a record reads: the records it names, mounted in the partition of the code that asked. */
export interface FixedSites {
  getRecords: (label: string, load: FixedLoad, partition: string, route?: FetchRoute, signal?: AbortSignal) => Promise<SiteRecord>
}

/** What the server reads: also `latest`, for a request that names the root it reads (an install's), which asks where the name points now. */
export interface ServedSites extends SiteSource {
  latest: (host: string, partition: string | undefined, route?: FetchRoute, retry?: boolean, choice?: LoadChoice, lane?: SiteLane, unspaced?: boolean) => Promise<SiteRecord>
  /** The load the files a page asks for after its document are counted on (`Sites.documentLoad`); a table that counts none leaves it out. */
  documentLoad?: (host: string, partition: string, route?: FetchRoute) => LoadProgress | undefined
}
