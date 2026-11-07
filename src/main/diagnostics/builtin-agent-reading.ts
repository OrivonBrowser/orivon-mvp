// What a bug report states of the agent that comes with the browser: counts and bytes, never what is in them.

export interface AgentTaskCounts {
  readonly done: number
  readonly stopped: number
  readonly paused: number
  readonly stepLimit: number
  readonly tokenLimit: number
  readonly failed: number
  readonly running: number
  /** Model steps and tokens, over every task the agent keeps. */
  readonly steps: number
  readonly tokens: number
}

/** The agent that comes with the browser: whether its files are the ones the build pinned, how much it keeps, and how its tasks ended (counts and bytes, never what is in them). */
export interface BuiltInAgentReading {
  /** `matched`: the files hash to the pinned bundle hash; `mismatch`: they do not, so the host refuses them; `absent`: the build carries none. */
  readonly bundle: 'matched' | 'mismatch' | 'absent'
  readonly bundleHash: string | null
  /** Conversations kept, or null while its session has not said (the agent has not run). */
  readonly conversations: number | null
  readonly storageBytes: number | null
  /** The tasks it keeps, by how they ended, with their steps and tokens; null while its session has not said or says nothing of tasks. */
  readonly tasks: AgentTaskCounts | null
}

function taskCountsStated ({ done, stopped, paused, stepLimit, tokenLimit, failed, running, steps, tokens }: AgentTaskCounts): AgentTaskCounts {
  return { done, stopped, paused, stepLimit, tokenLimit, failed, running, steps, tokens }
}

/** The reading restated field by field, so a reader that knows more cannot put it in a report. */
export function builtInStated ({ bundle, bundleHash, conversations, storageBytes, tasks }: BuiltInAgentReading): BuiltInAgentReading {
  return { bundle, bundleHash, conversations, storageBytes, tasks: tasks === null ? null : taskCountsStated(tasks) }
}
