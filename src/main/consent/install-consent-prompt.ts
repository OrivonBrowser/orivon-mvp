// The real InstallConsentPrompt (./install-consent.ts): one question in the panel of the tab that reported the manifest,
// a switch per capability being decided, for both consent granularities. The words come from ./install-consent-panel.ts;
// this file shows them and reads the answer. The panel is the warning style the moment any row is unlimited (A100).
import { describeInstallPanel } from './install-consent-panel.js'
import type { InstallConsentPrompt } from './install-consent.js'
import type { SofteningLookup } from './score-softening.js'
import { askCaller, holdCaller } from './ask-caller.js'
import { softenedLine } from './grant-level.js'
import { formatOriginForDisplay } from './grant-prompt-origin.js'
import { takeFirstPromptNote, withFirstPromptLine } from './first-prompt-note.js'
import { needsDoublePress } from './risk-scale.js'

/** `softeningFor` defaults to never softening and drawing no badge, so an unwired caller (and every existing test) keeps warning exactly as before -- the real one is wired in at `../install/app-install-subsystem.ts` (`./score-softening.ts`). */
const NO_SOFTENING: SofteningLookup = async () => ({ level: undefined, badge: undefined })

/** The extensions disclosure, wired to the real `../extensions/site-reach-runner.js` at the same place; it defaults to naming none. */
type ExtensionsOnSite = (origin: string) => Promise<readonly string[]>
const NO_EXTENSIONS: ExtensionsOnSite = async () => []

const GRANT_ALL = 0
const CLOSE = 1

/**
 * Builds the real InstallConsentPrompt ./app-install-subsystem.ts wires in. Grant all answers every row; Close answers
 * the rows switched on, which is none when the person switched nothing. Escape, a closed tab and a navigation answer
 * `null`, like a tab that moved on: the first visit reads that as "ask again next time" and records nothing.
 */
export function createInstallConsentPrompt (softeningFor: SofteningLookup = NO_SOFTENING, extensionsOnSite: ExtensionsOnSite = NO_EXTENSIONS, firstOfProfile: () => boolean = takeFirstPromptNote, keepsOffline: (origin: string) => boolean = () => true): InstallConsentPrompt {
  return async (origin, manifest, capabilities, caller) => {
    const [names, softening] = await Promise.all([extensionsOnSite(origin), softeningFor(origin, true)])
    const { level } = softening
    // The tab that reported this hint may already have navigated away, or closed, by the time this runs: never show a question for a page the person is no longer looking at (request-grant.ts's `DialogCaller`).
    if (caller !== undefined && !caller.stillOn(origin)) return null

    const content = describeInstallPanel(origin, manifest, capabilities, level, names, keepsOffline(origin))
    const display = formatOriginForDisplay(origin)
    // Grant all answers every row whatever the switches say, so it needs two presses whenever any row is high or severe. Close answers the rows switched on, so it does while one of those is.
    const grantsRisky = needsDoublePress(content.rows.map((row) => row.risk))
    const worst = content.rows.some((row) => row.risk === 'severe') ? 'severe' : 'high'
    const detail = firstOfProfile() ? withFirstPromptLine(content.detail, formatOriginForDisplay(origin)) : content.detail
    const release = holdCaller(caller)
    try {
      const answer = await askCaller(caller, {
        kind: 'consent',
        origin: display,
        warning: content.warning,
        title: content.title,
        message: content.message,
        detail,
        choices: content.rows.map((row) => {
          const rowDetail = row.softened ? softenedLine(display, softening.badge) : row.explanation
          return { id: row.capability, icon: row.capability, message: row.message, warning: row.warning, risk: row.risk, ...(rowDetail === undefined ? {} : { detail: rowDetail }) }
        }),
        ...(content.note === undefined ? {} : { choicesNote: content.note }),
        ...(softening.badge === undefined ? {} : { badge: softening.badge }),
        buttons: ['Grant all', 'Close'],
        cancelId: CLOSE,
        guarded: [GRANT_ALL, CLOSE],
        ...(grantsRisky ? { doublePress: [GRANT_ALL], doublePressNote: `Press Grant all twice: it grants every row, and one is ${worst} risk.` } : {}),
        doublePressWhenRisky: [CLOSE],
        focus: 'dialog'
      })
      // Only a pressed button answers; the ways out answer with Close's index too.
      if (answer.clicked !== true) return null
      if (answer.response === GRANT_ALL) return content.rows.map((row) => row.capability)
      const chosen = answer.chosen ?? []
      return content.rows.filter((row) => chosen.includes(row.capability)).map((row) => row.capability)
    } finally {
      release()
    }
  }
}
