// What the built-in agent keeps, and how much. Pure: the store and the pages both read these, and the tests drive them without a browser.
import { BUDGET_REASON } from '../../../contracts/index.js'
import type { ModeCounts } from './modes.js'

/** Conversations kept; the oldest go first when a new one would pass it. */
export const MAX_CONVERSATIONS = 40
/** Bytes kept in all, counted by `conversationBytes` (the texts and titles, not the engine's own overhead). */
export const MAX_STORED_BYTES = 4 * 1024 * 1024
/** A conversation that reaches this stops taking messages; the person starts another. */
export const MAX_CONVERSATION_BYTES = 256 * 1024
/** One message the person types. */
export const MAX_MESSAGE_CHARS = 8000
/** The words of one step kept; a longer stream of words is cut. The arguments of a tool call are not words and are not counted. */
export const MAX_ANSWER_CHARS = 32_000
export const MAX_TITLE_CHARS = 60
/**
 * Tokens the model may spend on one step: what it thinks, the words it writes and the arguments of its calls, so room for a step that thinks and then
 * writes a whole file (provisional: a recorded site build settles it).
 */
export const MAX_OUTPUT_TOKENS = 32_000

const MESSAGE_OVERHEAD_BYTES = 32
const TASK_OVERHEAD_BYTES = 64
const STEP_OVERHEAD_BYTES = 32
/** The most a task's counts per mode take as JSON: four short names and a count each. */
const MODES_BYTES = 128

/** How a task stands: `running` and `paused` are open; every other state is how it ended. */
export type TaskState = 'running' | 'paused' | 'done' | 'stopped' | 'step-limit' | 'token-limit' | 'failed'

export const isOpen = (state: TaskState): boolean => state === 'running' || state === 'paused'

/** Tasks a conversation keeps, newest; the oldest go first. */
export const MAX_TASKS_KEPT = 12
/** What a step keeps of the words the model or the person wrote in it. */
export const MAX_STEP_TEXT_CHARS = 1000
/**
 * What a step keeps of the reasoning the model gave before its words and calls, and the most the loop holds of it while the step is read: a few paragraphs, to
 * read how the step began, not the whole of it. Twenty steps at the most add 40 KB to a task's record, which leaves the conversation's cap its room for messages
 * (provisional: a recorded long task settles it).
 */
export const MAX_STEP_THINKING_CHARS = 2000
/** What a step keeps of what a tool answered, to show the person; the model reads more (untrusted.ts). */
export const MAX_CALL_SUMMARY_CHARS = 300
/** The newest steps of a task that keep their words and their reasoning. An older step keeps its calls' names, how each ended and its tokens, so a record of any length stays within about 150 KiB, or 190 KiB when every step also keeps its longest reasoning. */
export const MAX_WORDED_STEPS = 20

/** One call of a plan: the code and the function, and no word of the reason the model gave. */
export interface StoredPlanStep {
  readonly code: string
  readonly fn: string
}

/** The codes the browser gives a call it refuses or that fails (contracts/errors.ts), the only words a failed task keeps of why a call to the model ended it. */
const ERROR_CODES = ['denied', 'revoked', 'unreachable', 'timeout', 'reset', 'closed', 'limit', 'invalid', 'notFound', 'exists', 'internal', 'unavailable'] as const
/**
 * How a call to the model ended a failed task: the browser's code for it, or `budget` for the `limit` that is the day's budget being spent
 * (`BUDGET_REASON`), which every other `limit` is told apart from. Never a word a provider or a person wrote.
 */
export const FAILURE_ENDS = [...ERROR_CODES, BUDGET_REASON] as const
export type FailureEnd = typeof FAILURE_ENDS[number]
export const isFailureEnd = (value: unknown): value is FailureEnd => typeof value === 'string' && (FAILURE_ENDS as readonly string[]).includes(value)

/** How a call stands in a task's record: `pending` until the tool has answered, `error` when it failed, `declined` when the person said no to it. */
export const CALL_ENDS = ['pending', 'ok', 'error', 'declined'] as const
export type CallEnd = typeof CALL_ENDS[number]

export interface StoredCall {
  readonly id: string
  readonly name: string
  readonly outcome: CallEnd
  readonly summary: string
  /** The calls a plan tool call declared, for the record of the task. */
  readonly plan?: readonly StoredPlanStep[]
}

/**
 * One entry of a task: a request to the model, the reasoning it gave and the tool calls it asked for (`thinking` is absent when it gave none; `thoughtUnshared` is
 * present when the model thought but its connection did not share the words, and never beside `thinking`), words the person added while the task ran, or a restore
 * of the workspace.
 */
