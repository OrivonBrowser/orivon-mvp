// The install question as a first visit asks it (ADR-0074): the asking and the granting are two steps, because
// the app must be served and registered before anything is granted. `askInstallConsent` decides what to ask, shows it and
// reports the answer, touching no grant and recording no refusal; `applyInstallConsent` makes the grants once
// the app is registered. `requestInstallConsent` (./install-consent.ts) is both at once, for an app Orivon already holds.
//
// Closing a capability question with nothing switched on is a no; a question that asked only about codes is never one. Escape, a closed tab, a navigation or a prompt that failed
// answer `left`: nothing is recorded, and the next visit asks again. The codes a manifest declares are asked in the same
// question: what is allowed is granted remembered, and what is not is never recorded, so it stays askable at `orivon.use`.
import { patternSetFromCapabilities } from '../../broker/policy/manifest-patterns.js'
import type { Broker } from '../../broker/broker-contracts.js'
import type { GivenUnder } from '../../broker/grants/code-grant-storage.js'
import type { CapabilityKind, Manifest } from '../../contracts/index.js'
import { grantChangedCapabilities } from './grant-changed-capabilities.js'
import { installChoiceOf } from './install-consent.js'
import type { InstallConsentPrompt } from './install-consent.js'
import { codesAllowed, declaredCodePlan, grantAllowedCodes } from './install-consent-codes.js'
import type { InstallCodes } from './install-consent-codes.js'
import { offeredCapabilities } from './install-consent-panel.js'
import type { DialogCaller } from './request-grant.js'

export type InstallAsk =
  /** Nothing declared, everything held or refused earlier, or no prompt wired. */
  | { readonly outcome: 'not-asked' }
  /** Nobody answered: the tab moved on, the person dismissed the question, or the prompt failed. */
  | { readonly outcome: 'left' }
  /** The person closed the question with every switch off. */
  | { readonly outcome: 'denied' }
  | { readonly outcome: 'accepted', readonly capabilities: readonly CapabilityKind[], readonly refused: readonly CapabilityKind[], readonly codes?: InstallCodes }

export async function askInstallConsent (
  broker: Broker,
  consent: InstallConsentPrompt | undefined,
  origin: string,
  manifest: Manifest,
  caller?: DialogCaller
): Promise<InstallAsk> {
  // Every key was set by patternSetFromCapabilities itself, so this cast trusts nothing untrusted.
  const declared = Object.keys(patternSetFromCapabilities(manifest.capabilities)) as readonly CapabilityKind[]
  const codes = declaredCodePlan(broker, origin, manifest)
  if (declared.length === 0 && codes === undefined) return { outcome: 'not-asked' }
  const held = await broker.app.grants(origin)
  const notHeld = declared.filter((capability) => !held.some((existing) => existing.capability === capability))
  const refusedBefore = await broker.declinedCapabilitiesFor(origin)
  const undecided = refusedBefore === undefined ? notHeld : notHeld.filter((capability) => !refusedBefore.includes(capability))
  const outstanding = offeredCapabilities(manifest, undecided)
  if (outstanding.length === 0 && codes === undefined) return { outcome: 'not-asked' }

  if (consent === undefined) return { outcome: 'not-asked' }
  let chosen: Awaited<ReturnType<InstallConsentPrompt>>
  try {
    // An argument there is none of is left off the call.
    if (codes !== undefined) chosen = await consent(origin, manifest, outstanding, caller, codes)
    else chosen = caller === undefined ? await consent(origin, manifest, outstanding) : await consent(origin, manifest, outstanding, caller)
  } catch (error) {
    console.error('[install-consent] the consent prompt threw; nothing decided this visit', origin, error)
    return { outcome: 'left' }
  }
  if (caller !== undefined && !caller.stillOn(origin)) return { outcome: 'left' }
  // A codes-only question that could not be drawn or was closed refuses nothing: the codes stay askable at use().
  if (chosen === null) return outstanding.length === 0 ? { outcome: 'not-asked' } : { outcome: 'left' }
  // A broken prompt must fail toward asking again, never toward granting something nobody was shown.
  const answered = installChoiceOf(chosen)
  const accepted = outstanding.filter((capability) => answered.capabilities.includes(capability))
  const allowed = codes === undefined ? [] : codesAllowed(codes, answered.codes)
  if (accepted.length === 0 && allowed.length === 0) return outstanding.length === 0 ? { outcome: 'not-asked' } : { outcome: 'denied' }
  return {
    outcome: 'accepted',
    capabilities: accepted,
    refused: outstanding.filter((capability) => !accepted.includes(capability)),
    ...(codes === undefined || allowed.length === 0 ? {} : { codes: { plan: codes, groups: allowed } })
  }
}

/** Grants what `ask` accepted, bounded to `manifest`'s own declared patterns, and records what was refused one by one. */
export async function applyInstallConsent (broker: Broker, origin: string, manifest: Manifest, ask: InstallAsk, under?: GivenUnder): Promise<void> {
  if (ask.outcome !== 'accepted') return
  // A question that asked about codes alone decided no capability, so it leaves the earlier refusals of capabilities as they were.
  if (ask.capabilities.length > 0 || ask.refused.length > 0) {
    // Cleared before granting: grantChangedCapabilities swallows a per-capability failure, and a stale "no" left
    // over a capability that failed to grant would silence the question the person just answered yes to.
    await broker.clearDeclinedConsent(origin)
    if (ask.refused.length > 0) await broker.recordDeclinedConsent(origin, ask.refused)
    await grantChangedCapabilities(broker, origin, manifest, ask.capabilities)
  }
  grantAllowedCodes(broker, origin, ask.codes, under)
}
