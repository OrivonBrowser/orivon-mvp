// What several Web3 Score providers say together, given their verdicts on one page in the person's order. Showing a
// level takes one voice, unlocking takes agreement (docs/architecture/web3-score-provider.md section Several providers).
// Pure: asking the providers is ../main/browsing/mixed-score-client.ts's job.
import type { ProviderVerdict, WarningKind } from './score-provider.js'

/** A Web3 Score provider to ask: the row of the registry it is, the name the person sees and the address its results are read from. */
export interface ScoreSource {
  readonly id: string
  readonly name: string
  readonly address: string
  /** A provider of a package the build lists (the row's origin is the one the list pairs with the package's name): it was added from the build's own files, so no site chose its name. */
  readonly listed?: true
}

/** A warning a provider gave about a page, named by the provider that gave it. */
export interface MixWarning {
  readonly by: string
  readonly kind: WarningKind
  readonly note?: string
}

/** The Security level a provider gave a page, named by the provider that gave it. */
export interface MixSecurity {
  readonly by: string
  readonly level: number
  readonly note?: string
  /** How many providers gave a level: the one here is the lowest of them when more than one did. */
  readonly answered: number
}

/** What one provider said of the page, for the page that lists every provider. */
export interface MixProvider {
  readonly name: string
  /** The first in the person's order, the one whose word counts when it judged. */
  readonly first: boolean
  /** A level it judged; or why there is none: it has no score for the page, it did not answer, or it is still being asked. */
  readonly says: { readonly level: number } | 'not-judged' | 'no-answer' | 'asking'
  /** The name-call declarations this provider confirms by their hashes (`confirmedBy`); set only for an operation evaluation that lists any, and read by nothing that sets a level or a risk. */
  readonly nameCalls?: readonly string[]
}

