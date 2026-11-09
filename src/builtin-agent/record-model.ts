// The record of what the built-in agent did, as the panel shows it: for each task of the conversation on show, each request to the AI model with
// its tokens, each call of a code with its function and how it ended, and each plan with the answer the person gave. It is made from the task
// records the agent keeps in its own session and holds no word the person or the model wrote: a record is read the same way for any task.
import { describeFailure } from './answer.js'
import type { StoredCall, StoredConversation, StoredStep, StoredTask, TaskState } from './bounds.js'
import { MAX_TOOL_NAME_CHARS, PLAN_TOOL, callLabel, parseToolName } from './codes/names.js'
import { plural, taskHeading } from './panel-model.js'

export interface RecordCall {
  /** `CODE function: done`, or `Plan of 2 calls: the person allowed it`. */
  readonly text: string
  readonly outcome: StoredCall['outcome']
  /** The words the browser gave for how a call of a code ended, when it was refused or failed; nothing for any other tool. */
  readonly answer: string
  /** The calls a plan declared, each as `CODE function`. */
  readonly plan: readonly string[]
}

export interface RecordStep {
  readonly kind: StoredStep['kind']
  readonly text: string
  readonly calls: readonly RecordCall[]
}

export interface RecordTask {
  readonly id: string
  readonly state: TaskState
  readonly heading: string
  readonly tokens: string
  readonly steps: readonly RecordStep[]
  /** Why the AI model could not go on, when the task failed. */
  readonly ended: string | null
}

const OUTCOME_WORDS: Readonly<Record<StoredCall['outcome'], string>> = { pending: 'running', ok: 'done', error: 'failed' }

function recordCall (call: StoredCall): RecordCall {
  if (call.name === PLAN_TOOL) {
    const plan = (call.plan ?? []).map((each) => `${each.code} ${each.fn}`)
    return { text: `${call.plan === undefined ? 'Plan' : `Plan of ${plural(plan.length, 'call')}`}: ${call.outcome === 'pending' ? 'waiting for your answer' : call.summary}`, outcome: call.outcome, answer: '', plan }
  }
  return {
    text: `${callLabel(call.name).slice(0, MAX_TOOL_NAME_CHARS)}: ${OUTCOME_WORDS[call.outcome]}`,
    outcome: call.outcome,
    // A code's refusal words are the browser's; what any other tool answered may hold the person's files or a page's words.
    answer: parseToolName(call.name) === null ? '' : call.summary,
    plan: []
  }
}

function recordTask (task: StoredTask): RecordTask {
  let number = 0
  const steps = task.steps.map((step): RecordStep => {
    if (step.kind === 'steer') return { kind: 'steer', text: 'You added words to the task', calls: [] }
    if (step.kind === 'restore') return { kind: 'restore', text: 'You put the workspace back to a checkpoint', calls: [] }
    number += 1
    return { kind: 'model', text: `Step ${String(number)}: asked your AI model, ${plural(step.tokens, 'token')}`, calls: step.calls.map(recordCall) }
  })
  return { id: task.id, state: task.state, heading: taskHeading(task), tokens: plural(task.tokens, 'token'), steps, ended: task.state === 'failed' ? describeFailure(task.error ?? '') : null }
}

/** The tasks of `conversation`, newest first. */
export function recordOf (conversation: StoredConversation | null): readonly RecordTask[] {
  return [...(conversation?.tasks ?? [])].reverse().map(recordTask)
}

/** What heads the view: how many tasks it holds. */
export const recordTitle = (tasks: number): string => tasks === 0 ? 'No task yet' : plural(tasks, 'task')
