// The tool the model declares its plan with: the calls it intends, each as a code, a function and a reason. The steps go to the browser as they are given,
// and the browser draws the card and asks the person; this page never answers a plan or decides which call needs one.
import type { AgentTool } from '@earendil-works/pi-agent-core'
import { AGENT_PLAN_LIMITS } from '../../contracts/index.js'
import type { AgentPlanStep } from '../../contracts/index.js'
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

function endedWith (error: unknown): Ended {
  const code = typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string' ? (error as { code: string }).code : ''
  switch (code) {
    case 'denied': return { outcome: 'declined', words: 'The person did not allow this plan. Do not make the calls it lists. Go on without them, or tell the person what you could not do.', card: 'the person did not allow it' }
    case 'invalid': return { outcome: 'failed', words: `The plan was not accepted as written. It needs 1 to ${String(AGENT_PLAN_LIMITS.steps)} steps, each with a code you were given, a function of that code and a reason of at most ${String(AGENT_PLAN_LIMITS.whyChars)} characters.`, card: 'not accepted as written' }
    case 'limit': return { outcome: 'failed', words: 'Another plan is still waiting for the person\'s answer. Wait for it before you declare a new one.', card: 'another plan is waiting' }
    default: return { outcome: 'failed', words: 'The plan could not be put to the person just now.', card: 'could not be put to the person' }
  }
}

export function createPlanTool (deps: PlanToolDeps): AgentTool<any> {
  return {
    name: PLAN_TOOL,
    label: 'Plan',
    description: 'Tell the person which calls you intend to make, before you make any that writes, spends or reaches an Account. The person reads the plan on a card and decides. List each call with its code, its function and why you need it. A plan replaces the one before it.',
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
      let ended: Ended
      try {
        await deps.plan(given.steps.map((step): AgentPlanStep => ({ code: step.code, fn: step.function, why: step.why })))
        ended = ALLOWED
      } catch (error) {
        ended = endedWith(error)
      }
      deps.counted(ended.outcome)
      const details: CallCard = { card: ended.card, ...(ended.outcome === 'declined' ? { declined: true as const } : {}), plan: given.steps.map((step) => ({ code: step.code, fn: step.function })) }
      return { content: [{ type: 'text', text: ended.words }], details, ...(ended.outcome === 'allowed' ? {} : { isError: true }) }
    }
  }
}
