// Whether an update an installed app was offered at its name can be called verified (ADR-0056).
// Pure: the caller looks the facts up and hands them over.
//
// Verified means a Web3 Score provider has evaluated exactly the offered content, no lower than
// the content in use, and the evaluation lists the name the app is shown at. An evaluation that
// lists no names is checked by the manifest instead: the offered manifest must name the origin's host as its home.
// A version any provider warns about is never verified. It does not mean safe: the Security score has no levels yet.

import { nameBinding } from './name-binding.js'
import type { ShownAt } from './name-binding.js'
import { evaluationListsNames } from './score-provider.js'
import type { ProviderVerdict } from './score-provider.js'
import type { MixWarning } from './score-mix.js'
import { warningLine } from './warning-words.js'

export interface UpdateTrustFacts {
  /** The chosen provider's verdict on `cid:<the offered root>`, asked with no wait: never pending in practice. */
  readonly verdict: ProviderVerdict
  /** The same for the root the pin holds. */
  readonly pinnedVerdict: ProviderVerdict
  /** `compareVersions(new version, version floor)`: only 1 is an update; the floor passes an equal version. */
  readonly versionOrder: number | null
  /** Where the app is shown, in the terms an evaluation lists names in (`../main/browsing/shown-name.ts`). */
  readonly shownAt: ShownAt
  /** The `domain` the offered manifest names: judged only when the evaluation lists no names. */
  readonly newDomain: string | undefined
  readonly originHost: string
  /** Whether every pointer from the name to the offered CID was proven: false through a DNSLink. */
  readonly pointersVerified: boolean
  /** Every provider's warnings about the offered content, from all that are on, not the first alone. */
  readonly warnings?: readonly MixWarning[]
}

export type UnverifiedReason = 'warned' | 'no-provider' | 'no-score' | 'provider-unreachable' | 'current-unchecked' | 'lower-level' | 'not-newer' | 'not-listed' | 'other-home' | 'scheme-address' | 'unproven-name'

export type UpdateTrust =
  | { readonly verified: true, readonly level: number }
  | { readonly verified: false, readonly reasons: readonly UnverifiedReason[] }

function evaluationReason (verdict: ProviderVerdict): UnverifiedReason | undefined {
  switch (verdict.status) {
    case 'judged': return undefined
    case 'off': return 'no-provider'
    case 'no-score':
    case 'not-assessable': return 'no-score'
    case 'pending':
    case 'unreachable': return 'provider-unreachable'
  }
}

export function updateTrust (facts: UpdateTrustFacts): UpdateTrust {
  const reasons: UnverifiedReason[] = (facts.warnings?.length ?? 0) > 0 ? ['warned'] : []
  const missing = evaluationReason(facts.verdict)
  if (missing !== undefined) reasons.push(missing)
  if (facts.verdict.status === 'judged' && facts.pinnedVerdict.status === 'judged' && facts.verdict.evaluation.trustlessity.level < facts.pinnedVerdict.evaluation.trustlessity.level) reasons.push('lower-level')
  // With no answer about the version in use it is unknown whether this one is rated lower.
  if (facts.verdict.status === 'judged' && (facts.pinnedVerdict.status === 'unreachable' || facts.pinnedVerdict.status === 'pending')) reasons.push('current-unchecked')
  if (facts.versionOrder !== 1) reasons.push('not-newer')
  const evaluation = facts.verdict.status === 'judged' ? facts.verdict.evaluation : undefined
  if (evaluation !== undefined && evaluationListsNames(evaluation)) {
    if (nameBinding(evaluation.names, facts.shownAt) !== 'listed') reasons.push('not-listed')
  } else if (facts.originHost.endsWith('.orivon')) {
    // A manifest cannot name a `.orivon` host (src/loader/manifest/domain.ts), so no update at an ipns:// key or DNSLink name can have a bound home.
    reasons.push('scheme-address')
  } else if (facts.newDomain !== facts.originHost) {
    reasons.push('other-home')
  }
  if (!facts.pointersVerified) reasons.push('unproven-name')
  if (reasons.length > 0 || facts.verdict.status !== 'judged') return { verified: false, reasons }
  return { verified: true, level: facts.verdict.evaluation.trustlessity.level }
}

/**
 * What `reasonText` words a reason with. `shownName`: the name the app is shown at. `unprovenBy`: the Ethereum node,
 * by the name the person sees, that said where the name points when it cannot prove its answers.
 */
export interface ReasonContext {
  readonly newDomain: string | undefined
  readonly shownName: string
  readonly unprovenBy?: string
  readonly warnings?: readonly MixWarning[]
}

/** One reason, in words for the notice and the key's panel. */
export function reasonText (reason: UnverifiedReason, { newDomain, shownName, unprovenBy, warnings = [] }: ReasonContext): string {
  switch (reason) {
    case 'warned': return warningLine(warnings) ?? 'A Web3 Score provider warns about this version.'
    case 'no-provider': return 'No Web3 Score provider is chosen (Settings, Web3), so nothing says who looked at this version.'
    case 'no-score': return 'The Web3 Score provider has no evaluation of this exact version.'
    case 'provider-unreachable': return 'The Web3 Score provider did not answer, so this version could not be checked.'
    case 'current-unchecked': return 'The Web3 Score provider did not answer about the version you are using, so this one may be rated lower.'
    case 'lower-level': return 'The provider rates this version lower than the one you are using.'
    case 'not-newer': return 'Its version number is not higher than the one kept offline.'
    case 'not-listed': return `The Web3 Score provider's evaluation of this version does not list ${shownName}.`
    case 'other-home': return newDomain === undefined ? 'This version\'s manifest names no home.' : `This version's manifest names ${newDomain} as its home, not this address.`
    case 'scheme-address': return 'This app is reached at an ipns:// address, which no manifest can name as its home, and the Web3 Score provider\'s evaluation of this version lists no names, so this version is not verified.'
    case 'unproven-name': return unprovenBy === undefined ? 'The name reached this version through a DNS record, which is not proven.' : `The name reached this version as ${unprovenBy} said, which is not proven.`
  }
}
