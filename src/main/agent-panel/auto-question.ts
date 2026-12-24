// The question the browser asks the first time the person turns Auto on for an agent, in the browser's own words: what Auto lets the agent do with no question, what a
// page it reads can do with that, who owns a check before publishing, and what still asks. Pure. Only the agent's name and site are words that are not the browser's, and the name is cleaned as one line.
import { askerWords } from '../agent-floor/asker-words.js'
import { cleanLine } from '../shell/confirm-sheet/confirm-spec.js'
import type { QuestionSpec } from '../shell/question/question-spec.js'

/** The button numbers: the way out is first, and Escape answers it. */
export const CANCEL = 0
export const TURN_ON = 1

const MAX_NAME = 50

export function autoQuestionSpec (agent: string, site?: string): QuestionSpec {
  const name = cleanLine(agent, MAX_NAME)
  return {
    kind: 'consent',
    warning: true,
    title: `Turn on Auto for ${name}?`,
    message: `In Auto, ${name} goes ahead with no question when it changes something, reads a website, publishes, or reads an address it wrote itself.`,
    detail: [
      'A page it reads can steer it into sending what it knows or publishing what you did not mean.',
      "The browser runs no check of what is published: a check before publishing is the publishing integration's own, if it runs one.",
      'Signing with your Account and paying still ask you each time.',
      'You can switch it back from the panel at any time.'
    ].join('\n'),
    facts: [`Agent: ${askerWords({ name, ...(site === undefined ? {} : { site }) }, '')}`],
    buttons: ['Cancel', 'Turn on Auto'],
    cancelId: CANCEL,
    guarded: [TURN_ON],
    focus: CANCEL
  }
}
