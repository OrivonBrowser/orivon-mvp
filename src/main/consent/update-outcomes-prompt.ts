// The real ReconsentPrompt/CapabilityPromptPrompt/RollbackChoicePrompt
// (./update-outcomes.ts) for the three pending outcomes of an update: each
// asks in the panel of the tab that triggered it (the tab in front when
// none did), matching install-consent-prompt.ts's split: this file only
// shows the words ./grant-prompt-render.ts composes, never composes them.

import { describeCapabilityPrompt, describeReconsent, describeRollbackChoice } from './grant-prompt-render.js'
import type { CapabilityPromptPrompt, ReconsentPrompt, RollbackChoicePrompt } from './update-outcomes.js'
import type { SofteningLookup } from './score-softening.js'
import { askCaller, holdCaller } from './ask-caller.js'
import { formatOriginForDisplay } from './grant-prompt-origin.js'
import { shownGrantRisk, softenedLine } from './grant-level.js'
import { needsDoublePress, type RiskLevel } from './risk-scale.js'
import { warningFacts } from '../../trust/warning-words.js'
import type { CapabilityKind } from '../../contracts/index.js'
import type { ScoreLevel } from '../../trust/website-level.js'
import type { QuestionSpec } from '../shell/question/question-spec.js'
import type { DialogCaller } from './request-grant.js'

/** Cancelling points at "keep the current version" -- an update is never the
 * safer outcome of a dismissed or Escape-closed question; the previously
 * pinned bundle is what stays running either way (this file's own three
 * functions never call anything on a `false` return). */
const KEEP_CURRENT_BUTTON_INDEX = 1

/** True only when the person pressed the first button, "use the update". `more` is what a question adds to the common spec: a risk chip, facts, a second press. */
async function accepted (caller: DialogCaller | undefined, origin: string, content: { title: string, message: string, detail: string }, buttons: readonly [string, string], warning: boolean, more: Partial<QuestionSpec> = {}): Promise<boolean> {
  const spec: QuestionSpec = {
    kind: 'consent',
    origin: formatOriginForDisplay(origin),
    warning,
    title: content.title,
    message: content.message,
    detail: content.detail,
    buttons,
    cancelId: KEEP_CURRENT_BUTTON_INDEX,
    guarded: [0],
    focus: 'dialog',
    ...more
  }
  const release = holdCaller(caller)
  try {
    return (await askCaller(caller, spec)).response === 0
  } finally {
    release()
  }
}

/** Builds the real ReconsentPrompt ./app-install-subsystem.ts wires in. */
export function createReconsentPrompt (): ReconsentPrompt {
  return async (origin, manifest, caller) => {
    if (caller !== undefined && !caller.stillOn(origin)) return false

    const content = describeReconsent(origin, manifest)
    return await accepted(caller, origin, content, ['Use the update', 'Keep the current version'], false)
  }
}

const NO_SHIELD: SofteningLookup = async () => ({ level: undefined, badge: undefined })

const RISK_ORDER: readonly RiskLevel[] = ['low', 'medium', 'high', 'severe']

/**
 * Builds the real CapabilityPromptPrompt ./app-install-subsystem.ts wires in: the question an update that asks for more
 * than the person allowed puts, with the risk chip every grant question carries, and a second press on Allow when a
 * row is high or severe.
 *
 * The files this question is about have not been judged: what `shield` shows (`./score-softening.ts`) describes the
 * files pinned now. So its Level 4 never softens a row here and no badge is drawn for it, while a provider's warning
 * about the site still leads the question. Only `developerLevel` (`../dev/score-levels.ts`), a developer's own
 * override of a site's level, softens, and not under a warning.
 */
export function createCapabilityPrompt (shield: SofteningLookup = NO_SHIELD, developerLevel: (origin: string) => ScoreLevel | undefined = () => undefined): CapabilityPromptPrompt {
  return async (origin, manifest, requestedPatterns, caller, held = []) => {
    const answer = await shield(origin, true)
    const warnings = answer.warnings ?? []
    const level = warnings.length > 0 ? undefined : developerLevel(origin)
    if (caller !== undefined && !caller.stillOn(origin)) return false

    const content = describeCapabilityPrompt(origin, manifest, requestedPatterns, level, held)
    // What Allow newly gives is what a row shows: a row the person already allows in full gives nothing.
    const kinds = (Object.keys(requestedPatterns) as readonly CapabilityKind[])
    const rows = kinds.filter((kind) => !held.includes(kind))
    const shown = (rows.length === 0 ? kinds : rows).map((kind) => shownGrantRisk(kind, requestedPatterns[kind] ?? [], level))
    const risk = RISK_ORDER[Math.max(0, ...shown.map((row) => RISK_ORDER.indexOf(row.risk)))] ?? 'low'
    const facts = [...warningFacts(warnings), ...(shown.some((row) => row.softened) ? [softenedLine(formatOriginForDisplay(origin), undefined)] : [])]
    return await accepted(caller, origin, content, ['Allow', 'Keep the current version'], content.warning, {
      risk,
      ...(facts.length === 0 ? {} : { facts }),
      ...(needsDoublePress([risk]) ? { doublePress: [0], doublePressNote: `Press Allow twice: this update asks for ${risk}-risk access.` } : {})
    })
  }
}

/** Builds the real RollbackChoicePrompt ./app-install-subsystem.ts wires in. */
export function createRollbackChoicePrompt (): RollbackChoicePrompt {
  return async (origin, manifest, versionFloor, caller) => {
    if (caller !== undefined && !caller.stillOn(origin)) return false

    const content = describeRollbackChoice(origin, manifest, versionFloor)
    return await accepted(caller, origin, content, ['Use this version', 'Keep the current version'], true)
  }
}
