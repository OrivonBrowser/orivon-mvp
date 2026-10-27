// What a request of a site is stamped with: the person's choice for it, the transports held until a broad grant is confirmed, and whether
// the site keeps data in this browser while the plain http row can be tried. No `electron` import: the inputs come in.

import type { HeldTransport } from '../../protocols/resolution/walk.js'
import type { LoadChoice } from '../../protocols/verifier-host/protocol.js'
import type { SiteDataHold } from './site-data-hold.js'

export interface StampedChoiceInputs {
  /** The person's choice for the site, none before the store exists. */
  readonly chosen: (origin: string) => LoadChoice
  readonly held: (origin: string) => readonly HeldTransport[]
  /** Whether the plain http row can be tried: only then does what a site keeps decide anything, and only then is it read. */
  readonly httpRowOn: () => boolean
  /** What the sites keep in this browser; none until the reader exists. */
  readonly siteData: () => SiteDataHold | undefined
}

export function createStampedChoice (inputs: StampedChoiceInputs): {
  /** The choice of the site at `origin` as last read. */
  readonly choiceOf: (origin: string) => LoadChoice
  /** The same, after what the site keeps is read when `pageLoad`: the walk may fall to a plain http row. Any other request keeps the last answer. */
  readonly stampedChoiceOf: (origin: string, pageLoad: boolean) => Promise<LoadChoice>
} {
  const choiceOf = (origin: string): LoadChoice => {
    const choice = inputs.chosen(origin)
    const held = inputs.held(origin)
    const holding = held.length > 0 ? { ...choice, holdUnchecked: held } : choice
    return inputs.httpRowOn() && inputs.siteData()?.keeps(origin) === true ? { ...holding, holdsSiteData: true } : holding
  }
  return {
    choiceOf,
    stampedChoiceOf: async (origin, pageLoad) => {
      if (pageLoad && inputs.httpRowOn()) await inputs.siteData()?.refresh(origin)
      return choiceOf(origin)
    }
  }
}
