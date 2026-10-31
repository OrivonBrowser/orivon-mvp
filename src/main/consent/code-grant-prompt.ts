// The real CodeGrantShow (./code-grant-request.ts): "may this site use these standards?", asked in the panel of the tab whose
// page asked, one switch per code and group, all on to start with. The words are ./code-grant-words.ts's; this file draws
// the asker's score beside the origin, holds the tab's page where it is while the question is open, and reads the answer.
// Only a pressed button answers: Escape, a closed tab, an abort and the toolbar wait all leave the question unanswered
// (`closed`), and nothing is recorded for them.
import { fail } from '../../broker/errors.js'
import type { CodeGrantAnswer } from '../../broker/use-contracts.js'
import { askCaller, holdCaller } from './ask-caller.js'
import { ALLOW_ON_THIS_SITE, NOT_NOW, ONLY_THIS_TIME, codeGrantQuestion, describeCodeGrant } from './code-grant-words.js'
import type { FactsOf } from './code-grant-words.js'
import type { CodeGrantShow } from './code-grant-request.js'
import { formatOriginForDisplay } from './grant-prompt-origin.js'
import type { SofteningLookup } from './score-softening.js'

/** Never softens and draws no badge: what an unwired prompt does. */
const NO_SOFTENING: SofteningLookup = async () => ({ level: undefined, badge: undefined })

export interface CodeGrantPromptDeps {
  /** The asker's score and whether it softens its high rows (`./score-softening.ts`), waited for at most the lookup's own limit. */
  readonly softeningFor?: SofteningLookup
  /** The enabled extensions whose host access reaches the site, named in the question (`./grant-prompt-extensions.ts`). */
  readonly extensionsOnSite?: (origin: string) => Promise<readonly string[]>
  /** Asks the score providers to rate the connection of the first provider of each code, never awaited: the facts are read as they stand, and a rating that settles later is drawn by the next question (`./code-grant-facts.ts`). */
  readonly refreshConnections?: (codes: readonly string[]) => Promise<void>
  readonly factsOf: FactsOf
}

export function createCodeGrantPrompt ({ softeningFor = NO_SOFTENING, extensionsOnSite = async () => [], refreshConnections = async () => {}, factsOf }: CodeGrantPromptDeps): CodeGrantShow {
  return async (origin, plan, caller, signal) => {
    // Not awaited: a question that waited on the providers would open later for a code an installed integration provides, and the page could read that from its own blur time before any answer.
    const codes = plan.codes.map((entry) => entry.code)
    void (async () => { await refreshConnections(codes) })().catch(() => {})
    const [names, softening] = await Promise.all([extensionsOnSite(origin), softeningFor(origin, true)])
    // The page may have left, or stopped waiting, while the score and the extensions were read: never show a question for a page the person no longer sees.
    if (signal.aborted || !caller.stillOn(origin)) throw fail('closed', 'the page that asked has left')

    const display = formatOriginForDisplay(origin)
    const content = describeCodeGrant(display, plan, factsOf, { enabled: true, firstPriorityLevel4: softening.level === 4, anyWarning: (softening.warnings ?? []).length > 0 })
    if (content.rows.length === 0) return { decision: 'this-time', groups: [] }
    const release = holdCaller(caller)
    try {
      const result = await askCaller(caller, codeGrantQuestion(display, content, softening, names), signal)
      if (result.clicked !== true) throw fail('closed', 'the question was closed without an answer')
      if (result.response === NOT_NOW) return { decision: 'not-now', groups: [] }
      if (result.response !== ONLY_THIS_TIME && result.response !== ALLOW_ON_THIS_SITE) throw fail('closed', 'the question was closed without an answer')
      const chosen = new Set(result.chosen ?? [])
      const groups = new Map<string, string[]>()
      content.rows.forEach((row, index) => {
        if (row.group === undefined || !chosen.has(`r${String(index)}`)) return
        groups.set(row.code, [...(groups.get(row.code) ?? []), row.group])
      })
      const answer: CodeGrantAnswer = { decision: result.response === ONLY_THIS_TIME ? 'this-time' : 'remembered', groups: [...groups].map(([code, left]) => ({ code, groups: left })) }
      return answer
    } finally {
      release()
    }
  }
}