export type StoredStep =
  | { readonly kind: 'model', readonly text: string, readonly calls: readonly StoredCall[], readonly tokens: number, readonly thinking?: string, readonly thoughtUnshared?: true }
  | { readonly kind: 'steer', readonly text: string }
  /** The person put the agent's workspace back to an earlier checkpoint, and `text` says to which. */
  | { readonly kind: 'restore', readonly text: string }

export interface StoredTask {
  readonly id: string
  /** The index, among the conversation's messages, of the one that started the task. */
  readonly after: number
  readonly state: TaskState
  readonly startedAt: number
  /** Tokens its requests used, from the usage the model reported. */
  readonly tokens: number
  readonly steps: readonly StoredStep[]
  /** How many of the first steps no longer hold their words: each keeps its calls' names, how they ended and its tokens (`compactTask`). */
  readonly compacted?: number
  /** The agent was closed, or the browser ended, while the task was open: it was never resumed. */
  readonly interrupted?: true
  /** How the call to the model that ended a failed task ended it: `limit` is every limit but the budget's, which is `budget`. */
  readonly error?: FailureEnd
  /** The model stopped its last step at its output limit, so the task ended with that step unfinished. */
  readonly cut?: true
  /** How many of its requests to the model ran in each mode the person had put the agent in (`modes.ts`): counts only, absent when it was not told. */
  readonly modes?: ModeCounts
}

/** How many failed tasks each way of ending (`FAILURE_ENDS`) accounts for; a way no task ended is 0. */
export type FailureCounts = Readonly<Record<FailureEnd, number>>

export const NO_FAILURES: FailureCounts = Object.fromEntries(FAILURE_ENDS.map((end) => [end, 0])) as unknown as FailureCounts

export interface TaskCounts {
  readonly done: number
  readonly stopped: number
  readonly paused: number
  readonly stepLimit: number
  readonly tokenLimit: number
  readonly failed: number
  readonly running: number
  /** Model steps and tokens, over every task kept. */
  readonly steps: number
  readonly tokens: number
  /** The `failed` ones by how the call to the model ended each; absent where only the totals were read. */
  readonly failures?: FailureCounts
}

export const NO_TASKS: TaskCounts = { done: 0, stopped: 0, paused: 0, stepLimit: 0, tokenLimit: 0, failed: 0, running: 0, steps: 0, tokens: 0 }

export interface StoredMessage {
  readonly role: 'user' | 'assistant'
  readonly text: string
  /** The answer ended before the model finished: the person pressed Stop, or the stream failed. */
  readonly cut?: true
}

export interface StoredConversation {
  readonly id: string
  readonly title: string
  readonly createdAt: number
  readonly updatedAt: number
  readonly messages: readonly StoredMessage[]
  readonly tasks?: readonly StoredTask[]
}

export interface ConversationSummary {
  readonly id: string
  readonly title: string
  readonly updatedAt: number
  readonly messages: number
}

const encoder = new TextEncoder()
const bytesOf = (text: string): number => encoder.encode(text).length

const stepBytes = (step: StoredStep): number => STEP_OVERHEAD_BYTES + bytesOf(step.text) + (step.kind !== 'model' ? 0 : bytesOf(step.thinking ?? '') + step.calls.reduce((sum, call) => sum + bytesOf(call.id) + bytesOf(call.name) + bytesOf(call.summary) + STEP_OVERHEAD_BYTES + (call.plan ?? []).reduce((each, planned) => each + bytesOf(planned.code) + bytesOf(planned.fn), 0), 0))
const taskBytes = (task: StoredTask): number => TASK_OVERHEAD_BYTES + (task.modes === undefined ? 0 : MODES_BYTES) + bytesOf(task.error ?? '') + task.steps.reduce((sum, step) => sum + stepBytes(step), 0)

export function conversationBytes (conversation: StoredConversation): number {
  return bytesOf(conversation.title) +
    conversation.messages.reduce((sum, message) => sum + bytesOf(message.text) + MESSAGE_OVERHEAD_BYTES, 0) +
    (conversation.tasks ?? []).reduce((sum, task) => sum + taskBytes(task), 0)
}

