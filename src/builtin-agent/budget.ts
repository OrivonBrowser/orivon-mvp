// What one task may spend: a number of steps and a number of tokens, both provisional until a recorded site build shows what a task needs. Pure: the task
// runner asks `limitReached` between steps, and the words a limit ends a task with are made here.
import { MAX_OUTPUT_TOKENS } from './bounds.js'
import type { StoredStep } from './bounds.js'
import { callLabel } from './codes/names.js'

/** Requests to the model one task may make: a site is built in tens of steps (provisional). */
export const MAX_TASK_STEPS = 100
/** Tokens, input and output of every request, one task may use: each step carries the transcript so far, so this is a few dozen steps of a full one (provisional). */
export const MAX_TASK_TOKENS = 3_000_000
/** Tool calls the agent takes from one answer of the model; the rest are not made. */
export const MAX_CALLS_PER_STEP = 8

export type LimitHit = 'step-limit' | 'token-limit'

/** The usage items and final value of `respond` carry these; they are what the router meters, so a task's count never differs from the budget's. */
export interface TokenUsage {
  readonly inputTokens: number
  readonly outputTokens: number
}

export const tokensOf = (usage: TokenUsage): number => usage.inputTokens + usage.outputTokens

/** Which limit stops another step after `steps` requests and `tokens` used, or null when one may start. The tokens are named first when both are reached. */
export function limitReached (steps: number, tokens: number): LimitHit | null {
  if (tokens >= MAX_TASK_TOKENS) return 'token-limit'
  return steps >= MAX_TASK_STEPS ? 'step-limit' : null
}

/** The output tokens to ask the model for after `used` tokens: one step's worth, and no more than the task has left. */
export const outputLimit = (used: number): number => Math.max(1, Math.min(MAX_OUTPUT_TOKENS, MAX_TASK_TOKENS - used))

/** The steps `endWords` lists: the last ones, so the words stay short however long the task was. */
const MAX_LISTED_STEPS = 10

const done = (step: Extract<StoredStep, { kind: 'model' }>, number: number): string =>
  step.calls.length === 0 ? `Step ${String(number)}: wrote a reply.` : `Step ${String(number)}: called ${step.calls.map((call) => callLabel(call.name)).join(', ')}.`

/** What the agent tells the person when a task reaches a limit: which one, how far the task got, and what was done. */
export function endWords (limit: LimitHit, steps: readonly StoredStep[], tokens: number): string {
  const model = steps.filter((step): step is Extract<StoredStep, { kind: 'model' }> => step.kind === 'model')
  const taken = `${String(model.length)} ${model.length === 1 ? 'step' : 'steps'}`
  const reached = limit === 'step-limit'
    ? `Stopped at the step limit: one task may take at most ${String(MAX_TASK_STEPS)} steps, and this one had taken ${taken}. It had used ${String(tokens)} tokens.`
    : `Stopped at the token limit: one task may use at most ${String(MAX_TASK_TOKENS)} tokens, and this one had used ${String(tokens)} in ${taken}.`
  const first = Math.max(0, model.length - MAX_LISTED_STEPS)
  const lines = model.slice(first).map((step, index) => done(step, first + index + 1))
  const earlier = first === 0 ? '' : first === 1 ? 'The first step is not listed. ' : `The first ${String(first)} steps are not listed. `
  return `${reached} ${lines.length === 0 ? 'Nothing was done.' : `What was done: ${earlier}${lines.join(' ')}`}`
}
