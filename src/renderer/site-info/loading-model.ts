import { CHECK_WORDS, LOAD_ORDER_PLACE, badgeOfType, rowNameOf, rowWordsOf } from '../../protocols/resolution/load-order.js'
import type { InstalledRows } from '../../protocols/resolution/load-order.js'
import { RECORD_KEYS } from '../../protocols/resolution/record-keys.js'
import type { LoadedFrom } from '../../main/verifier/name-evidence.js'
import type { LoadingCandidate, SiteLoading } from '../../main/browsing/site-loading.js'

// The words of the Loaded from block and the Load from page, and which radio is lit. Every pointer to the load order table comes from
// `LOAD_ORDER_PLACE`, so moving the table changes no word here. The drawing is `loaded-from.ts` and `loading-view.ts`.

export const LOAD_FROM_TITLE = 'Load from'
export const ORDER_RADIO = `Your order in ${LOAD_ORDER_PLACE.short}`
export const CROSS_CHECK_LABEL = 'Check with a second source'
export const CROSS_CHECK_HELP = 'Orivon also loads each file from the next source in your order and compares them. A difference is shown here. It costs a second download.'
export const NO_SECOND_SOURCE = 'This site has no second source to compare with'
export const ORDER_LINK = 'Change the order for every site'
export const USE_MY_ORDER = 'Use my order'
export const OFF_SUFFIX = '(off in your order)'

/** Failed sources the Loaded from block names before it counts the rest. */
export const FAILED_SHOWN = 3

/** The name a site's heading writes, without its scheme: the page asks where the name loads from, and the scheme is one answer to that. */
export const nameWithoutScheme = (heading: string): string => heading.replace(/^[a-z]+:\/\//, '')

export const introText = (name: string): string => `Where Orivon loads ${name} from. Only this site changes; the order for every site is in ${LOAD_ORDER_PLACE.short}.`

export interface FailedLine {
  readonly text: string
  /** The source sent data that failed its check: a fault of the source, not an outage. */
  readonly fault: boolean
}

export interface FailedLines {
  readonly lines: readonly FailedLine[]
  /** Failed sources beyond the lines shown. */
  readonly more: number
}

export function failedLines (loaded: LoadedFrom): FailedLines {
  const lines = loaded.failed.slice(0, FAILED_SHOWN).map((text) => ({ text, fault: loaded.faulty.includes(text) }))
  return { lines, more: loaded.failed.length - lines.length }
}

/** What the block says of the person's own choice for the site, or undefined when the site follows their order. */
export function choiceNote (loaded: LoadedFrom, choice: string | null, installed?: InstalledRows): string | undefined {
  if (choice === null) return undefined
  return choice === loaded.row ? 'You chose this source for this site' : `You chose ${rowNameOf(choice, installed)} for this site`
}

export interface RadioModel {
  /** The row a choice of this radio loads the site from, or null for the person's order. */
  readonly row: string | null
  readonly label: string
  /** The record words and the check, under the label. */
  readonly detail: { readonly record: string, readonly checks: string, readonly tone: 'ok' | 'warn' | 'danger' } | undefined
  readonly checked: boolean
}

/** The record in the words the Loaded from block uses: the owner's own, or a text record by its key. */
function recordWordsOf (record: LoadingCandidate['record']): string {
  const key = (RECORD_KEYS as Readonly<Partial<Record<string, string>>>)[record]
  return key === undefined ? 'Site Owner Default record' : `its ${key} record`
}

function candidateRadio (candidate: LoadingCandidate, choice: string | null, installed: InstalledRows | undefined): RadioModel {
  const words = rowWordsOf(candidate.row)
  const brought = installed !== undefined && Object.hasOwn(installed, candidate.row) ? installed[candidate.row] : undefined
  const label = words !== undefined ? `${words.badge} · ${words.source}` : brought !== undefined ? `${badgeOfType(brought.type)} · ${brought.source ?? brought.name}` : candidate.row
  const checks = CHECK_WORDS[candidate.checks]
  return {
    row: candidate.row,
    label: candidate.off ? `${label} ${OFF_SUFFIX}` : label,
    detail: { record: recordWordsOf(candidate.record), checks: checks.words, tone: checks.tone },
    checked: choice === candidate.row
  }
}

/** The person's order first, then one radio for each row that could load the site. */
export function loadFromRadios (loading: SiteLoading): RadioModel[] {
  return [
    { row: null, label: ORDER_RADIO, detail: undefined, checked: loading.choice === null },
    ...loading.candidates.map((candidate) => candidateRadio(candidate, loading.choice, loading.installed))
  ]
}

/** The comparison needs another source than the one that loads the page: a row that is Off in the order is no second source, unless the person chose it. */
export function hasSecondSource (loading: SiteLoading): boolean {
  return loading.candidates.filter((candidate) => !candidate.off || candidate.row === loading.choice).length >= 2
}