/** How the tasks of `all` stand and how much they did. Counts only: what a task was asked or answered is never in it. */
export function countTasks (all: readonly StoredConversation[]): TaskCounts {
  const counts = { ...NO_TASKS }
  const failures: Record<FailureEnd, number> = { ...NO_FAILURES }
  for (const task of all.flatMap((conversation) => conversation.tasks ?? [])) {
    switch (task.state) {
      case 'done': counts.done += 1; break
      case 'stopped': counts.stopped += 1; break
      case 'paused': counts.paused += 1; break
      case 'step-limit': counts.stepLimit += 1; break
      case 'token-limit': counts.tokenLimit += 1; break
      case 'failed': counts.failed += 1; failures[isFailureEnd(task.error) ? task.error : 'unavailable'] += 1; break
      case 'running': counts.running += 1; break
    }
    counts.steps += task.steps.filter((step) => step.kind === 'model').length
    counts.tokens += task.tokens
  }
  return { ...counts, failures }
}

/** A step without its words or its reasoning: the calls keep their names and how each ended. */
const bare = (step: StoredStep): StoredStep =>
  step.kind === 'model' ? { kind: 'model', text: '', tokens: step.tokens, calls: step.calls.map((call) => ({ id: '', name: call.name, outcome: call.outcome, summary: '' })) } : { kind: step.kind, text: '' }

/** `task` with every step but the newest `keep` made bare. A step stays bare, so the result is the same however often it is asked for. */
export function compactTask (task: StoredTask, keep: number): StoredTask {
  const done = task.compacted ?? 0
  const upTo = Math.min(task.steps.length, Math.max(done, task.steps.length - keep))
  return upTo <= done ? task : { ...task, compacted: upTo, steps: task.steps.map((step, at) => at >= done && at < upTo ? bare(step) : step) }
}

/** The tasks a conversation keeps after `task` is added or replaces its own record: the newest `MAX_TASKS_KEPT`, the task itself with the words of its newest `MAX_WORDED_STEPS` steps. */
export function withTask (conversation: StoredConversation, task: StoredTask): StoredConversation {
  const kept = conversation.tasks ?? []
  const bounded = compactTask(task, MAX_WORDED_STEPS)
  const tasks = kept.some((each) => each.id === task.id) ? kept.map((each) => each.id === task.id ? bounded : each) : [...kept, bounded].slice(-MAX_TASKS_KEPT)
  return { ...conversation, tasks }
}

export function summaryOf (conversation: StoredConversation): ConversationSummary {
  return { id: conversation.id, title: conversation.title, updatedAt: conversation.updatedAt, messages: conversation.messages.length }
}

/** The title of a conversation that starts with `text`: its first line, cut. */
export function titleOf (text: string): string {
  const line = (text.split('\n').find((each) => each.trim() !== '') ?? '').trim().replace(/\s+/g, ' ')
  return line.length <= MAX_TITLE_CHARS ? line : `${line.slice(0, MAX_TITLE_CHARS - 3)}...`
}

/** Whether another message fits the conversation. */
export const hasRoom = (conversation: StoredConversation): boolean => conversationBytes(conversation) < MAX_CONVERSATION_BYTES

/**
 * `conversation` with room for another message when its tasks are what fills it: the tasks before the newest lose the words of every step, and then the oldest of them
 * are removed one by one. The newest task and the messages are never touched, so a conversation that is still full after this is full of messages.
 */
export function makeRoom (conversation: StoredConversation): StoredConversation {
  const tasks = conversation.tasks ?? []
  if (hasRoom(conversation) || tasks.length < 2) return conversation
  let kept = [...tasks.slice(0, -1).map((task) => compactTask(task, 0)), ...tasks.slice(-1)]
  while (kept.length > 1 && !hasRoom({ ...conversation, tasks: kept })) kept = kept.slice(1)
  return { ...conversation, tasks: kept }
}

export interface Pruned {
  /** The ids to delete, oldest first. */
  readonly drop: readonly string[]
}

/**
 * Which conversations to delete so that the rest fit the caps. The oldest by last change go first; `keep` (the one just written) is
 * never among them, so the person's latest words are never what is lost.
 */
export function pruneToCaps (all: readonly StoredConversation[], keep: string): Pruned {
  const order = [...all].sort((a, b) => a.updatedAt - b.updatedAt || (a.id < b.id ? -1 : 1))
  let count = order.length
  let bytes = order.reduce((sum, conversation) => sum + conversationBytes(conversation), 0)
  const drop: string[] = []
  for (const conversation of order) {
    if (count <= MAX_CONVERSATIONS && bytes <= MAX_STORED_BYTES) break
    if (conversation.id === keep) continue
    drop.push(conversation.id)
    count -= 1
    bytes -= conversationBytes(conversation)
  }
  return { drop }
}
