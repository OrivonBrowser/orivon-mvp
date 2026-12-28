// What the rest of the browser asks the catalogues: who provides this code, record type, namespace or integration type.
// The answer is matched on this computer against feeds already read (`./catalogue-feeds.ts`); the only thing asked of
// anyone is the Web3 Score of the entries that matched, by the lookup every score is read by, which names the entry and
// never the need. Entries are offered in the order of the person's catalogues and then by score. An entry at a name is
// offered and rated only while a name resolver the person has on serves that name.
import { isNameAddress, matchCatalogues, rankCandidates } from '../../integrations/catalogue-feed.js'
import type { CatalogueCandidate, CatalogueEntry, CatalogueQuery } from '../../integrations/catalogue-feed.js'
import type { DialogCaller } from '../consent/request-grant.js'
import type { CatalogueFeeds } from './catalogue-feeds.js'

/** The most entries a sheet lists. */
export const MAX_OFFERED = 5
/** The most matches whose score is looked up: the rest could not be listed anyway. */
const MAX_SCORED = 12
/** How long the scores of the matches are waited for; an entry whose score is not in by then is listed unrated. */
const SCORE_WAIT_MS = 1_500

export type ScoreLevel = 1 | 2 | 3 | 4

/** An entry offered for a need, with the level its address was rated at: absent when it could not be asked, `null` when the provider rates it nowhere. */
export interface OfferedCandidate extends CatalogueCandidate {
  readonly level?: ScoreLevel | null
}

export interface CatalogueOptions {
  /** At most this many entries; five unless told. */
  readonly limit?: number
  /** Leaves out the entries it refuses, before any score is asked for. */
  readonly only?: (entry: CatalogueEntry) => boolean
}

export interface CatalogueService {
  /** The entries that provide what `query` asks, best first. */
  readonly candidates: (query: CatalogueQuery, options?: CatalogueOptions) => Promise<readonly OfferedCandidate[]>
  /** Reads the feeds that are not held yet; a catalogue row that changed is picked up by calling it again. */
  readonly refresh: () => Promise<void>
  /** Whether an entry at `address` is offered now: an address that is no name always, a name only while a resolver serves it. Asked again where a row is chosen, since the resolver may have been turned off since the sheet was drawn. */
  readonly serves: (address: string) => boolean
  /** Shows the sheet that offers the entries for `code`, as a Health card's 'Find one' does. */
  readonly findOne: (code: string) => Promise<void>
  /** Shows the sheet that offers the sources for `recordType`, in the tab `caller` names, as the 'Find one' of a 'no source yet' row does. */
  readonly findSource: (recordType: string, caller?: DialogCaller) => Promise<void>
}

export interface CatalogueServiceDeps {
  readonly feeds: CatalogueFeeds
  /** Whether a name resolver the person has on serves `name` now: an entry at a name nobody serves is neither rated nor offered. */
  readonly serves: (name: string) => boolean
  /** The Web3 Score level at an entry's address, `null` when the provider rates it nowhere, `undefined` when it cannot say. */
  readonly levelOf: (address: string) => Promise<ScoreLevel | null | undefined>
  readonly findOne: (code: string) => Promise<void>
  readonly findSource: (recordType: string, caller?: DialogCaller) => Promise<void>
  readonly scoreWaitMs?: number
}

export function createCatalogueService (deps: CatalogueServiceDeps): CatalogueService {
  const scoreWaitMs = deps.scoreWaitMs ?? SCORE_WAIT_MS

  /** An entry at a content address stands as it is; one at a name stands only while a resolver serves the name. */
  const servedAt = (address: string): boolean => !isNameAddress(address) || deps.serves(address)
  const servedEntry = (entry: CatalogueEntry): boolean => servedAt(entry.address)

  /** The levels of the matches that came in time; the rest stay unknown. */
  async function levelsOf (matched: readonly CatalogueCandidate[]): Promise<Map<string, ScoreLevel | null>> {
    const levels = new Map<string, ScoreLevel | null>()
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<void>((resolve) => { timer = setTimeout(resolve, scoreWaitMs) })
    const asked = Promise.all(matched.map(async ({ entry }) => {
      const level = await deps.levelOf(entry.address).catch(() => undefined)
      if (level !== undefined) levels.set(entry.address, level)
    }))
    try {
      await Promise.race([asked, late])
    } finally {
      clearTimeout(timer)
    }
    return new Map(levels)
  }

  return {
    async candidates (query, options = {}) {
      const { limit = MAX_OFFERED, only = () => true } = options
      const matched = matchCatalogues(await deps.feeds.catalogues(), query).filter((candidate) => servedEntry(candidate.entry) && only(candidate.entry)).slice(0, MAX_SCORED)
      const levels = await levelsOf(matched)
      return rankCandidates(matched, (address) => levels.get(address) ?? undefined).slice(0, limit).map((candidate): OfferedCandidate => {
        const level = levels.get(candidate.entry.address)
        return level === undefined ? candidate : { ...candidate, level }
      })
    },
    refresh: deps.feeds.refresh,
    serves: servedAt,
    findOne: deps.findOne,
    findSource: deps.findSource
  }
}