export interface Mix {
  /** The first provider in the order that judged the page: its level, and its name. `null` when none did. */
  readonly shown: { readonly level: number, readonly by: string } | null
  /** The other providers that judged the level shown. */
  readonly agreeing: readonly string[]
  /** The other providers that judged another level. */
  readonly disagreeing: readonly { readonly by: string, readonly level: number }[]
  /** Every provider's warnings, in the order of the providers, whichever level it judged; a warning is never hidden by where the page is shown. */
  readonly warnings: readonly MixWarning[]
  /** The lowest Security level any provider gave, the first in the order when two tie, or `null`. */
  readonly security: MixSecurity | null
  /** The first provider in the order judged Level 4, no provider warns and none is still being asked, since it may yet warn: the one condition on which a mix may loosen anything. */
  readonly unlock: boolean
  /** The first provider in the order is still being asked, so the level shown may change when it answers. */
  readonly pendingFirst: boolean
  /** Every provider that was asked, in the person's order, whatever it said. */
  readonly providers: readonly MixProvider[]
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
export const NO_MIX: Mix = { shown: null, agreeing: [], disagreeing: [], warnings: [], security: null, unlock: false, pendingFirst: false, providers: [] }

const OFF: ProviderVerdict = { status: 'off' }

/** Verdicts that say less come later: a lookup under way may still judge, a provider with no score looked, one unreachable did not. */
const TELLING_ORDER: readonly ProviderVerdict['status'][] = ['pending', 'no-score', 'unreachable', 'not-assessable', 'off']

type Judged = Extract<ProviderVerdict, { status: 'judged' }>

const isJudged = (verdict: ProviderVerdict): verdict is Judged => verdict.status === 'judged'

/** The verdicts a mix reads: every one, or only the first when mixing is off. */
const consideredOf = (ordered: readonly ProviderVerdict[], mixOn: boolean): readonly ProviderVerdict[] => mixOn ? ordered : ordered.slice(0, 1)

/** The provider's row for the page that lists them all. A provider that has told its name is called by it, the others by the name the registry gives them, and by their address when that is not given. */
export function providerRow (verdict: ProviderVerdict, index: number, names: readonly string[]): MixProvider | undefined {
  if (verdict.status === 'off') return undefined
  const name = 'provider' in verdict ? verdict.provider.name : names[index] ?? verdict.address
  const first = index === 0
  switch (verdict.status) {
    case 'judged': return { name, first, says: { level: verdict.evaluation.trustlessity.level }, ...(verdict.evaluation.nameCalls !== undefined && { nameCalls: verdict.evaluation.nameCalls }) }
    case 'no-score':
    case 'not-assessable': return { name, first, says: 'not-judged' }
    case 'unreachable': return { name, first, says: 'no-answer' }
    case 'pending': return { name, first, says: 'asking' }
  }
}

/** The lowest Security level among `judged`, the first of them when two tie. */
function lowestSecurity (judged: readonly Judged[]): MixSecurity | null {
  const given = judged.flatMap((verdict) => verdict.evaluation.security === undefined ? [] : [{ by: verdict.provider.name, security: verdict.evaluation.security }])
  const lowest = given.reduce<(typeof given)[number] | undefined>((low, next) => low === undefined || next.security.level < low.security.level ? next : low, undefined)
  if (lowest === undefined) return null
  const { by, security } = lowest
  return { by, level: security.level, ...(security.note === undefined ? {} : { note: security.note }), answered: given.length }
}

/** Every warning the `judged` providers gave, each named after the provider that gave it. */
function warningsOf (judged: readonly Judged[]): MixWarning[] {
  return judged.flatMap((verdict) => (verdict.evaluation.warnings ?? []).map((warning): MixWarning => ({ by: verdict.provider.name, kind: warning.kind, ...(warning.note === undefined ? {} : { note: warning.note }) })))
}

/** `names` are the registry's names of the providers, in the order of `ordered`; a provider that did not answer has no name of its own. */
export function mixVerdicts (ordered: readonly ProviderVerdict[], mixOn: boolean, names: readonly string[] = []): Mix {
  const considered = consideredOf(ordered, mixOn)
  const judged = considered.filter(isJudged)
  const first = ordered[0]
  const lead = judged[0]
  const level = lead?.evaluation.trustlessity.level
  const others = judged.slice(1)
  const warnings = warningsOf(judged)
  return {
    shown: lead === undefined || level === undefined ? null : { level, by: lead.provider.name },
    agreeing: others.filter((verdict) => verdict.evaluation.trustlessity.level === level).map((verdict) => verdict.provider.name),
    disagreeing: others.filter((verdict) => verdict.evaluation.trustlessity.level !== level).map((verdict) => ({ by: verdict.provider.name, level: verdict.evaluation.trustlessity.level })),
    warnings,
    security: lowestSecurity(judged),
    unlock: warnings.length === 0 && !considered.some((verdict) => verdict.status === 'pending') && first !== undefined && isJudged(first) && first.evaluation.trustlessity.level === 4,
    pendingFirst: first?.status === 'pending',
    providers: considered.flatMap((verdict, index) => providerRow(verdict, index, names) ?? [])
  }
}

export function mixedVerdict (ordered: readonly ProviderVerdict[], mixOn: boolean, names: readonly string[] = []): MixedVerdict {
  const considered = consideredOf(ordered, mixOn)
  const first = ordered[0] ?? OFF
  const shown = considered.find(isJudged)
  const verdict = shown ?? TELLING_ORDER.map((status) => considered.find((candidate) => candidate.status === status)).find((found) => found !== undefined) ?? OFF
  return { verdict, first, mix: mixVerdicts(ordered, mixOn, names) }
}

/** What the providers last settled about one integration, as the provider whose word is shown gave it. */
export interface IntegrationKnown {
  readonly level: number
  readonly by: string
  /** The address the shown provider's files are read from, which is where its marks are looked up. */
  readonly address: string
  /** The id of the shown provider's own mark, when its evaluation names one; never another provider's. */
  readonly mark?: string
  /** Every provider's warnings, each named, as for a website. */
  readonly warnings: readonly MixWarning[]
  /** The lowest Security level any provider gave. */
  readonly security: MixSecurity | null
}

/**
 * The first provider in the order that judged the integration, with every provider's warnings and the lowest Security level; undefined when none did.
 * `settled` are the verdicts the providers last settled, in the person's order. `firstAsking`: the first provider in the order is being asked and has
 * settled nothing yet, so the level a later provider gave stands only until it answers, as `Mix.pendingFirst` says of a page: no level is known yet.
 * The warnings are not held back (`integrationWarningsOf`).
 */
export function integrationKnownOf (settled: readonly ProviderVerdict[], firstAsking = false): IntegrationKnown | undefined {
  if (firstAsking) return undefined
  const judged = settled.filter(isJudged)
  const lead = judged[0]
  if (lead === undefined) return undefined
  const { shown, warnings, security } = mixVerdicts(judged, true)
  if (shown === null) return undefined
  const mark = lead.evaluation.mark
  return { level: shown.level, by: shown.by, address: lead.provider.address, ...(mark === undefined ? {} : { mark }), warnings, security }
}

/**
 * Every judged provider's warnings, each named, whether or not the first provider in the order has answered. Warnings are a union, so what the first
 * provider says later can add to them and never take one back: a page keeps them while `Mix.pendingFirst` holds the level back, and so does an integration.
 */
export function integrationWarningsOf (settled: readonly ProviderVerdict[]): readonly MixWarning[] {
  return warningsOf(settled.filter(isJudged))
}
