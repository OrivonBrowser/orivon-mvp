// The two flags of a manifest that say how the app is run: whether it copes with a refused capability, and whether its
// documents are served cross-origin isolated. Split out of manifest.ts under Rule 2.

import type { ConsentGranularity } from '../../contracts/index.js'
import { ownProperty } from '../../broker/policy/own-property.js'
import { describeValue, isAny, reject } from './manifest.js'

// The two literals contracts/manifest.ts's ConsentGranularity actually has --
// kept here, not derived from the type, because TypeScript erases that type
// at runtime and this array is what the runtime check below is against.
const CONSENT_GRANULARITIES: readonly ConsentGranularity[] = ['all-or-nothing', 'per-capability']

/**
 * `consentGranularity` (contracts/manifest.ts's own doc comment carries the
 * design reasoning -- not repeated here, Rule 1). Absent is legal and left
 * OUT of the returned object entirely, the same "only add when defined"
 * convention `assets` uses in manifest.ts -- the contract's own "omitted
 * means 'all-or-nothing'" default is a fact for a CALLER to apply, not a
 * value this parser should invent and hand back as if the manifest had
 * written it.
 */
export function readConsentGranularity (value: Record<string, unknown>): ConsentGranularity | undefined {
  const raw = ownProperty(value, 'consentGranularity', isAny)
  if (raw === undefined) return undefined
  if (typeof raw !== 'string' || !(CONSENT_GRANULARITIES as readonly string[]).includes(raw)) {
    reject(`consentGranularity must be "all-or-nothing" or "per-capability", got ${describeValue(raw)}`)
  }
  return raw as ConsentGranularity
}

/**
 * `crossOriginIsolated` (contracts/manifest.ts's own doc carries the reasoning):
 * `true` is the only accepted value. `false` is rejected rather than read as
 * absent, the same "presence, not a value, is the ask" rule the capability
 * flags follow, so a manifest never says one thing and means another.
 */
export function readCrossOriginIsolated (value: Record<string, unknown>): true | undefined {
  const raw = ownProperty(value, 'crossOriginIsolated', isAny)
  if (raw === undefined) return undefined
  if (raw !== true) reject(`crossOriginIsolated must be true when present, got ${describeValue(raw)}`)
  return true
}
