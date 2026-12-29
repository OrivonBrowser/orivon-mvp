// The words for what Web3 Score providers warn a page of, and the Security level they give it (docs/architecture/web3-score-provider.md
// section Warnings and Security): the site info header, the Web3 Score page, the shield's tooltip and the red fact line of a prompt.
// Pure, over the mix (`score-mix.ts`); a warning is always worded as the provider's, never as Orivon's own finding.
import { shortName } from './mix-words.js'
import type { MixSecurity, MixWarning } from './score-mix.js'
import type { WarningKind } from './score-provider.js'

/** What a person reads for each kind. */
const KIND_WORDS: Readonly<Record<WarningKind, string>> = {
  phishing: 'phishing',
  drainer: 'wallet drainer',
  malware: 'malware',
  web2: 'Web2 site',
  other: 'other'
}

/** How a warning line begins, and how a surface that draws it in red tells it from any other fact. */
export const WARNING_LINE_START = 'Warning from '

/** A tooltip has room, but a provider names itself and may be long. */
const TOOLTIP_NAME_CHARS = 40
const TOOLTIP_WARNINGS = 3

export const warningWord = (kind: WarningKind): string => KIND_WORDS[kind]

/**
 * The one line that tells a page is warned about: the first provider's warning, and how many more follow it. A provider
 * that warns twice, and two that warn once, read the same. Undefined when no provider warns.
 */
export function warningLine (warnings: readonly MixWarning[], nameChars?: number): string | undefined {
  const [first, ...others] = warnings
  if (first === undefined) return undefined
  return `${WARNING_LINE_START}${shortName(first.by, nameChars)}: ${warningWord(first.kind)}${others.length === 0 ? '' : ` (+${String(others.length)} more)`}`
}

/** A fact line has room, but a provider names itself and may be long. */
const FACT_NAME_CHARS = 40

/** The warning line of a prompt's facts, red where the panel draws it: one line, or none when no provider warns. */
export function warningFacts (warnings: readonly MixWarning[]): readonly string[] {
  const line = warningLine(warnings, FACT_NAME_CHARS)
  return line === undefined ? [] : [line]
}

/** Whether a line of a question's facts is a warning line, which is drawn in red. */
export const isWarningLine = (line: string): boolean => line.startsWith(WARNING_LINE_START)

/** What the shield's tooltip adds: each warning with the provider that gave it, the first few. Undefined when no provider warns. */
export function warningNote (warnings: readonly MixWarning[]): string | undefined {
  if (warnings.length === 0) return undefined
  const named = warnings.slice(0, TOOLTIP_WARNINGS).map((warning) => `${warningWord(warning.kind)} (${shortName(warning.by, TOOLTIP_NAME_CHARS)})`)
  const rest = warnings.length - named.length
  return `Warning: ${named.join(', ')}${rest > 0 ? `, +${String(rest)} more` : ''}`
}

/** The Web3 Score page's Security line: the level, and whose it is; "lowest" when several providers gave one and this is the least of them. */
export function securityLine (security: MixSecurity): string {
  return `Security: Level ${String(security.level)} (${security.answered > 1 ? 'lowest, ' : ''}from ${security.by})`
}
