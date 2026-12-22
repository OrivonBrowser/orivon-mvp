// The tool the model declares its plan with: the calls it intends, each as a code, a function and a reason. The steps go to the browser as they are given,
// and the browser draws the card and asks the person; this page never answers a plan or decides which call needs one.
import type { AgentTool } from '@earendil-works/pi-agent-core'
import { AGENT_PLAN_LIMITS } from '../../../../contracts/index.js'
import type { AgentMode, AgentPlanStep } from '../../../../contracts/index.js'
import type { PlanOutcome } from './counts.js'
import { PLAN_TOOL } from './names.js'
import type { CallCard } from './results.js'

export { PLAN_TOOL }

export interface PlanToolDeps {
  /** `orivonIntegration.agent.plan`: resolves when the person pressed Go ahead. */
  readonly plan: (steps: readonly AgentPlanStep[]) => Promise<void>
  /** The codes the agent has tools for now. */
  readonly codes: readonly string[]
  readonly counted: (outcome: PlanOutcome) => void
  /** `orivonIntegration.agent.mode`: the mode the person has put the agent in. Without it the plan is told as in Manual. */
  readonly mode?: () => Promise<AgentMode>
}

interface Ended {
  readonly outcome: PlanOutcome
  readonly words: string
  readonly card: string
}

const ALLOWED: Ended = {
  outcome: 'allowed',
  words: 'The person allowed the plan. Go ahead with the calls it lists. Each call that writes or spends is still confirmed by the person one by one, and a call outside the plan needs a new plan first.',
  card: 'the person allowed it'
}

/** A plan that is accepted in a mode that asks fewer questions: what the model is told it may do now. */
const ACCEPTED: Readonly<Partial<Record<AgentMode, Ended>>> = {
  edits: {
    outcome: 'allowed',
    words: 'The plan was accepted. Go ahead with the calls it lists. A call that stays on this computer goes ahead with no question; a call that sends something out is still confirmed by the person one by one, and a call outside the plan needs a new plan first.',
    card: 'accepted'
  },
  auto: {
    outcome: 'allowed',
    words: 'The plan was noted: in Auto mode the browser asks nothing of its own, so go ahead, doing only what the person asked.',
    card: 'noted'
  }
}

/** The answer to a plan that ended Plan mode, by the mode the person's press left the agent in, which is read again after it: the same task carries the plan out. */
const APPROVED: Readonly<Record<AgentMode, string>> = {
  manual: 'The person approved the plan, and the mode is now Manual. Carry the plan out now, in this same task: each call that writes or spends is confirmed by the person one by one, and a call outside the plan needs a new plan first.',
  edits: 'The person approved the plan, and the mode is now Edit automatically. Carry the plan out now, in this same task: a call that stays on this computer goes ahead with no question, a call that sends something out is confirmed by the person one by one, and a call outside the plan needs a new plan first.',
  auto: 'The person approved the plan, and the mode is now Auto. Carry the plan out now, in this same task, doing only what the person asked.',
  plan: 'The person approved the plan, but the mode is still Plan, so every call that changes something is refused. Tell the person the plan is approved and wait for them to change the mode.'
}

const KEEP_PLANNING: Ended = {
  outcome: 'declined',
  words: 'The person wants more planning. Ask them what to change if that is not clear, then improve the plan and declare it again with the plan tool. The mode is still Plan: every call that changes something is refused until a plan is approved.',
  card: 'the person wants more planning'
}

/** How a plan that was accepted ended: `before` and `after` are the mode when it was declared and when the person answered. */
function acceptedIn (before: AgentMode | undefined, after: AgentMode | undefined): Ended {
  if (before === 'plan' && after !== undefined) return { outcome: 'allowed', words: APPROVED[after], card: 'the person approved it' }
  if (after === 'plan') return { outcome: 'allowed', words: 'The plan was accepted, but you are in Plan mode now, so every call that changes something is refused. Tell the person, and wait for them to change the mode.', card: 'accepted' }
  return (after === undefined ? undefined : ACCEPTED[after]) ?? ALLOWED
}

function endedWith (error: unknown, before: AgentMode | undefined, after: AgentMode | undefined): Ended {
  const code = typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string' ? (error as { code: string }).code : ''
  switch (code) {
    // Keep planning answers a plan of Plan mode as a no, and the agent stays in it: that is no refusal to go on without the calls, but a wish to plan more.
    case 'denied': return before === 'plan' && after === 'plan' ? KEEP_PLANNING : { outcome: 'declined', words: 'The person did not allow this plan. Do not make the calls it lists. Go on without them, or tell the person what you could not do.', card: 'the person did not allow it' }
    case 'invalid': return { outcome: 'failed', words: `The plan was not accepted as written. It needs 1 to ${String(AGENT_PLAN_LIMITS.steps)} steps, each with a code you were given, a function of that code and a reason of at most ${String(AGENT_PLAN_LIMITS.whyChars)} characters.`, card: 'not accepted as written' }
    case 'limit': return { outcome: 'failed', words: 'Another plan is still waiting for the person\'s answer. Wait for it before you declare a new one.', card: 'another plan is waiting' }
    default: return { outcome: 'failed', words: 'The plan could not be put to the person just now.', card: 'could not be put to the person' }
  }
}

export function createPlanTool (deps: PlanToolDeps): AgentTool<any> {
  return {
    name: PLAN_TOOL,
    label: 'Plan',
    description: 'Tell the person which calls you intend to make, before you make any that writes, spends or reaches an Account. The person reads the plan on a card and decides. List each call with its code, its function and why you need it. A plan replaces the one before it. In Plan mode this is how you end your planning: the person approves the plan, or asks you to plan more.',
    parameters: {
      type: 'object',
      properties: {
        steps: {
          type: 'array',
          minItems: 1,
          maxItems: AGENT_PLAN_LIMITS.steps,
          items: {
            type: 'object',
            properties: {
              code: { type: 'string', enum: [...deps.codes], description: 'The code of the call.' },
              function: { type: 'string', description: 'The function of that code: the part of its tool\'s name after the two underscores, such as add.' },
              why: { type: 'string', maxLength: AGENT_PLAN_LIMITS.whyChars, description: `Why you need this call, in plain words, at most ${String(AGENT_PLAN_LIMITS.whyChars)} characters. The person reads it as your words.` }
            },
            required: ['code', 'function', 'why'],
            additionalProperties: false
          }
        }
      },
      required: ['steps'],
      additionalProperties: false
    } as never,
    execute: async (_id, given: { steps: ReadonlyArray<{ code: string, function: string, why: string }> }) => {
      const read = async (): Promise<AgentMode | undefined> => deps.mode === undefined ? undefined : await deps.mode().catch(() => undefined)
      const before = await read()
      let ended: Ended
      try {
        await deps.plan(given.steps.map((step): AgentPlanStep => ({ code: step.code, fn: step.function, why: step.why })))
        ended = acceptedIn(before, await read())
      } catch (error) {
        ended = endedWith(error, before, await read())
      }
      deps.counted(ended.outcome)
      const details: CallCard = { card: ended.card, ...(ended.outcome === 'declined' ? { declined: true as const } : {}), plan: given.steps.map((step) => ({ code: step.code, fn: step.function })) }
      return { content: [{ type: 'text', text: ended.words }], details, ...(ended.outcome === 'allowed' ? {} : { isError: true }) }
    }
  }
}
