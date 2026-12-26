// The card the browser draws for an AI agent's plan, as a question: each step in the words of its group, whether it asks again, and the agent's
// own reason under a line that says the agent wrote it. Pure. The card is the person's to answer; nothing on it comes from a field the agent
// can make look like the browser's.
import { AGENT_PLAN_LIMITS } from '../../contracts/index.js'
import type { QuestionSpec } from '../shell/question/question-spec.js'
import { cleanLine } from '../shell/confirm-sheet/confirm-spec.js'
import type { AgentMode } from './modes.js'
import { askerWords } from './asker-words.js'

/** The button numbers. The way out is first, and Escape answers it: Not now, or Keep planning on the card that ends Plan mode. */
export const NOT_NOW = 0
export const GO_AHEAD = 1
/** The third button, only on the card that ends Plan mode: Go ahead and change what stays on this computer without asking. */
export const GO_AHEAD_EDITS = 2

export const PLAN_TITLE_END = 'plans these steps'
export const CHANGED_TITLE_END = 'wants to do something outside its plan'
const MAX_NAME = 50
const MAX_WORDS = 90
const MAX_DETAIL = 3600
/** What "... and N more" may take, with its line breaks. */
const COUNT_LINE_ROOM = 30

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
  /** Only on the card that ends Plan mode: the step changes nothing outside this computer, so Edit automatically lets it go without asking. */
  readonly stays?: true
}

export interface PlanCard {
  readonly agent: string
  /** The site the agent came from; none for an agent no site offered. A site chooses its agent's name, so two may have the same one. */
  readonly site?: string
  readonly steps: readonly CardStep[]
  /** The card is for a call outside the accepted plan, not for a plan the agent declared. */
  readonly changed: boolean
  /** The mode the agent is in when the card is drawn: Plan ends with this card (three answers), Edit automatically words the asking. Left out, or Manual, is the card as it was. */
  readonly mode?: AgentMode
}

const PLAN_BUTTONS = ['Keep planning', 'Go ahead, ask each change', 'Go ahead, edit automatically']

const PLAN_MESSAGE = `These are the steps it plans. You are asked again before each step that changes something. The agent's reasons below are its own words, not the browser's.`
const EDITS_MESSAGE = `These are the steps it plans. You are asked again before each step marked as asking you each time. The others go ahead without asking, because you chose Edit automatically. The agent's reasons below are its own words, not the browser's.`
const PLANNING_MESSAGE = `These are the steps it plans. Until you answer, the browser refuses every call that would change something. Go ahead, ask each change lets it start and asks you before each step that changes something. Go ahead, edit automatically also lets the steps that stay on this computer go without asking. The agent's reasons below are its own words, not the browser's.`

const AGENT_SAYS = 'The agent says: '
const NO_REASON = 'The agent gave no reason.'

function stepLines (step: CardStep, index: number): string {
  const head = `${String(index + 1)}. ${cleanLine(step.words, MAX_WORDS)} (${cleanLine(step.fn, 64)})${step.asks ? ', asks you each time' : ''}${step.stays === true ? ', stays on this computer' : ''}${step.added === true ? ', not in the plan before' : ''}`
  const why = cleanLine(step.why, AGENT_PLAN_LIMITS.whyChars)
  return `${head}\n    ${why === '' ? NO_REASON : `${AGENT_SAYS}"${why}"`}`
}

/** The lines of the card, cut to the room a question has, with a count of the steps left out. The step a call added is what the card asks about, so room is kept for it. */
function detailOf (steps: readonly CardStep[]): string {
  const lines = steps.map(stepLines)
  const added = steps.findIndex((step) => step.added === true)
  const kept = added === -1 ? undefined : lines.splice(added, 1)[0]
  // Room for the added step and for the count line that may stand above it.
  const room = MAX_DETAIL - (kept === undefined ? 0 : kept.length + COUNT_LINE_ROOM)
  const shown: string[] = []
  let used = 0
  for (const [index, line] of lines.entries()) {
    if (used + line.length > room) {
      shown.push(`... and ${String(lines.length - index)} more`)
      break
    }
    shown.push(line)
    used += line.length + 1
  }
  if (kept !== undefined) shown.push(kept)
  return shown.join('\n')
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

/** The words above the steps: a call outside the plan is the same card in every mode, and a plan is worded for the mode it is put in. */
function messageOf (card: PlanCard): string {
  if (card.changed) return `This call is not in the plan you accepted. Go ahead adds it, and you are asked again before it happens. The agent's reasons below are its own words, not the browser's.`
  if (card.mode === 'plan') return PLANNING_MESSAGE
  return card.mode === 'edits' ? EDITS_MESSAGE : PLAN_MESSAGE
}

export function planCardSpec (card: PlanCard): QuestionSpec {
  const agent = cleanLine(card.agent, MAX_NAME)
  const asking = card.steps.filter((step) => step.asks).length
  const planning = card.mode === 'plan' && !card.changed
  return {
    kind: 'consent',
    warning: asking > 0,
    title: `${agent} ${card.changed ? CHANGED_TITLE_END : PLAN_TITLE_END}`,
    message: messageOf(card),
    detail: detailOf(card.steps),
    facts: [`Agent: ${askerWords({ name: agent, ...(card.site === undefined ? {} : { site: card.site }) }, '')}`, stepsFact(card.steps.length, asking)],
    buttons: planning ? PLAN_BUTTONS : ['Not now', 'Go ahead'],
    cancelId: NOT_NOW,
    guarded: planning ? [GO_AHEAD, GO_AHEAD_EDITS] : [GO_AHEAD],
    focus: NOT_NOW
  }
}
