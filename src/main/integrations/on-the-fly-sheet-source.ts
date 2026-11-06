// The way out of the missing-provider sheet for a site that carries an integration of its own for the code: "Use the site's own
// <name>", first and selected, which runs it for that site alone, only while one of its pages is open. Offered in a private window
// too, where nothing is kept after the window closes. The catalogue's candidates follow it (`./catalogue-sheet-source.ts`).
import { formatOriginForDisplay } from '../consent/grant-prompt-origin.js'
import type { SheetEntry, SheetEntrySource } from '../consent/missing-provider-sheet.js'
import type { SubsystemContext } from '../registry.js'
import type { OnTheFly, OnTheFlyOffer } from './on-the-fly.js'

export interface OnTheFlySheetDeps {
  /** Read at each sheet: the service is published after the sheet is built. */
  readonly onTheFly: () => Pick<OnTheFly, 'offersFor' | 'choose'> | undefined
  /** Tells the person the choice was not kept, so that they know the site's integration will not run. */
  readonly refused?: (name: string) => void
}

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
      choose: () => { if (!service.choose(origin, offer)) deps.refused?.(offer.name) }
    }))
  }
}

/** The source over what the running app publishes, read when a sheet is asked. */
export function onTheFlySheetSourceFor (ctx: Pick<SubsystemContext, 'onTheFly' | 'showNotice'>): SheetEntrySource {
  return onTheFlySheetSource({
    onTheFly: () => ctx.onTheFly,
    refused: (name) => { ctx.showNotice?.({ title: `${name} was not chosen`, message: 'Orivon could not save this choice, because the file that keeps these choices cannot be changed safely, or holds an entry for this site that this version of Orivon cannot read. The site\'s own integration will not run.' }) }
  })
}
