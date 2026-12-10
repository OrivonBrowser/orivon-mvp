// The candidates a sheet lists for a need (`../consent/missing-provider-sheet.ts` for a code, `./find-source-sheet.ts` for a
// record type): entries of the person's catalogues that provide it, as 'Add <name> to the browser' rows. Continue on one
// opens the install question of the site at that name, so the person sees what it would be given before anything is added.
import { addableUrl } from '../../integrations/catalogue-feed.js'
import type { CatalogueQuery } from '../../integrations/catalogue-feed.js'
import type { CodeGrantCaller } from '../../broker/use-contracts.js'
import { drawnLine } from '../../standards/decoders/hidden-characters.js'
import type { SheetEntry, SheetEntrySource } from '../consent/missing-provider-sheet.js'
import type { SubsystemContext } from '../registry.js'
import type { InstallRunResult } from './install-runner.js'
import type { CatalogueService, OfferedCandidate } from './catalogue-service.js'

export interface CatalogueSheetDeps {
  /** Read at each sheet: the service is published after the sheet is built. */
  readonly catalogue: () => Pick<CatalogueService, 'candidates' | 'serves'> | undefined
  /** Adds what a site offers (`ctx.integrationInstall.install`); read when a row is chosen. */
  readonly install: () => ((request: { readonly hintedUrl: string, readonly caller?: CodeGrantCaller | undefined }) => Promise<InstallRunResult>) | undefined
  /** Tells the person why nothing was added; `name` is the entry's name as it is drawn (`shownName`). */
  readonly refused: (name: string, words: readonly string[]) => void
}

/** The most characters of an entry's name drawn in a row or a notice's title: the feed's own cap, so a plain name is whole and a spelled one cannot push the words around it out. */
const MAX_SHOWN_NAME = 80

/** An entry's name as the person reads it: a feed keeps it as written, so each hidden character is spelled here, and a name past the cap ends in a cut mark that never falls inside a spelling. */
const shownName = (name: string): string => drawnLine(name, MAX_SHOWN_NAME)

const levelWords = (level: OfferedCandidate['level']): string => level === undefined ? '' : level === null ? ' · Not rated' : ` · Score L${String(level)}`

/** The row of one candidate, dim line included: the catalogue is the row's name, which the person saw when it was added. */
function entryOf (candidate: OfferedCandidate, index: number, deps: CatalogueSheetDeps): SheetEntry | undefined {
  const url = addableUrl(candidate.entry.address)
  if (url === undefined) return undefined
  const name = shownName(candidate.entry.name)
  return {
    option: {
      id: `catalogue-${String(index)}`,
      message: `Add ${name} to the browser`,
      detail: `from ${candidate.catalogue.name}${levelWords(candidate.level)}`,
      ...(candidate.level === undefined ? {} : { score: candidate.level })
    },
    choose: async ({ caller }) => {
      const install = deps.install()
      if (install === undefined) return
      // The resolver that served the name when the sheet was drawn may have been turned off since: the install would read the name's site from the engine, which is DNS.
      if (deps.catalogue()?.serves(candidate.entry.address) !== true) {
        deps.refused(name, ['No name resolver you have on serves its address now.'])
        return
      }
      const result = await install({ hintedUrl: url, caller })
      if (result.outcome === 'refused') deps.refused(name, result.refusals.map((refusal) => refusal.words))
    }
  }
}

/** The rows the catalogues offer for `query`. A private window is offered none and no catalogue is read for it, since nothing found there could be added. */
export async function catalogueEntries (deps: CatalogueSheetDeps, query: CatalogueQuery, isPrivate: boolean): Promise<readonly SheetEntry[]> {
  if (isPrivate) return []
  const offered = await deps.catalogue()?.candidates(query, { only: (entry) => addableUrl(entry.address) !== undefined })
  return (offered ?? []).flatMap((candidate, index) => entryOf(candidate, index, deps) ?? [])
}

export function catalogueSheetSource (deps: CatalogueSheetDeps): SheetEntrySource {
  return async (request) => await catalogueEntries(deps, { code: request.code }, request.isPrivate)
}

/** The deps over what the running app publishes, every part read when it is needed: the sheets exist before the catalogues do. */
export function catalogueSheetDepsFor (ctx: Pick<SubsystemContext, 'catalogue' | 'integrationInstall' | 'showNotice'>): CatalogueSheetDeps {
  return {
    catalogue: () => ctx.catalogue,
    install: () => ctx.integrationInstall?.install,
    refused: (name, words) => { ctx.showNotice?.({ title: `${name} was not added`, message: words.join(' ') }) }
  }
}

export const catalogueSheetSourceFor = (ctx: Pick<SubsystemContext, 'catalogue' | 'integrationInstall' | 'showNotice'>): SheetEntrySource => catalogueSheetSource(catalogueSheetDepsFor(ctx))
