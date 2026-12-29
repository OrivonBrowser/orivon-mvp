// What one declared capability reads as when it is offered for the person to switch on: the words and the patterns they
// were rendered from. The key popup's off rows (../permissions/site-info.ts) and the first-visit panel
// (./install-consent-panel.ts) both come through here, so the two surfaces never word a capability differently.
import type { CapabilityKind, Manifest, Pattern } from '../../contracts/index.js'
import { decideGrantRequest } from '../../broker/policy/request-grant.js'
import { summaryAtLevel } from './grant-level.js'
import { withDiskNote } from './grant-prompt-disk.js'
import { describeCapabilityGrant } from './grant-prompt-render.js'
import type { ScoreLevel } from '../../trust/website-level.js'

export interface OfferedCapability {
  readonly warning: boolean
  readonly message: string
  /** The sentence that says what the grant reaches beyond the headline, when there is one. */
  readonly explanation: string | undefined
  /** What switching the capability on would grant under the manifest as it is now. */
  readonly patterns: readonly Pattern[]
}

/** The line a row carries under its words, for a kind whose words leave out what it needs: the popup draws it as the row's meta line. */
export function capabilityDetail (capability: CapabilityKind): string | undefined {
  return capability === 'install.id' ? 'Needs usage statistics to be on.' : undefined
}

/**
 * Undefined when the manifest no longer lets the capability be granted: there is nothing to switch. `level` is the Level 4 that softens (ADR-0156-four-risk-levels-and-softening-by-web3-score).
 * `holder` is the principal the row is drawn for: a kind only an integration may hold is not offered to another holder, so a row is never drawn that switching on would not grant.
 */
export function offerCapability (manifest: Manifest, capability: CapabilityKind, level?: ScoreLevel, holder?: string): OfferedCapability | undefined {
  const decision = decideGrantRequest(manifest, capability, undefined, holder)
  if (!decision.allowed) return undefined
  const { warning, message, explanation } = withDiskNote(summaryAtLevel(describeCapabilityGrant(capability, decision.patterns), level), capability, manifest)
  return { warning, message, explanation, patterns: decision.patterns }
}
