// What several Web3 Score providers say together, given their verdicts on one page in the person's order. Showing a
// level takes one voice, unlocking takes agreement (docs/architecture/web3-score-provider.md section Several providers).
// Pure: asking the providers is ../main/browsing/mixed-score-client.ts's job.
import type { ProviderVerdict } from './score-provider.js'

/** A Web3 Score provider to ask: the row of the registry it is, the name the person sees and the address its results are read from. */
export interface ScoreSource {
  readonly id: string
  readonly name: string
  readonly address: string
}

/** A warning a provider gave about a page, named by the provider that gave it. */
export interface MixWarning {
  readonly by: string
  readonly kind: string
  readonly note?: string
}

/** The Security level a provider gave a page, named by the provider that gave it. */
export interface MixSecurity {
  readonly by: string
  readonly level: number
}

export interface Mix {
  /** The first provider in the order that judged the page: its level, and its name. `null` when none did. */
  readonly shown: { readonly level: number, readonly by: string } | null
  /** The other providers that judged the level shown. */
  readonly agreeing: readonly string[]
  /** The other providers that judged another level. */
  readonly disagreeing: readonly { readonly by: string, readonly level: number }[]
  /** Every provider's warnings, in the order of the providers. */
  readonly warnings: readonly MixWarning[]
  /** The lowest Security level any provider gave, or `null`. */
  readonly security: MixSecurity | null
  /** The first provider in the order judged Level 4 and no provider warns: the one condition on which a mix may loosen anything. */
  readonly unlock: boolean
  /** The first provider in the order is still being asked, so the level shown may change when it answers. */
  readonly pendingFirst: boolean
}

/** What a surface shows: the one verdict, the first provider's beside it, and the mix they come from. */
export interface MixedVerdict {
  /** The verdict of the provider whose level is shown; when none judged, the most telling of the others. */
  readonly verdict: ProviderVerdict
  /** The first provider's own verdict, which decisions that need that provider alone (an update's trust) read. */
  readonly first: ProviderVerdict
  readonly mix: Mix
}

/** What a page has when no provider was asked. */
export const NO_MIX: Mix = { shown: null, agreeing: [], disagreeing: [], warnings: [], security: null, unlock: false, pendingFirst: false }

const OFF: ProviderVerdict = { status: 'off' }

/** Verdicts that say less come later: a lookup under way may still judge, a provider with no score looked, one unreachable did not. */
const TELLING_ORDER: readonly ProviderVerdict['status'][] = ['pending', 'no-score', 'unreachable', 'not-assessable', 'off']

type Judged = Extract<ProviderVerdict, { status: 'judged' }>

const isJudged = (verdict: ProviderVerdict): verdict is Judged => verdict.status === 'judged'

/** The verdicts a mix reads: every one, or only the first when mixing is off. */
const consideredOf = (ordered: readonly ProviderVerdict[], mixOn: boolean): readonly ProviderVerdict[] => mixOn ? ordered : ordered.slice(0, 1)

export function mixVerdicts (ordered: readonly ProviderVerdict[], mixOn: boolean): Mix {
  const judged = consideredOf(ordered, mixOn).filter(isJudged)
  const first = ordered[0]
  const lead = judged[0]
  const level = lead?.evaluation.trustlessity.level
  const others = judged.slice(1)
  const warnings: MixWarning[] = []
  return {
    shown: lead === undefined || level === undefined ? null : { level, by: lead.provider.name },
    agreeing: others.filter((verdict) => verdict.evaluation.trustlessity.level === level).map((verdict) => verdict.provider.name),
    disagreeing: others.filter((verdict) => verdict.evaluation.trustlessity.level !== level).map((verdict) => ({ by: verdict.provider.name, level: verdict.evaluation.trustlessity.level })),
    warnings,
    security: null,
    unlock: warnings.length === 0 && first !== undefined && isJudged(first) && first.evaluation.trustlessity.level === 4,
    pendingFirst: first?.status === 'pending'
  }
}

export function mixedVerdict (ordered: readonly ProviderVerdict[], mixOn: boolean): MixedVerdict {
  const considered = consideredOf(ordered, mixOn)
  const first = ordered[0] ?? OFF
  const shown = considered.find(isJudged)
  const verdict = shown ?? TELLING_ORDER.map((status) => considered.find((candidate) => candidate.status === status)).find((found) => found !== undefined) ?? OFF
  return { verdict, first, mix: mixVerdicts(ordered, mixOn) }
}
