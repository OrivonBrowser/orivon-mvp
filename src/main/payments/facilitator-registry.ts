// The facilitators a payment is planned over: the rows of the registry's payment type that are on, in the person's order, each made for the
// paying site so that whatever it reads is read on that site's behalf. A row with no facilitator behind it (an installed one, until the
// channel that carries it exists) is skipped, and a private session has none at all: the built-in wallet is not there, and a payment in
// progress must survive a restart, which a private session never does.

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
}

export interface FacilitatorRegistry {
  /** The facilitators of the rows that are on, in the person's order, for the site at `origin`. */
  active: (origin: string) => readonly Facilitator[]
  /** What the planner may ask quotes for: the assets of the facilitators that are on, once each. */
  supportedAssets: () => readonly SupportedAsset[]
}

export interface FacilitatorRegistryOptions {
  readonly entries: () => readonly IntegrationEntry[]
  readonly sources: readonly FacilitatorSource[]
  readonly privateSession: boolean
}

export function createFacilitatorRegistry (options: FacilitatorRegistryOptions): FacilitatorRegistry {
  const rows = (): readonly { readonly entry: IntegrationEntry, readonly source: FacilitatorSource }[] => {
    if (options.privateSession) return []
    return entriesOf(options.entries(), 'payment', PAYMENT_KEY).flatMap((entry) => {
      const source = entry.state === 'on' ? options.sources.find((candidate) => candidate.rowId === entry.id) : undefined
      return source === undefined ? [] : [{ entry, source }]
    })
  }
  return {
    active: (origin) => rows().flatMap(({ entry, source }) => {
      const facilitator = source.create(origin)
      return facilitator.id === entry.id ? [facilitator] : []
    }),
    supportedAssets () {
      const seen = new Set<string>()
      return rows().flatMap(({ source }) => source.assets()).filter((asset) => {
        const key = `${asset.asset.code}\n${asset.asset.asset}`
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })
    }
  }
}
