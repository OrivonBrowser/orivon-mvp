// The candidates the missing-provider sheet lists for a code (`../consent/missing-provider-sheet.ts`): entries of the
// person's catalogues that provide it, as 'Add <name> to the browser' rows. Continue on one opens the install question
// of the site at that name, so the person sees what it would be given before anything is added.
import { addableUrl } from '../../integrations/catalogue-feed.js'
import type { CodeGrantCaller } from '../../broker/use-contracts.js'
import type { SheetEntry, SheetEntrySource } from '../consent/missing-provider-sheet.js'
import type { SubsystemContext } from '../registry.js'
import type { InstallRunResult } from './install-runner.js'
import type { CatalogueService, OfferedCandidate } from './catalogue-service.js'

export interface CatalogueSheetDeps {
  /** Read at each sheet: the service is published after the sheet is built. */
  readonly catalogue: () => Pick<CatalogueService, 'candidates'> | undefined
  /** Adds what a site offers (`ctx.integrationInstall.install`); read when a row is chosen. */
  readonly install: () => ((request: { readonly hintedUrl: string, readonly caller?: CodeGrantCaller | undefined }) => Promise<InstallRunResult>) | undefined
  /** Tells the person why nothing was added. */
  readonly refused: (name: string, words: readonly string[]) => void
}

const levelWords = (level: OfferedCandidate['level']): string => level === undefined ? '' : level === null ? ' · Not rated' : ` · Score L${String(level)}`

/** The row of one candidate, dim line included: the catalogue is the row's name, which the person saw when it was added. */
function entryOf (candidate: OfferedCandidate, index: number, deps: CatalogueSheetDeps): SheetEntry | undefined {
  const url = addableUrl(candidate.entry.address)
  if (url === undefined) return undefined
  return {
    option: {
      id: `catalogue-${String(index)}`,
      message: `Add ${candidate.entry.name} to the browser`,
      detail: `from ${candidate.catalogue.name}${levelWords(candidate.level)}`,
      ...(candidate.level === undefined ? {} : { score: candidate.level })
    },
    choose: async ({ caller }) => {
      const install = deps.install()
      if (install === undefined) return
      const result = await install({ hintedUrl: url, caller })
      if (result.outcome === 'refused') deps.refused(candidate.entry.name, result.refusals.map((refusal) => refusal.words))
    }
  }
}

export function catalogueSheetSource (deps: CatalogueSheetDeps): SheetEntrySource {
  return async (request) => {
    // Nothing can be added from a private window, so no catalogue is read for one.
    if (request.isPrivate) return []
    const offered = await deps.catalogue()?.candidates({ code: request.code }, { only: (entry) => addableUrl(entry.address) !== undefined })
    return (offered ?? []).flatMap((candidate, index) => entryOf(candidate, index, deps) ?? [])
  }
}

/** The source over what the running app publishes, every part read when it is needed: the sheet exists before the catalogues do. */
export function catalogueSheetSourceFor (ctx: Pick<SubsystemContext, 'catalogue' | 'integrationInstall' | 'showNotice'>): SheetEntrySource {
  return catalogueSheetSource({
    catalogue: () => ctx.catalogue,
    install: () => ctx.integrationInstall?.install,
    refused: (name, words) => { ctx.showNotice?.({ title: `${name} was not added`, message: words.join(' ') }) }
  })
}
