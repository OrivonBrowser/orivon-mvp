// What the agent counts, and the one bound it keeps on a step. A task has no limit of its own: it runs until it ends, the person stops it or the
// browser refuses a call, and the daily limit on the person's AI model, if they set one, is the browser's to enforce (`../../../broker/capabilities/use.ts`).
// The task's steps and tokens are counted for its record and the report, never as a stopping condition.

/** Tool calls the agent takes from one answer of the model; the rest are not made. */
export const MAX_CALLS_PER_STEP = 8

/** The usage items and final value of `respond` carry these; they are what the router meters, so a task's count never differs from the budget's. */
export interface TokenUsage {
  readonly inputTokens: number
  readonly outputTokens: number
}

export const tokensOf = (usage: TokenUsage): number => usage.inputTokens + usage.outputTokens
