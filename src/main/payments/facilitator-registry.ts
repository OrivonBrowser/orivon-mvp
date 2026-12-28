// The facilitators a payment is planned over: the rows of the registry's payment type that are on, in the person's order, each made for the
// paying site so that whatever it reads is read on that site's behalf. A row is a facilitator this build ships (a source) or one the person
// installed (reached over the integration channel); a row with neither behind it is skipped, and a private session has none at all: the
// built-in wallet is not there, and a payment in progress must survive a restart, which a private session never does.

import { entriesOf } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { Facilitator } from '../../payments/facilitator.js'
import type { SupportedAsset } from '../../payments/types.js'

/** The registry key of the payment type's one list. */
export const PAYMENT_KEY = 'payment'

/** A facilitator the build ships, and the row that stands for it. */
export interface FacilitatorSource {
  /** The row's id (`builtin:...`), which is also the facilitator's own id. */
  readonly rowId: string
  /** The facilitator for the site at `origin`. */
  readonly create: (origin: string) => Facilitator
  /** The assets it can start a route from, now. */
  readonly assets: () => readonly SupportedAsset[]
  /** The privacy protocols (`railgun`) it can shield a payment through, now. A facilitator that shields nothing leaves it out. */
  readonly shielding?: () => readonly string[]
}

/** The facilitators of the payment rows the person installed, which are reached over the integration channel. */
export interface InstalledFacilitators {
  /** The facilitator of an installed row for the site at `origin`, or undefined when the row cannot be one. */
  readonly create: (entry: IntegrationEntry, origin: string) => Facilitator | undefined
  /** The assets the row can start a route from, as its manifest declared them. */
  readonly assets: (entry: IntegrationEntry) => readonly SupportedAsset[]
}

export interface FacilitatorRegistry {
  /** The facilitators of the rows that are on, in the person's order, for the site at `origin`. */
  active: (origin: string) => readonly Facilitator[]
  /** What the planner may ask quotes for: the assets of the facilitators that are on, once each. */
  supportedAssets: () => readonly SupportedAsset[]
  /** The ids of every facilitator that has a row, on or off, in the person's order: the priority a ranking reads. None in a private session. */
  priority: () => readonly string[]
  /** The ids of the rows of the payment type, whether or not a facilitator stands behind them. */
  rowIds: () => readonly string[]
  /** The protocols the facilitators that are on can shield through, once each. */
  shielding: () => readonly string[]
}

export interface FacilitatorRegistryOptions {
  readonly entries: () => readonly IntegrationEntry[]
  readonly sources: readonly FacilitatorSource[]
  readonly installed?: InstalledFacilitators
  readonly privateSession: boolean
}

interface Row {
  readonly entry: IntegrationEntry
  readonly create: (origin: string) => Facilitator | undefined
  readonly assets: () => readonly SupportedAsset[]
  /** The protocols it shields through: none for an installed facilitator, which declares no protocol. */
  readonly shielding: () => readonly string[]
}

export function createFacilitatorRegistry (options: FacilitatorRegistryOptions): FacilitatorRegistry {
  const rows = (): readonly Row[] => {
    if (options.privateSession) return []
    return entriesOf(options.entries(), 'payment', PAYMENT_KEY).flatMap((entry): Row[] => {
      if (entry.state !== 'on') return []
      const source = options.sources.find((candidate) => candidate.rowId === entry.id)
      if (source !== undefined) return [{ entry, create: source.create, assets: source.assets, shielding: source.shielding ?? (() => []) }]
      const { installed } = options
      return entry.builtIn || installed === undefined ? [] : [{ entry, create: (origin) => installed.create(entry, origin), assets: () => installed.assets(entry), shielding: () => [] }]
    })
  }
  const rowIds = (): readonly string[] => entriesOf(options.entries(), 'payment', PAYMENT_KEY).map((entry) => entry.id)
  return {
    active: (origin) => rows().flatMap(({ entry, create }) => {
      const facilitator = create(origin)
      return facilitator?.id === entry.id ? [facilitator] : []
    }),
    supportedAssets () {
      const seen = new Set<string>()
      return rows().flatMap(({ assets }) => assets()).filter((asset) => {
        const key = `${asset.asset.code}\n${asset.asset.asset}`
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })
    },
    priority: () => options.privateSession ? [] : rowIds(),
    rowIds,
    shielding: () => [...new Set(rows().flatMap(({ shielding }) => shielding()))]
  }
}
