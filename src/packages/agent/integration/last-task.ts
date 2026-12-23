// The agent's most recent task, in the form a person may choose to put in a bug report: what they asked, what the agent answered, how the task ended and each
// step as its tokens and the calls it made (code, function and how each ended). Never the words the agent wrote between steps nor what a tool answered.
import { CALL_ENDS } from './bounds.js'
import type { CallEnd, StoredConversation, StoredTask, TaskState } from './bounds.js'
import { callLabel } from './codes/names.js'
import { modeCountsOf } from './modes.js'
import type { ModeCounts } from './modes.js'

/** The most the part of a report that holds a task may be, in bytes: what the agent says of itself, and the text the form shows and sends. */
export const MAX_INCLUDED_TASK_BYTES = 4096
export interface LastTaskCall {
  /** The code and the function of a call of a code (`IPFS_0_2 get`), or the name of the agent's own tool (`read_file`, `plan`). */
  readonly label: string
  readonly outcome: CallEnd
}

export interface LastTaskStep {
  readonly tokens: number
  readonly calls: readonly LastTaskCall[]
}

export interface LastTask {
  readonly state: TaskState
  readonly message: string
  /** The agent's last words for the task, or null while there are none. */
  readonly answer: string | null
  readonly tokens: number
  readonly steps: readonly LastTaskStep[]
  /** How many of the task's requests to the model ran in each mode the person had put the agent in; absent when the agent was not told. Counts only. */
  readonly modes?: ModeCounts
}

const STATES: readonly string[] = ['running', 'paused', 'done', 'stopped', 'step-limit', 'token-limit', 'failed']
const LABEL_CHARS = 48

const encoder = new TextEncoder()
const bytesOf = (text: string): number => encoder.encode(text).length
/** The longest start of a word a cut drops with it; a longer run is a blob of text, not a word, and is cut where it falls. */
const MAX_DROPPED_WORD = 160
const isSpace = (char: string | undefined): boolean => char === undefined || /\s/u.test(char)

/**
 * `text` cut to `limit` characters with `...`. A word that the cut falls inside goes whole, so the start of a key or of the person's home folder never
 * rides on the cut, where nothing that knows the whole word can redact it.
 */
export const cutChars = (text: string, limit: number): string => {
  const chars = [...text]
  if (chars.length <= limit) return text
  const kept = chars.slice(0, Math.max(0, limit - 3))
  let end = kept.length
  if (!isSpace(chars[end])) {
    let start = end
    while (start > 0 && !isSpace(kept[start - 1])) start -= 1
    if (end - start <= MAX_DROPPED_WORD) end = start
  }
  const head = kept.slice(0, end).join('')
  return `${end === kept.length ? head : head.trimEnd()}...`
}
const count = (value: unknown): number => typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0

/** How hard `lastTaskOf` cuts to fit the bound: tried in turn until the task fits, the last being nothing of the words. */
const CUTS: ReadonlyArray<{ readonly text: number, readonly steps: number, readonly calls: number }> = [
  { text: 1200, steps: 10, calls: 4 }, { text: 800, steps: 10, calls: 4 }, { text: 500, steps: 8, calls: 3 }, { text: 250, steps: 6, calls: 2 }, { text: 100, steps: 4, calls: 2 }, { text: 0, steps: 2, calls: 1 }, { text: 0, steps: 0, calls: 0 }
]

function build (found: StoredTask, message: string, answer: string | null, cut: (typeof CUTS)[number]): LastTask {
  const modes = modeCountsOf(found.modes)
  return {
    state: found.state,
    message: cutChars(message, cut.text),
    answer: answer === null ? null : cutChars(answer, cut.text),
    tokens: found.tokens,
    ...(modes === undefined ? {} : { modes }),
    steps: found.steps.flatMap((step) => step.kind === 'model' ? [{ tokens: step.tokens, calls: step.calls.slice(0, cut.calls).map((call) => ({ label: cutChars(callLabel(call.name), LABEL_CHARS), outcome: call.outcome })) }] : []).slice(0, cut.steps)
  }
}

/** The task that started last among the conversations, or null when none has run one. Cut to `MAX_INCLUDED_TASK_BYTES` as JSON. */
export function lastTaskOf (conversations: readonly StoredConversation[]): LastTask | null {
  let found: { readonly task: StoredTask, readonly conversation: StoredConversation } | undefined
  for (const conversation of conversations) {
    for (const task of conversation.tasks ?? []) {
      if (found === undefined || task.startedAt >= found.task.startedAt) found = { task, conversation }
    }
  }
  if (found === undefined) return null
  const { task, conversation } = found
  const message = conversation.messages[task.after]?.text ?? ''
  const next = conversation.messages[task.after + 1]
  const answer = next?.role === 'assistant' ? next.text : null
  for (const cut of CUTS) {
    const made = build(task, message, answer, cut)
    if (bytesOf(JSON.stringify(made)) <= MAX_INCLUDED_TASK_BYTES) return made
  }
  return build(task, '', null, { text: 0, steps: 0, calls: 0 })
}
