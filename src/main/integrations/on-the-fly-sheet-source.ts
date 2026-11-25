// The way out of the missing-provider sheet for a site that carries an integration of its own for the code: "Use the site's own
// <name>", first and selected, which runs it for that site alone, only while one of its pages is open, and starts its host as the
// person presses Continue. Offered in a private window too, where nothing is kept after the window closes. The catalogue's candidates
// follow it (`./catalogue-sheet-source.ts`).
import { formatOriginForDisplay } from '../consent/grant-prompt-origin.js'
import type { SheetEntry, SheetEntrySource } from '../consent/missing-provider-sheet.js'
import type { SubsystemContext } from '../registry.js'
import type { OnTheFly, OnTheFlyOffer } from './on-the-fly.js'

export interface OnTheFlySheetDeps {
  /** Read at each sheet: the service is published after the sheet is built. */
  readonly onTheFly: () => Pick<OnTheFly, 'offersFor' | 'choose' | 'startChosen'> | undefined
  /** Tells the person the choice was not kept and why (the store's words), so that they know the site's integration will not run. */
  readonly refused?: (name: string, why: string) => void
}

/** Said when the store refused a choice without saying why. */
const NOT_KEPT = 'Orivon could not keep this choice.'

const levelWords = (level: OnTheFlyOffer['level']): string => level === undefined ? '' : level === null ? ' · Not rated' : ` · Score L${String(level)}`

export function onTheFlySheetSource (deps: OnTheFlySheetDeps): SheetEntrySource {
  return async (request) => {
    const { origin } = request
    if (origin === undefined) return []
    const service = deps.onTheFly()
    if (service === undefined) return []
    const offers = await service.offersFor(origin, request.code)
    return offers.map((offer, index): SheetEntry => ({
      option: {
        id: `on-the-fly-${String(index)}`,
        message: `Use the site's own ${offer.name}`,
        detail: `runs only inside ${formatOriginForDisplay(origin)}${levelWords(offer.level)}`,
        ...(offer.level === undefined ? {} : { score: offer.level })
      },
      preselected: index === 0,
      choose: () => {
        let why: string | undefined
        if (!service.choose(origin, offer, (said) => { why = said })) deps.refused?.(offer.name, why ?? NOT_KEPT)
        // Continue is the person's yes: the host starts now, while the page makes its next call, rather than inside that call's deadline.
        else service.startChosen(origin, offer.declarationId)
      }
    }))
  }
}

/** The source over what the running app publishes, read when a sheet is asked. */
export function onTheFlySheetSourceFor (ctx: Pick<SubsystemContext, 'onTheFly' | 'showNotice'>): SheetEntrySource {
  return onTheFlySheetSource({
    onTheFly: () => ctx.onTheFly,
    refused: (name, why) => { ctx.showNotice?.({ title: `${name} was not chosen`, message: `${why} The site's own integration will not run.` }) }
  })
}
