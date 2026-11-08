// The counts the hidden page leaves for a bug report, in a cookie of its own session: how many conversations and bytes it keeps, how its tasks ended, how many
// steps and tokens they took, and what its workspace holds and how its tools were called. Counts only, never words or a path. The page writes the cookie and
// the browser reads it, so both ends read this one form.
import type { TaskCounts } from './bounds.js'
import { CALL_OUTCOMES, PLAN_OUTCOMES, readCounts } from './codes/counts.js'
import type { CodeCounts } from './codes/counts.js'
import { TOOL_CODES } from './codes/uses.js'
import { TOOL_NAMES } from './workspace/store.js'
import type { WorkspaceCounts } from './workspace/store.js'

export const USAGE_COOKIE = 'orivon-agent-usage'

export interface UsageCounts {
  readonly conversations: number
  readonly bytes: number
  /** Absent in a cookie written before the agent kept tasks. */
  readonly tasks?: TaskCounts
  /** Absent in a cookie written before the agent kept a workspace. */
  readonly workspace?: WorkspaceCounts
  /** Absent in a cookie written before the agent called codes. Only written beside the workspace's counts. */
  readonly codes?: CodeCounts
}

const TASK_FIELDS = ['done', 'stopped', 'paused', 'stepLimit', 'tokenLimit', 'failed', 'running', 'steps', 'tokens'] as const
const WORKSPACE_FIELDS = ['files', 'bytes', 'checkpoints', 'restores'] as const

const workspaceNumbers = (workspace: WorkspaceCounts): number[] => [
  ...WORKSPACE_FIELDS.map((field) => workspace[field]),
  ...TOOL_NAMES.flatMap((tool) => [workspace.calls[tool].ok, workspace.calls[tool].error])
]

/**
 * `conversations:bytes:done,stopped,paused,stepLimit,tokenLimit,failed,running,steps,tokens:files,bytes,checkpoints,restores` then, for each tool in
 * `TOOL_NAMES` order, its calls that succeeded and its calls that failed; then `:` and, for each code in `TOOL_CODES` order, its calls that ended in each of
 * `CALL_OUTCOMES`, and last the plans that ended in each of `PLAN_OUTCOMES`.
 */
export function usageValue (usage: UsageCounts & { readonly tasks: TaskCounts }): string {
  const tasks = TASK_FIELDS.map((field) => String(usage.tasks[field])).join(',')
  const base = `${String(usage.conversations)}:${String(usage.bytes)}:${tasks}`
  if (usage.workspace === undefined) return base
  const withWorkspace = `${base}:${workspaceNumbers(usage.workspace).map(String).join(',')}`
  return usage.codes === undefined ? withWorkspace : `${withWorkspace}:${codeNumbers(usage.codes).map(String).join(',')}`
}

const codeNumbers = (codes: CodeCounts): number[] => [
  ...TOOL_CODES.flatMap((code) => CALL_OUTCOMES.map((outcome) => codes.calls[code]?.[outcome] ?? 0)),
  ...PLAN_OUTCOMES.map((outcome) => codes.plans[outcome])
]

const COUNT = '\\d{1,12}'
const list = (length: number): string => `${COUNT}(?:,${COUNT}){${String(length - 1)}}`
const WORKSPACE_LENGTH = WORKSPACE_FIELDS.length + TOOL_NAMES.length * 2
const CODES_LENGTH = TOOL_CODES.length * CALL_OUTCOMES.length + PLAN_OUTCOMES.length
const FORM = new RegExp(`^(\\d{1,9}):(${COUNT})(?::(${list(TASK_FIELDS.length)})(?::(${list(WORKSPACE_LENGTH)})(?::(${list(CODES_LENGTH)}))?)?)?$`)

function workspaceOf (numbers: readonly number[]): WorkspaceCounts {
  const calls = Object.fromEntries(TOOL_NAMES.map((tool, index) => [tool, { ok: numbers[WORKSPACE_FIELDS.length + index * 2] ?? 0, error: numbers[WORKSPACE_FIELDS.length + index * 2 + 1] ?? 0 }]))
  return { files: numbers[0] ?? 0, bytes: numbers[1] ?? 0, checkpoints: numbers[2] ?? 0, restores: numbers[3] ?? 0, calls } as unknown as WorkspaceCounts
}

function codesOf (numbers: readonly number[]): CodeCounts {
  const calls = Object.fromEntries(TOOL_CODES.map((code, at) => [code, Object.fromEntries(CALL_OUTCOMES.map((outcome, index) => [outcome, numbers[at * CALL_OUTCOMES.length + index] ?? 0]))]))
  const plans = Object.fromEntries(PLAN_OUTCOMES.map((outcome, index) => [outcome, numbers[TOOL_CODES.length * CALL_OUTCOMES.length + index] ?? 0]))
  return readCounts({ calls, plans })
}

/** The counts a cookie value states, or null for any other value: the page wrote it, so it is read as untrusted text. */
export function parseUsage (value: string): UsageCounts | null {
  const match = FORM.exec(value)
  if (match === null) return null
  const base = { conversations: Number(match[1]), bytes: Number(match[2]) }
  if (match[3] === undefined) return base
  const numbers = match[3].split(',').map(Number)
  const tasks = Object.fromEntries(TASK_FIELDS.map((field, index) => [field, numbers[index] ?? 0])) as unknown as TaskCounts
  if (match[4] === undefined) return { ...base, tasks }
  const workspace = workspaceOf(match[4].split(',').map(Number))
  return match[5] === undefined ? { ...base, tasks, workspace } : { ...base, tasks, workspace, codes: codesOf(match[5].split(',').map(Number)) }
}
