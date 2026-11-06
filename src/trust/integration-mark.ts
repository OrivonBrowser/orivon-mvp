// What a row, a page and a question show of the Web3 Score providers' verdict on one integration: the level the provider
// gave, drawn as the mark that level earns (Web3, Web2.5, Web2) in the provider's own look when it has one, or Web? when no
// provider has judged it; and the words that name the provider. Built-in or installed, the rule is the same. The value is
// typed and read again by each process that draws it (`readIntegrationMark`). Pure.
import { MAX_NOTE, plainText } from './mark-values.js'
import { readLook } from './provider-look.js'
import type { ProviderLook } from './provider-look.js'
import { web3Mark } from './web3-mark.js'
import { isScoreLevel } from './website-level.js'
import type { ScoreLevel } from './website-level.js'

/** Why no provider has judged an integration: not answered yet, the providers asked have no score for it, none could be reached, none is on, or nothing names it to a provider. */
export type UnjudgedWhy = 'asking' | 'no-score' | 'no-answer' | 'no-provider' | 'no-identity'

const UNJUDGED_WHY: readonly UnjudgedWhy[] = ['asking', 'no-score', 'no-answer', 'no-provider', 'no-identity']

export interface IntegrationMark {
  /** The level the provider gave, from 1 to 4; null when none has judged the integration, which reads as Web?. */
  readonly level: ScoreLevel | null
  /** With a level: the provider whose verdict it is. */
  readonly by?: string
  /** With no level: why there is none. */
  readonly why?: UnjudgedWhy
  /** How the provider draws its verdict, when it draws anything of its own. */
  readonly look?: ProviderLook
  /** What the providers warn of it, in a line (`warningNote`): the mark carries the red "!". */
  readonly warning?: string
}

/** The longest provider name a mark holds. */
const MAX_BY = 80

const NO_PROVIDER_JUDGED = 'No Web3 Score provider has judged this integration'

const UNJUDGED_NOTE: Readonly<Record<UnjudgedWhy, string>> = {
  asking: ' yet: the providers are still being asked',
  'no-score': '',
  'no-answer': ': none could be reached',
  'no-provider': ': no Web3 Score provider is chosen',
  'no-identity': ''
}

type Fields = Readonly<Record<string, unknown>>

const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * A mark from a value that crossed a boundary, every field read into its type again. Undefined for anything that is not a
 * mark, so nothing is drawn for it; a look that is not exactly a look is dropped, and the mark is drawn in Orivon's own.
 */
export function readIntegrationMark (value: unknown): IntegrationMark | undefined {
  if (!isFields(value)) return undefined
  const warning = value['warning'] === undefined ? undefined : plainText(value['warning'], 1, MAX_NOTE)
  if (value['warning'] !== undefined && warning === undefined) return undefined
  const extra = warning === undefined ? {} : { warning }
  const level = value['level']
  if (level === null) {
    const why = UNJUDGED_WHY.find((each) => each === value['why'])
    return why === undefined ? undefined : { level: null, why, ...extra }
  }
  if (typeof level !== 'number' || !isScoreLevel(level)) return undefined
  const by = plainText(value['by'], 1, MAX_BY)
  if (by === undefined) return undefined
  // A look speaks for the level its provider gave, which for an integration is the level shown.
  const read = value['look'] === undefined ? undefined : readLook(value['look'])
  const look = read?.level === level && read.by === by ? read : undefined
  return { level, by, ...(look === undefined ? {} : { look }), ...extra }
}

/** The tooltip and accessible name of the mark: the level, the provider that gave it and the marks it added, or that no provider has judged it. */
export function integrationMarkWords (mark: IntegrationMark): string {
  const warning = mark.warning === undefined ? '' : ` · ${mark.warning}`
  if (mark.level === null) return `${NO_PROVIDER_JUDGED}${UNJUDGED_NOTE[mark.why ?? 'no-score']}${warning}`
  const label = web3Mark(mark.level)
  const graded = mark.look?.graded
  const itsMark = graded !== undefined && graded.label !== label ? ` (its mark: ${graded.label})` : ''
  const added = mark.look?.added === undefined ? '' : `, marked ${mark.look.added.label}`
  return `Integration level ${String(mark.level)} (${label}), judged by ${mark.by ?? 'a Web3 Score provider'}${itsMark}${added}${warning}`
}
