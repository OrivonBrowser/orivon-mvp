// What the card of a pressed `<orivon-mark>` shows, as main writes it and the card's page reads it again. The card is the
// browser's own: it names the subject the page chose, who judged it, and the origin that placed the mark, so the person can
// tell a real mark from a drawing and a true subject from a misleading neighbour. Pure; the renderer imports this file.
import type { MarkGrade } from '../contracts/index.js'
import { plainText } from './mark-values.js'
import { readLook } from './provider-look.js'
import type { ProviderLook } from './provider-look.js'

/** The longest subject the card shows; a subject longer than this is cut with an ellipsis, and the full text is the page's. */
export const CARD_SUBJECT_CHARS = 240
/** The warnings the card lists. */
export const CARD_WARNINGS = 6
const MAX_LINE = 160

/** Why a mark is neutral, in the words the card uses; `judged` is not neutral. */
export type CardWhy = 'judged' | 'no-provider' | 'names-nothing' | 'not-judged' | 'not-counted' | 'no-grant' | 'standard-off' | 'over-cap' | 'over-allowance'

const WHYS: readonly unknown[] = ['judged', 'no-provider', 'names-nothing', 'not-judged', 'not-counted', 'no-grant', 'standard-off', 'over-cap', 'over-allowance']
const GRADES: readonly unknown[] = ['web3', 'web25', 'web2', 'unscored']

export interface MarkCard {
  readonly subject: string
  /** The origin of the page that placed the mark. */
  readonly origin: string
  readonly graded: MarkGrade
  readonly level: 1 | 2 | 3 | 4 | null
  /** The lead provider's name; null for a neutral mark. */
  readonly provider: string | null
  readonly look: ProviderLook | undefined
  readonly why: CardWhy
  /** One line for each warning a provider gave, naming the provider; the red "!" stands for these. */
  readonly warnings: readonly string[]
  /** The placing page itself was delivered unprotected: nothing checked its files. */
  readonly placedUnprotected: boolean
}

const isFields = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The characters `mark-values.ts` refuses in text: shown as a replacement mark, not dropped, so a hidden character is visible. */
const UNSAFE = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}\u034f\u115f\u1160\u17b4\u17b5\u3164\uffa0]|(?! )\p{Z}/gu

/**
 * The host a web address or a bare name is rated by, when its text does not begin with that host (a user name before it, say): the card then
 * names what was rated, never text that reads as another. Undefined for every other subject.
 */
function ratedHost (subject: string): string | undefined {
  const text = subject.trim()
  const web = /^https:\/\//i.test(text)
  // A bare name has no colon before its first slash, so an identifier and another scheme's address are neither.
  if (!web && !/^[^:/?#\s]+(?:[/?#]|$)/.test(text)) return undefined
  let host: string
  try {
    host = new URL(web ? text : `https://${text}`).hostname
  } catch {
    return undefined
  }
  const rest = text.slice(web ? 'https://'.length : 0).toLowerCase()
  return rest.startsWith(host) && /^(?:$|[/?#]|:\d*(?:[/?#]|$))/.test(rest.slice(host.length)) ? undefined : host
}

/**
 * A subject as the card shows it. The page chose it, so every character a person could not see or that reorders text is
 * replaced, and a long one is cut at a whole character with an ellipsis.
 */
export function subjectForCard (subject: string): string {
  const letters = Array.from((ratedHost(subject) ?? subject).normalize('NFC').replace(UNSAFE, '\ufffd'))
  return letters.length <= CARD_SUBJECT_CHARS ? letters.join('') : `${letters.slice(0, CARD_SUBJECT_CHARS - 1).join('')}\u2026`
}

/** A card read again as the value main writes; undefined for anything else, which opens no card. */
export function readMarkCard (value: unknown): MarkCard | undefined {
  if (!isFields(value) || !GRADES.includes(value['graded']) || !WHYS.includes(value['why']) || typeof value['placedUnprotected'] !== 'boolean') return undefined
  const subject = plainText(value['subject'], 0, CARD_SUBJECT_CHARS)
  const origin = plainText(value['origin'], 1, 300)
  if (subject === undefined || origin === undefined) return undefined
  const { level, provider, warnings } = value
  if (level !== null && level !== 1 && level !== 2 && level !== 3 && level !== 4) return undefined
  const name = provider === null ? null : plainText(provider, 1, 80)
  if (name === undefined) return undefined
  if (!Array.isArray(warnings) || warnings.length > CARD_WARNINGS) return undefined
  const lines = warnings.map((line) => plainText(line, 1, MAX_LINE))
  if (lines.some((line) => line === undefined)) return undefined
  return {
    subject, origin, graded: value['graded'] as MarkGrade, level, provider: name, look: value['look'] === undefined ? undefined : readLook(value['look']),
    why: value['why'] as CardWhy, warnings: lines as string[], placedUnprotected: value['placedUnprotected']
  }
}
