// What the Integrations page reads and asks of the records of grants.json and the rows of installed.json this build cannot read: the fields its snapshot carries about the
// sites they are kept for and the copies a set-aside made, and the reply to a set-aside. See README.md.
import { BoundedNotes, noteProblem } from '../diagnostics/problem-hook.js'
import type { DomainReply } from './integrations-domain.js'
import type { IntegrationsService } from './integrations-service.js'
import type { SetAsideCopy } from './kept-grants.js'
import type { SetAsideOutcome } from './kept-set-aside.js'
import { KEPT_NO_SITE_NOTE, KEPT_RECORDS_NOTE, Ordinals, keptNoSiteConfirm, keptNoSiteWords, keptSiteConfirm, keptSiteWords, numbered } from './kept-words.js'

/** How many copies of grants.json that set-asides kept the Health view lists. */
const MAX_COPIES_SHOWN = 10
/** The longest site address a request may name. */
const MAX_ORIGIN_LENGTH = 2048

export interface KeptCommandDeps {
  /** Sets aside the records of grants.json and the rows of installed.json kept for a site (`null`: those that name no site) and takes back what they held (`kept-set-aside.ts`). Without it the file is written without them and nothing else is forgotten. */
  readonly setAside?: (origin: string | null) => Promise<SetAsideOutcome>
}

/** The fields of the page's snapshot about kept records. */
export interface KeptFields {
  readonly kept?: ReadonlyArray<{ readonly origin: string, readonly records: number, readonly words: string, readonly confirm: string }>
  /** The card of the records and rows that name no site, which no site's card counts. */
  readonly keptNoSite?: { readonly records: number, readonly words: string, readonly confirm: string }
  readonly copies?: readonly SetAsideCopy[]
  readonly copiesMore?: number
}

export interface KeptCommands {
  /** The fields of the snapshot, read each time the page asks; the report hears of each kept site once, however often that is. */
  readonly fields: () => KeptFields
  /**
   * Answers `setAsideKept`, which sets aside the records kept for the site the request names (the person chose it on the page, so it names nothing else), and `setAsideNoSite`, which
   * sets aside those that name no site, and answers with the copy kept, how many records went, what the release found of the site and what a disk that refused left; a refusal
   * answers with its reason. Any other request: undefined.
   */
  readonly handle: (request: { readonly type?: unknown, readonly origin?: unknown }) => Promise<DomainReply | undefined>
}

/** The key the card of what names no site is noted under, which no origin can be. */
const NO_SITE_KEY = 'no site'

export function keptCommands (service: Pick<IntegrationsService, 'keptSites' | 'keptHoldOf' | 'setAsideCopies' | 'setAsideKept'>, deps: KeptCommandDeps): KeptCommands {
  const reported = new BoundedNotes()
  const numbers = new Ordinals()
  return {
    fields: () => {
      const kept = service.keptSites().map((site) => ({ origin: site.origin, records: site.records, words: keptSiteWords(site, service.keptHoldOf(site.origin).stays), confirm: keptSiteConfirm(site) }))
      for (const site of kept) reported.once(site.origin, () => noteProblem({ area: 'integration', summary: numbered(KEPT_RECORDS_NOTE, numbers.of(site.origin)), code: 'grants-kept', detail: `${String(site.records)} record(s) of grants.json or installed.json that this version cannot read are kept for ${site.origin}` }))
      const none = service.keptHoldOf(null)
      reported.once(NO_SITE_KEY, () => none.records === 0 ? undefined : noteProblem({ area: 'integration', summary: KEPT_NO_SITE_NOTE, code: 'grants-kept-no-site', detail: `${String(none.records)} record(s) of grants.json or installed.json that this version cannot read name no site` }))
      const copies = service.setAsideCopies()
      return {
        ...(kept.length === 0 ? {} : { kept }),
        ...(none.records === 0 ? {} : { keptNoSite: { records: none.records, words: keptNoSiteWords(none, none.stays), confirm: keptNoSiteConfirm(none) } }),
        ...(copies.length === 0 ? {} : { copies: copies.slice(0, MAX_COPIES_SHOWN), ...(copies.length > MAX_COPIES_SHOWN ? { copiesMore: copies.length - MAX_COPIES_SHOWN } : {}) })
      }
    },
    handle: async (request) => {
      if (request.type !== 'setAsideKept' && request.type !== 'setAsideNoSite') return undefined
      const { origin } = request
      // The records that name no site are asked for by their own request, never by an origin: a page cannot name them as a site.
      const site = request.type === 'setAsideNoSite' ? null : origin
      if (site !== null && (typeof site !== 'string' || site.length === 0 || site.length > MAX_ORIGIN_LENGTH)) return { ok: false, reason: 'invalid-request' }
      const done = deps.setAside === undefined ? service.setAsideKept(site) : await deps.setAside(site)
      if (!done.ok) return { ok: false, reason: done.reason, ...(done.reason === 'half-set-aside' ? { detail: done.copy } : {}) }
      return { ok: true, copy: done.copy, copies: done.copies, records: done.records, ...('release' in done && done.release !== undefined ? { release: done.release } : {}), ...(done.leftover === undefined ? {} : { leftover: done.leftover }) }
    }
  }
}
