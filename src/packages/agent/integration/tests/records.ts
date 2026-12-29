// Records of tasks for the tests of what the agent keeps: a step at the most the record holds, and a task of a long run of steps.
import { MAX_CALL_SUMMARY_CHARS, MAX_STEP_TEXT_CHARS, MAX_STEP_THINKING_CHARS } from '../bounds.js'
import type { StoredStep, StoredTask } from '../bounds.js'
import { MAX_CALLS_PER_STEP } from '../budget.js'
import { MAX_TOOL_NAME_CHARS } from '../codes/names.js'

/** The length of a long task: what the size of a task's record and of its requests is measured at. A task has no limit of steps, so this is a measuring length and not a bound. */
export const LONG_TASK_STEPS = 100

/** A step of the model with the most words, the most calls, each with the longest name and summary. */
export const worstStep = (n: number): StoredStep => ({
  kind: 'model',
  text: 'w'.repeat(MAX_STEP_TEXT_CHARS),
  tokens: 30_000,
  calls: Array.from({ length: MAX_CALLS_PER_STEP }, (_, call) => ({ id: `${String(n)}-${String(call)}-${'i'.repeat(36)}`, name: 'n'.repeat(MAX_TOOL_NAME_CHARS), outcome: 'ok' as const, summary: 's'.repeat(MAX_CALL_SUMMARY_CHARS) }))
})

/** A long task, every step as large as it can be. */
export const worstTask = (id: string, startedAt = 1, steps = LONG_TASK_STEPS): StoredTask =>
  ({ id, after: 0, state: 'done', startedAt, tokens: steps * 30_000, steps: Array.from({ length: steps }, (_, n) => worstStep(n)) })

/** `worstStep`, which also holds the most reasoning a step keeps. */
export const worstThoughtfulStep = (n: number): StoredStep => {
  const step = worstStep(n)
  return step.kind === 'model' ? { ...step, thinking: 't'.repeat(MAX_STEP_THINKING_CHARS) } : step
}

/** `worstTask`, with the most reasoning in every step. */
export const worstThoughtfulTask = (id: string, startedAt = 1, steps = LONG_TASK_STEPS): StoredTask =>
  ({ ...worstTask(id, startedAt, steps), steps: Array.from({ length: steps }, (_, n) => worstThoughtfulStep(n)) })
