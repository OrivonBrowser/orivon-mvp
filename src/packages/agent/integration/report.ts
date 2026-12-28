// What the agent says of itself to a bug report (`orivonIntegration.report`): counts only as facts, and, as the detail the person may tick, its last task in
// words. The browser keeps the last statement, quotes the detail line by line and takes out keys and the home folder; nothing here holds a word of a file.
import { AGENT_MODES } from '../../../contracts/index.js'
import type { ReportFact } from '../../../contracts/index.js'
import { MODE_WORDS } from '../../../standards/agent-modes.js'
import type { TaskCounts } from './bounds.js'
import type { BuildCounts } from './build/counts.js'
import type { CodeCounts } from './codes/counts.js'
import { MAX_INCLUDED_TASK_BYTES, cutChars } from './last-task.js'
import type { LastTask, LastTaskCall } from './last-task.js'
import type { WorkspaceCounts } from './workspace/store.js'

export interface UsageCounts {
  readonly conversations: number
  readonly bytes: number
  readonly tasks: TaskCounts
  /** Absent until the workspace has been read. */
  readonly workspace?: WorkspaceCounts
  readonly builds?: BuildCounts
  readonly codes?: CodeCounts
}

/** The most facts a statement holds (`OrivonIntegrationHost.report`): what is over is left out, never the whole statement. */
const MAX_FACTS = 128

const dashed = (name: string): string => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`).replace(/_/g, '-').toLowerCase()

/** The counts as facts: the totals always, and every other count only when it is more than nothing, so the list stays within its bound. */
export function factsOf (usage: UsageCounts): Readonly<Record<string, ReportFact>> {
  const facts = new Map<string, number>([['conversations', usage.conversations], ['storage-bytes', usage.bytes]])
  const add = (key: string, value: number): void => { if (value > 0) facts.set(key, value) }
  const { failures, ...tasks } = usage.tasks
  for (const [field, value] of Object.entries(tasks)) add(`tasks.${dashed(field)}`, value as number)
  for (const [end, value] of Object.entries(failures ?? {})) add(`tasks.failed.${dashed(end)}`, value as number)
  if (usage.workspace !== undefined) {
    const { calls, ...held } = usage.workspace
    for (const [field, value] of Object.entries(held)) add(`workspace.${dashed(field)}`, value as number)
    for (const [tool, counted] of Object.entries(calls)) { add(`workspace.${dashed(tool)}.ok`, counted.ok); add(`workspace.${dashed(tool)}.error`, counted.error) }
  }
  for (const [ending, value] of Object.entries(usage.builds?.endings ?? {})) add(`builds.${dashed(ending)}`, value as number)
  for (const [template, value] of Object.entries(usage.builds?.templates ?? {})) add(`sites.${dashed(template)}`, value as number)
  for (const [outcome, value] of Object.entries(usage.codes?.plans ?? {})) add(`plans.${dashed(outcome)}`, value)
  for (const [code, counted] of Object.entries(usage.codes?.calls ?? {})) {
    for (const [outcome, value] of Object.entries(counted)) add(`calls.${dashed(code.toLowerCase())}.${dashed(outcome)}`, value)
  }
  return Object.fromEntries([...facts].slice(0, MAX_FACTS))
}

const ENDED: Readonly<Record<LastTask['state'], string>> = {
  running: 'still running', paused: 'paused', done: 'done', stopped: 'stopped', 'step-limit': 'stopped at the step limit', 'token-limit': 'stopped at the token limit', failed: 'failed'
}
const CALL_WORDS: Readonly<Record<LastTaskCall['outcome'], string>> = { ok: 'ok', error: 'failed', pending: 'not finished', declined: 'declined' }

/** The requests of the task by the mode each ran in, in the person's words for the mode, or nothing when the agent was not told. */
function modeLine (task: LastTask): string[] {
  const parts = AGENT_MODES.flatMap((mode) => task.modes?.[mode] === undefined ? [] : [`${MODE_WORDS[mode].label} ${String(task.modes[mode])}`])
  return parts.length === 0 ? [] : [`Requests by mode: ${parts.join(', ')}.`]
}

function render (task: LastTask, cap: number): string {
  // A label is a tool's name, which the model wrote when it named no tool of the agent's: it is one line.
  const steps = task.steps.map((step, index) => `${String(index + 1)}. ${String(step.tokens)} tokens; ${step.calls.length === 0 ? 'no calls' : step.calls.map((call) => `${call.label.replace(/\s+/g, ' ')}: ${CALL_WORDS[call.outcome]}`).join('; ')}`)
  return [
    `The task ${task.state === 'running' || task.state === 'paused' ? 'was' : 'ended'}: ${ENDED[task.state]}, ${String(task.tokens)} tokens in ${String(task.steps.length)} ${task.steps.length === 1 ? 'step' : 'steps'}.`,
    ...modeLine(task),
    'You asked:',
    cutChars(task.message, cap),
    'The agent answered:',
    task.answer === null ? '(no answer)' : cutChars(task.answer, cap),
    ...steps.length === 0 ? [] : ['Steps:', ...steps]
  ].join('\n')
}

const encoder = new TextEncoder()

/** The task in words, within the bound of a detail: the words are cut harder until it fits. */
export function taskDetail (task: LastTask): string {
  for (const cap of [Number.MAX_SAFE_INTEGER, 800, 500, 250, 100, 0]) {
    const text = render(task, cap)
    if (encoder.encode(text).length <= MAX_INCLUDED_TASK_BYTES) return text
  }
  return render({ ...task, steps: [] }, 0)
}
