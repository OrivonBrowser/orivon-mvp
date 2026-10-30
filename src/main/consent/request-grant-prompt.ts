// The real ConsentPrompt (./request-grant.ts): "may this app hold this
// capability?", asked in the panel of the tab whose page asked, with the
// manifest rendered by grant-prompt-render.ts instead of a raw capability
// name. An unlimited grant is drawn in the warning style, a second signal
// beside the marker in the message.
//
// It fetches the manifest itself rather than widening ConsentPrompt's
// signature: request-grant.ts already read the same manifest once, for
// decideGrantRequest, before calling consent().

import { describeGrantRequest } from './grant-prompt-render.js'
import { formatOriginForDisplay } from './grant-prompt-origin.js'
import { takeFirstPromptNote, withFirstPromptLine } from './first-prompt-note.js'
import type { Broker } from '../../broker/broker-contracts.js'
import { askCaller, holdCaller } from './ask-caller.js'
import { shownGrantRisk, softenedLine } from './grant-level.js'
import { warningFacts } from '../../trust/warning-words.js'
import type { ConsentPrompt } from './request-grant.js'
import { needsDoublePress } from './risk-scale.js'
import type { SofteningLookup } from './score-softening.js'

const NO_SOFTENING: SofteningLookup = async () => ({ level: undefined, badge: undefined })

/**
 * Builds the real ConsentPrompt request-grant-subsystem.ts wires in.
 * Fails closed (denies, no dialog shown) if the manifest cannot be read
 * back -- it should always be readable here, since request-grant.ts only
 * calls consent() after its own fetch of the same manifest already
 * succeeded, but a person must never be asked to approve a grant this
 * dialog cannot actually describe.
 *
 * `softeningFor` defaults to never softening and drawing no badge (`./score-softening.ts`); the real
 * one is wired in at `./request-grant-subsystem.ts`. `extensionsOnSite` (the extensions disclosure,
 * docs/planning/extensions-exploration.md) is the same shape, wired to the
 * real `../extensions/site-reach-runner.js` at the same place, and
 * defaults to always naming none.
 */
export function createGrantPrompt (
  broker: Broker,
  softeningFor: SofteningLookup = NO_SOFTENING,
  extensionsOnSite: (origin: string) => Promise<readonly string[]> = async () => [],
  firstOfProfile: () => boolean = takeFirstPromptNote
): ConsentPrompt {
  return async (origin, capability, patterns, caller, abandoned) => {
    let manifest
    try {
      manifest = await broker.app.manifest(origin)
    } catch {
      return false
    }

    const [names, softening] = await Promise.all([extensionsOnSite(origin), softeningFor(origin, true)])
    const { level } = softening
    // The page that asked may have navigated the tab elsewhere, or closed
    // it, while the manifest and extensions above were being read -- never
    // show a dialog for a page the person is no longer looking at
    // (request-grant.ts's own `DialogCaller` doc).
    if (caller !== undefined && !caller.stillOn(origin)) return false

    const content = describeGrantRequest(origin, manifest, capability, patterns, level, names)
    // The tab stays where it is until the person has answered: an answer
    // given to a page that has become another page would grant that page.
    const detail = firstOfProfile() ? withFirstPromptLine(content.detail, formatOriginForDisplay(origin)) : content.detail
    const { risk, softened } = shownGrantRisk(capability, patterns, level)
    const display = formatOriginForDisplay(origin)
    const facts = [...warningFacts(softening.warnings ?? []), ...(softened ? [softenedLine(display, softening.badge)] : [])]
    const release = holdCaller(caller)
    try {
      const { response, clicked } = await askCaller(caller, {
        kind: 'consent',
        origin: display,
        warning: content.warning,
        title: content.title,
        message: content.message,
        detail,
        risk,
        ...(softening.badge === undefined ? {} : { badge: softening.badge }),
        ...(facts.length === 0 ? {} : { facts }),
        buttons: ['Allow', 'Deny'],
        cancelId: 1,
        guarded: [0],
        // A high or severe grant is confirmed by pressing twice, as a file on this computer is (`./local-file-consent.ts`).
        ...(needsDoublePress([risk]) ? { doublePress: [0], doublePressNote: `Press Allow twice: this is a ${risk}-risk grant.` } : {}),
        focus: 'dialog'
      }, abandoned)
      if (response === 0) return true
      // Only a pressed Deny is a refusal to remember; the ways out answer with its index too (`QuestionResult.clicked`).
      return clicked === true ? 'denied' : false
    } finally {
      release()
    }
  }
}
