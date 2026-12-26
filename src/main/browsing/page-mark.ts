// What a page's `<orivon-mark of>` element and `orivon.trust.mark` ask the Web3 Score providers: the shape of the answer
// and how an `of` is read. `page-score-lookup.ts` fills it in from the same lookup `orivon.trust.websiteScore` runs.
import type { ProviderLook } from '../../trust/provider-look.js'
import type { MixWarning } from '../../trust/score-mix.js'
import type { AssessableKind, ScoreLevel } from '../../trust/website-level.js'

/**
 * Why a mark is the neutral Web?, or `judged` when it is not. The page never learns which: every neutral mark draws and
 * answers alike, and these words are for the report only.
 */
export type MarkWhy = 'judged' | 'no-provider' | 'names-nothing' | 'not-judged' | 'not-counted'

export interface PageMark {
  readonly why: MarkWhy
  /** The level the lead provider judged and that counts at the address asked about; null for every neutral mark. */
  readonly level: ScoreLevel | null
  /** The lead provider's name as it gives it, which is what a page reads; present with `level`. */
  readonly provider: string | null
  /** What the browser's own card and tooltip call that provider, when the name it gives would pass for another's. */
  readonly shownProvider?: string
  /** How that provider draws its verdict (graded restyle, added mark); undefined when it draws nothing of its own. */
  readonly look: ProviderLook | undefined
  /** Every warning any provider gave the subject, whatever level it counted at, named as the browser names the provider. */
  readonly warnings: readonly MixWarning[]
}

export const neutralMark = (why: Exclude<MarkWhy, 'judged'>, warnings: readonly MixWarning[] = []): PageMark =>
  ({ why, level: null, provider: null, look: undefined, warnings })

const IDENTIFIER = /^(cid|sha256|arw|btmh|btih):(\S+)$/

/**
 * The kind of identifier `of` is, when it is `<type>:<value>` of a type a website can be filed under, or undefined
 * for an address. Whether the value has the type's form is `scoreIdOf`'s to decide.
 */
export function identifierOf (text: string): { readonly kind: AssessableKind, readonly value: string } | undefined {
  const found = IDENTIFIER.exec(text)
  if (found === null) return undefined
  const type = found[1]!
  const value = found[2]!
  return type === 'sha256' ? { kind: 'bundle-hash', value: text } : { kind: type as AssessableKind, value }
}
