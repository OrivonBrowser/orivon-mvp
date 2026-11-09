// What the site-info controller may ask of the verifier about where a site loads from: the person's choice for one site, the order the
// verifier falls back through, and what the rows an installed integration brought are called.

import type { InstalledRows, LoadRow } from '../../protocols/resolution/load-order.js'
import type { LoadChoice } from '../../protocols/verifier-host/protocol.js'

/** The person's choices of where each site loads from, and the order they fall back to. */
export interface LoadChoiceAccess {
  readonly get: (origin: string) => LoadChoice
  /** False when the row is not one of the table. */
  readonly setFrom: (origin: string, row: string | undefined) => boolean
  readonly setCrossCheck: (origin: string, on: boolean) => boolean
  /** Why a choice for the site was not kept, in words the person reads, or undefined when the store would take one. */
  readonly refusalOf?: (origin: string) => string | undefined
  /** The order the verifier loads by now. */
  readonly order: () => readonly LoadRow[]
  /** What the rows an installed integration brought are called and load. */
  readonly installedRows?: () => InstalledRows
  /** Resolves once the service workers a change of the site's choice took off are gone. */
  readonly workersDropped?: (origin: string) => Promise<void>
}
