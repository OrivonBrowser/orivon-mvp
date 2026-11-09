// The card the browser draws for an AI agent's plan, as a question: each step in the words of its group, whether it asks again, and the agent's
// own reason under a line that says the agent wrote it. Pure. The card is the person's to answer; nothing on it comes from a field the agent
// can make look like the browser's.
import { AGENT_PLAN_LIMITS } from '../../contracts/index.js'
import type { QuestionSpec } from '../shell/question/question-spec.js'
import { cleanLine } from '../shell/confirm-sheet/confirm-spec.js'

/** The button numbers. The way out is first, and Escape answers it. */
export const NOT_NOW = 0
export const GO_AHEAD = 1

export const PLAN_TITLE_END = 'plans these steps'
export const CHANGED_TITLE_END = 'wants to do something outside its plan'
const MAX_NAME = 50
const MAX_WORDS = 90
const MAX_DETAIL = 3600

/** One step as the card says it. */
export interface CardStep {
  /** The group's own words ("Keep files on this computer through IPFS"). */
  readonly words: string
  readonly fn: string
  /** The agent's reason; empty for a call it did not declare. */
  readonly why: string
  /** The person is asked again before each call of this step. */
  readonly asks: boolean
  /** The step the agent's call added to a plan the person had accepted. */
  readonly added?: true
}

export interface PlanCard {
  readonly agent: string
  readonly steps: readonly CardStep[]
  /** The card is for a call outside the accepted plan, not for a plan the agent declared. */
  readonly changed: boolean
}

const AGENT_SAYS = 'The agent says: '
const NO_REASON = 'The agent gave no reason.'

function stepLines (step: CardStep, index: number): string {
  const head = `${String(index + 1)}. ${cleanLine(step.words, MAX_WORDS)} (${cleanLine(step.fn, 64)})${step.asks ? ', asks you each time' : ''}${step.added === true ? ', not in the plan before' : ''}`
  const why = cleanLine(step.why, AGENT_PLAN_LIMITS.whyChars)
  return `${head}\n    ${why === '' ? NO_REASON : `${AGENT_SAYS}"${why}"`}`
}

/** The lines of the card, cut to the room a question has, with a count of the steps left out. */
function detailOf (steps: readonly CardStep[]): string {
  const lines: string[] = []
  let used = 0
  for (const [index, step] of steps.entries()) {
    const line = stepLines(step, index)
    if (used + line.length > MAX_DETAIL) {
      lines.push(`... and ${String(steps.length - index)} more`)
      break
    }
    lines.push(line)
    used += line.length + 1
  }
  return lines.join('\n')
}

/** The facts line that counts the steps: how many there are, and in words how many of them ask each time. */
function stepsFact (steps: number, asking: number): string {
  const count = `Steps: ${String(steps)}`
  if (steps === 0) return count
  if (asking === 0) return `${count}, ${steps === 1 ? 'and it does not ask you' : 'and none asks you'}`
  if (steps === 1) return `${count}, and it asks you each time`
  if (asking === steps) return `${count}, and ${steps === 2 ? 'both' : 'all of them'} ask you each time`
  return `${count}, and ${String(asking)} of them ${asking === 1 ? 'asks' : 'ask'} you each time`
}

export function planCardSpec (card: PlanCard): QuestionSpec {
  const agent = cleanLine(card.agent, MAX_NAME)
  const asking = card.steps.filter((step) => step.asks).length
  return {
    kind: 'consent',
    warning: asking > 0,
    title: `${agent} ${card.changed ? CHANGED_TITLE_END : PLAN_TITLE_END}`,
    message: card.changed
      ? `This call is not in the plan you accepted. Go ahead adds it, and you are asked again before it happens. The agent's reasons below are its own words, not the browser's.`
      : `These are the steps it plans. You are asked again before each step that changes something. The agent's reasons below are its own words, not the browser's.`,
    detail: detailOf(card.steps),
    facts: [`Agent: ${agent}`, stepsFact(card.steps.length, asking)],
    buttons: ['Not now', 'Go ahead'],
    cancelId: NOT_NOW,
    guarded: [GO_AHEAD],
    focus: NOT_NOW
  }
}
