// How the built-in agent's tasks ended, as a bug report states them: counts and nothing else.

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

/** The task counts, restated field by field: a reader that knows more cannot put it in a report. */
export function taskCountsStated ({ done, stopped, paused, stepLimit, tokenLimit, failed, running, steps, tokens }: AgentTaskCounts): AgentTaskCounts {
  return { done, stopped, paused, stepLimit, tokenLimit, failed, running, steps, tokens }
}
