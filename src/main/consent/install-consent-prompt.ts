// The real InstallConsentPrompt (./install-consent.ts): one question in the panel of the tab that reported the manifest,
// a switch per capability being decided and per group of each code the manifest declares, for both consent granularities.
// The words come from ./install-consent-panel.ts; this file shows them and reads the answer. The panel is the warning
// style the moment any row is unlimited (A100).
import type { DailyBudget, ThroughBudget } from '../../broker/grants/code-grant-storage.js'
import type { CodeGrantAnswer } from '../../broker/use-contracts.js'
import type { CapabilityKind } from '../../contracts/index.js'
import type { FactsOf } from './code-grant-words.js'
import { pairsOf } from './code-row-pairs.js'
import { budgetOf, throughFigureOf } from './daily-budget.js'
import { GRANT_ALL, describeInstallPanel, installConsentQuestion } from './install-consent-panel.js'
import type { InstallChoice, InstallConsentPrompt } from './install-consent.js'
import type { SofteningLookup } from './score-softening.js'
import { askCaller, holdCaller, tabIdOf } from './ask-caller.js'
import { formatOriginForDisplay } from './grant-prompt-origin.js'
import { takeFirstPromptNote, withFirstPromptLine } from './first-prompt-note.js'

/** `softeningFor` defaults to never softening and drawing no badge, so an unwired caller (and every existing test) keeps warning exactly as before -- the real one is wired in at `../install/app-install-subsystem.ts` (`./score-softening.ts`). */
const NO_SOFTENING: SofteningLookup = async () => ({ level: undefined, badge: undefined })

/** The extensions disclosure, wired to the real `../extensions/site-reach-runner.js` at the same place; it defaults to naming none. */
type ExtensionsOnSite = (origin: string) => Promise<readonly string[]>
const NO_EXTENSIONS: ExtensionsOnSite = async () => []

/** What the browser knows of a code, wired to the real standards at the same place; it defaults to knowing none, which leaves a declared code without a row. */
const NO_FACTS: FactsOf = () => undefined

/** Asks the score providers to rate the connection of what would answer each code (`./code-grant-facts.ts`), wired at the same place; it defaults to asking no one. */
type RefreshConnections = (codes: readonly string[]) => Promise<void>
const NO_REFRESH: RefreshConnections = async () => {}

/**
 * Builds the real InstallConsentPrompt ./app-install-subsystem.ts wires in. Grant all answers every row; Close answers
 * the rows switched on, which is none when the person switched nothing. Escape, a closed tab and a navigation answer
 * `null`, like a tab that moved on: the first visit reads that as "ask again next time" and records nothing.
 */
export function createInstallConsentPrompt (softeningFor: SofteningLookup = NO_SOFTENING, extensionsOnSite: ExtensionsOnSite = NO_EXTENSIONS, firstOfProfile: () => boolean = takeFirstPromptNote, keepsOffline: (origin: string) => boolean = () => true, factsOf: FactsOf = NO_FACTS, refreshConnections: RefreshConnections = NO_REFRESH): InstallConsentPrompt {
  return async (origin, manifest, capabilities, caller, codes) => {
    // The rows read who answers each declared code, with how well that provider is connected: rated before they are read, and a rating that fails leaves the row as it stands.
    const [names, softening] = await Promise.all([extensionsOnSite(origin), softeningFor(origin, true, tabIdOf(caller)), codes === undefined ? undefined : refreshConnections(codes.codes.map((entry) => entry.code)).catch(() => {})])
    const { level } = softening
    // The tab that reported this hint may already have navigated away, or closed, by the time this runs: never show a question for a page the person is no longer looking at (request-grant.ts's `DialogCaller`).
    if (caller !== undefined && !caller.stillOn(origin)) return null

    const content = describeInstallPanel(origin, manifest, capabilities, level, names, keepsOffline(origin), codes === undefined ? undefined : { plan: codes, factsOf })
    // Nothing the person could switch: a question with no rows would be a button press that decides nothing.
    if (content.rows.length === 0 && content.codeRows.length === 0) return null
    const display = formatOriginForDisplay(origin)
    const detail = firstOfProfile() ? withFirstPromptLine(content.detail, formatOriginForDisplay(origin)) : content.detail
    const release = holdCaller(caller)
    try {
      const answer = await askCaller(caller, installConsentQuestion(display, content, detail, softening))
      // Only a pressed button answers; the ways out answer with Close's index too.
      if (answer.clicked !== true) return null
      const chosen = answer.response === GRANT_ALL ? undefined : answer.chosen ?? []
      const on = <T>(rows: readonly T[], idOf: (row: T) => string): readonly T[] => chosen === undefined ? rows : rows.filter((row) => chosen.includes(idOf(row)))
      const capabilitiesOn: readonly CapabilityKind[] = on(content.rows, (row) => row.capability).map((row) => row.capability)
      if (content.codeRows.length === 0) return capabilitiesOn
      const groups = new Map<string, { left: string[], budgets: Record<string, DailyBudget>, through: Record<string, ThroughBudget> }>()
      for (const row of on(content.codeRows, (candidate) => candidate.choice.id)) {
        // A row that stands for several groups answers each of them the same way. A row with a number of its own stands for one, so the number is that group's.
        for (const { code, group } of pairsOf(row)) {
          const held = groups.get(code) ?? { left: [], budgets: {}, through: {} }
          held.left.push(group)
          // A row of a metered group carries the number the panel settled for it, which has to be a budget; one that is not refuses the whole answer.
          // A row that stands for what the site may use through an integration carries it as a figure, never as the row's own budget.
          if (row.choice.amount !== undefined && row.through === undefined) {
            const budget = budgetOf(answer.amounts, row.choice.id)
            if (budget !== undefined) held.budgets[group] = budget
          }
          if (row.choice.amount !== undefined && row.through !== undefined) {
            const figure = throughFigureOf(answer.amounts, row.choice.id)
            if (figure !== undefined) held.through[group] = { ...row.through, dailyBudget: figure }
          }
          groups.set(code, held)
        }
      }
      const codesOn: CodeGrantAnswer['groups'] = [...groups].map(([code, { left, budgets, through }]) => ({ code, groups: left, ...(Object.keys(budgets).length === 0 ? {} : { budgets }), ...(Object.keys(through).length === 0 ? {} : { through }) }))
      const choice: InstallChoice = { capabilities: capabilitiesOn, codes: codesOn }
      return choice
    } finally {
      release()
    }
  }
}
