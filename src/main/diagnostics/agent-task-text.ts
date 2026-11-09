// The text of the AI agent's last task as it joins a bug report the person chose to put it in: marked as included by them, quoted line by line so that nothing
// the person or the agent wrote can pass for the marks, and never more than `MAX_INCLUDED_TASK_BYTES`.
import { MAX_INCLUDED_TASK_BYTES, cutChars } from '../../builtin-agent/last-task.js'
import type { LastTask, LastTaskCall } from '../../builtin-agent/last-task.js'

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

function render (task: LastTask, cap: number): string {
  const steps = task.steps.map((step, index) => `${String(index + 1)}. ${String(step.tokens)} tokens; ${step.calls.length === 0 ? 'no calls' : step.calls.map((call) => `${call.label}: ${CALL_WORDS[call.outcome]}`).join('; ')}`)
  return [
    TASK_BEGIN,
    `The task ${task.state === 'running' || task.state === 'paused' ? 'was' : 'ended'}: ${ENDED[task.state]}, ${String(task.tokens)} tokens in ${String(task.steps.length)} ${task.steps.length === 1 ? 'step' : 'steps'}.`,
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

/** The task as text within the bound: the words are cut harder until it fits, and the marks always stay. */
export function agentTaskText (task: LastTask): string {
  for (const cap of [Number.MAX_SAFE_INTEGER, 800, 500, 250, 100, 0]) {
    const text = render(task, cap)
    if (bytesOf(text) <= MAX_INCLUDED_TASK_BYTES) return text
  }
  return render({ ...task, steps: [] }, 0)
}
