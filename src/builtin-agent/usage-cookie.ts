// The counts the hidden page leaves for a bug report, in a cookie of its own session: how many conversations and bytes it keeps, how its tasks ended, and
// how many steps and tokens they took. Counts only, never words. The page writes the cookie and the browser reads it, so both ends read this one form.
import type { TaskCounts } from './bounds.js'

export const USAGE_COOKIE = 'orivon-agent-usage'

export interface UsageCounts {
  readonly conversations: number
  readonly bytes: number
  /** Absent in a cookie written before the agent kept tasks. */
  readonly tasks?: TaskCounts
}

const TASK_FIELDS = ['done', 'stopped', 'paused', 'stepLimit', 'tokenLimit', 'failed', 'running', 'steps', 'tokens'] as const

/** `conversations:bytes:done,stopped,paused,stepLimit,tokenLimit,failed,running,steps,tokens`. */
export const usageValue = (usage: UsageCounts & { readonly tasks: TaskCounts }): string =>
  `${String(usage.conversations)}:${String(usage.bytes)}:${TASK_FIELDS.map((field) => String(usage.tasks[field])).join(',')}`

/** The counts a cookie value states, or null for any other value: the page wrote it, so it is read as untrusted text. */
export function parseUsage (value: string): UsageCounts | null {
  const match = /^(\d{1,9}):(\d{1,12})(?::(\d{1,12}(?:,\d{1,12}){8}))?$/.exec(value)
  if (match === null) return null
  const base = { conversations: Number(match[1]), bytes: Number(match[2]) }
  if (match[3] === undefined) return base
  const numbers = match[3].split(',').map(Number)
  return { ...base, tasks: Object.fromEntries(TASK_FIELDS.map((field, index) => [field, numbers[index] ?? 0])) as unknown as TaskCounts }
}
