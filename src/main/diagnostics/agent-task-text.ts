// The text of the AI agent's last task as it joins a bug report the person chose to put it in: marked as included by them, redacted and then quoted line by
// line so that nothing the person or the agent wrote can pass for the marks, and never more than `MAX_INCLUDED_TASK_BYTES`.
import { MAX_INCLUDED_TASK_BYTES, cutChars } from '../../packages/agent/integration/last-task.js'
import type { LastTask, LastTaskCall } from '../../packages/agent/integration/last-task.js'
import { AGENT_MODES } from '../../contracts/index.js'
import { MODE_WORDS } from '../agent-floor/modes.js'

export const TASK_BEGIN = '--- AI agent task, included by you ---'
export const TASK_END = '--- end of the AI agent task ---'

const ENDED: Readonly<Record<LastTask['state'], string>> = {
  running: 'still running',
  paused: 'paused',
  done: 'done',
  stopped: 'stopped',
  'step-limit': 'stopped at the step limit',
  'token-limit': 'stopped at the token limit',
  failed: 'failed'
}
const CALL_WORDS: Readonly<Record<LastTaskCall['outcome'], string>> = { ok: 'ok', error: 'failed', pending: 'not finished', declined: 'declined' }

/** The words cut to `cap` characters, each line after a `> ` so none begins like a mark. */
const quoted = (text: string, cap: number): string => cutChars(text, cap).split('\n').map((line) => `> ${line}`).join('\n')

/** A kind of line break other than `\n`: a reader that breaks lines on it would find a line that `quoted` did not prefix. */
const OTHER_BREAKS = /\r\n|[\r\u0085\u2028\u2029\v\f]/g
// eslint-disable-next-line no-control-regex
const CONTROLS = /[\u0000-\u0008\u000e-\u001f\u007f-\u009f]/g

/** The words with every kind of line break read as `\n` and no other control character left (a tab stays), so the lines `quoted` sees are the lines any reader sees. */
export const plainLines = (text: string): string => text.replace(OTHER_BREAKS, '\n').replace(CONTROLS, '')

/** The task as it is written: the words as plain lines and through `redact`, which sees them whole, before any cut can leave the start of a key or a path in them. */
function prepared (task: LastTask, redact: (text: string) => string): LastTask {
  return {
    ...task,
    message: redact(plainLines(task.message)),
    answer: task.answer === null ? null : redact(plainLines(task.answer)),
    // A label is a tool's name, which the model wrote when it named no tool of the agent's: it sits on a step's line, unquoted, so it is one line.
    steps: task.steps.map((step) => ({ ...step, calls: step.calls.map((call) => ({ ...call, label: redact(plainLines(call.label).replace(/\n/g, ' ')) })) }))
  }
}

/** The requests of the task by the mode each ran in, in the person's words for the mode: `Requests by mode: Manual 2, Plan 1.`, or nothing when the agent was not told. */
function modeLine (task: LastTask): string[] {
  const parts = AGENT_MODES.flatMap((mode) => task.modes?.[mode] === undefined ? [] : [`${MODE_WORDS[mode].label} ${String(task.modes[mode])}`])
  return parts.length === 0 ? [] : [`Requests by mode: ${parts.join(', ')}.`]
}

function render (task: LastTask, cap: number): string {
  const steps = task.steps.map((step, index) => `${String(index + 1)}. ${String(step.tokens)} tokens; ${step.calls.length === 0 ? 'no calls' : step.calls.map((call) => `${call.label}: ${CALL_WORDS[call.outcome]}`).join('; ')}`)
  return [
    TASK_BEGIN,
    `The task ${task.state === 'running' || task.state === 'paused' ? 'was' : 'ended'}: ${ENDED[task.state]}, ${String(task.tokens)} tokens in ${String(task.steps.length)} ${task.steps.length === 1 ? 'step' : 'steps'}.`,
    ...modeLine(task),
    'You asked:',
    quoted(task.message, cap),
    'The agent answered:',
    task.answer === null ? '(no answer)' : quoted(task.answer, cap),
    ...steps.length === 0 ? [] : ['Steps:', ...steps],
    TASK_END
  ].join('\n')
}

const encoder = new TextEncoder()
const bytesOf = (text: string): number => encoder.encode(text).length

/**
 * The task as text within the bound: the words are redacted by `redact` and then cut harder until it fits, and the marks always stay. The report's own
 * redaction is passed, because a key or a home folder in the words must be taken out before a cut can divide it.
 */
export function agentTaskText (task: LastTask, redact: (text: string) => string = (text) => text): string {
  const written = prepared(task, redact)
  for (const cap of [Number.MAX_SAFE_INTEGER, 800, 500, 250, 100, 0]) {
    const text = render(written, cap)
    if (bytesOf(text) <= MAX_INCLUDED_TASK_BYTES) return text
  }
  return render({ ...written, steps: [] }, 0)
}
