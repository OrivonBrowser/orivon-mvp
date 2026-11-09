// The words the surfaces use for what several Web3 Score providers say of one page (docs/architecture/web3-score-provider.md
// section Several providers): the header of the site info popover, the shield's tooltip. Pure, over the mix
// (`score-mix.ts`); the Web3 Score page draws the providers one by one and needs no words from here.
import { TORN_SPELLING } from '../standards/decoders/hidden-characters.js'
import { providerLine, QUALIFIER, QUALIFIER_SHORT } from './provider-name.js'
import type { Mix } from './score-mix.js'

/** The longest provider name the popover's header spells out: its room is a 380 px popup. */
export const HEADER_NAME_CHARS = 16
/** A tooltip has room, but a provider names itself and may be long. */
const TOOLTIP_NAME_CHARS = 40

/** The room a qualified name keeps for the name before its qualifier, however little `max` is. */
const MIN_QUALIFIED_NAME_CHARS = 8

/**
 * `name` as one line (`providerLine`) cut to `max` characters, the cut mark counted. Counts characters, not code units. A hidden character is
 * spelled before the cut, so padding made of one never reaches it, and a cut never ends inside a spelling (`\u{28`), which would read as another character. A
 * name that carries the qualifier of `providerNameShown` keeps it: only the name before it is cut, and the qualifier is spelled short where `max` is small.
 */
export function shortName (name: string, max = HEADER_NAME_CHARS): string {
  const flat = providerLine(name, Number.POSITIVE_INFINITY)
  const chars = [...flat]
  if (chars.length <= max) return flat
  if (flat.endsWith(QUALIFIER)) {
    const suffix = max >= TOOLTIP_NAME_CHARS ? QUALIFIER : QUALIFIER_SHORT
    return `${shortName(flat.slice(0, -QUALIFIER.length), Math.max(MIN_QUALIFIED_NAME_CHARS, max - [...suffix].length))}${suffix}`
  }
  return `${chars.slice(0, max - 1).join('').replace(TORN_SPELLING, '')}…`
}

/** What the header says beside the level. `differs` is the amber one: some provider judged another level than the one shown. */
export interface MixWords {
  readonly text: string
  readonly differs: boolean
}

const levelWord = (level: number): string => `L${String(level)}`

function orList (words: readonly string[]): string {
  const last = words[words.length - 1] as string
  return words.length === 1 ? last : `${words.slice(0, -1).join(', ')} or ${last}`
}

/**
 * Who agrees with the level shown, or how many providers do not. A provider that judged another level is the news, so it
 * wins over those that agree. Undefined when no provider judged the page, or only one did: the header then says who judged.
 */
export function mixWords (mix: Mix): MixWords | undefined {
  const { shown, agreeing, disagreeing } = mix
  if (shown === null) return undefined
  if (disagreeing.length > 0) {
    const levels = [...new Set(disagreeing.map((other) => other.level))].sort((a, b) => a - b).map(levelWord)
    const total = 1 + agreeing.length + disagreeing.length
    return { differs: true, text: `${String(disagreeing.length)} of ${String(total)} ${disagreeing.length === 1 ? 'says' : 'say'} ${orList(levels)}` }
  }
  if (agreeing.length === 0) return undefined
  return { differs: false, text: `${shortName(shown.by)} (+${String(agreeing.length)} ${agreeing.length === 1 ? 'agrees' : 'agree'})` }
}

/** What the tooltip adds after the provider that judged: each provider that judged another level (`Mix.disagreeing`), with the level. Undefined when none did. */
export function differenceNote (disagreeing: Mix['disagreeing']): string | undefined {
  if (disagreeing.length === 0) return undefined
  return disagreeing.map((other) => `${shortName(other.by, TOOLTIP_NAME_CHARS)} says ${levelWord(other.level)}`).join(', ')
}
