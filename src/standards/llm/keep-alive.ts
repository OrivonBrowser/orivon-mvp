// What a provider says while its model is at work and nothing the model has made is yet an item the caller can read: a long thought whose words are not
// shared, the arguments of a tool call that are an item only once whole. The router ends a stream that sends nothing for `USE_LIMITS.streamIdleMs`, and a
// model that is producing is not silent, so a usage item (`LLM_0_1` has it carry the tokens used so far) goes out now and then in the quiet. A model that
// produces nothing at all sends nothing, and the router still ends it.
import type { ModelItem, ModelUsage } from './model-types.js'

/**
 * The longest a model that is producing goes without an item before a usage item says so: well under the router's 60 s, so a pause of the route's own does not
 * end the stream. Provisional: a run of the longest think a model takes (`max` effort) settles it.
 */
export const KEEP_ALIVE_MS = 5_000

/** What a route may be given to measure and report the quiet. */
export interface KeepOptions {
  /** The clock the quiet is measured by; the real one when none is given. */
  readonly now?: () => number
  /** Told once for an answer, when the first usage item was sent for being quiet. */
  readonly onKept?: () => void
}

export interface KeepAlive {
  /**
   * The usage item to send now, or undefined when an item went out less than `KEEP_ALIVE_MS` ago. A route asks it only when the model is producing and nothing else
   * would go out. `usage` is what the route is sure the answer has used so far: no count is lower than one sent before in the answer.
   */
  due (usage: ModelUsage): ModelItem | undefined
  /** Notes an item that went out, whatever it is: the quiet is measured from the last. */
  sent (): void
}

const later = (before: number | undefined, after: number | undefined): number | undefined => before === undefined && after === undefined ? undefined : Math.max(before ?? 0, after ?? 0)

/** Of two counts of one answer, the larger of each field. */
function raised (before: ModelUsage, after: ModelUsage): ModelUsage {
  const cached = later(before.cachedInputTokens, after.cachedInputTokens)
  const reasoning = later(before.reasoningTokens, after.reasoningTokens)
  return {
    inputTokens: Math.max(before.inputTokens, after.inputTokens),
    outputTokens: Math.max(before.outputTokens, after.outputTokens),
    ...(cached === undefined ? {} : { cachedInputTokens: cached }),
    ...(reasoning === undefined ? {} : { reasoningTokens: reasoning })
  }
}

/** The state of one answer's quiet, counted from when it is made. */
export function createKeepAlive (options: KeepOptions = {}): KeepAlive {
  const now = options.now ?? Date.now
  let last = now()
  let sentUsage: ModelUsage | undefined
  return {
    sent () { last = now() },
    due (usage) {
      if (now() - last < KEEP_ALIVE_MS) return undefined
      if (sentUsage === undefined) options.onKept?.()
      sentUsage = sentUsage === undefined ? usage : raised(sentUsage, usage)
      return { type: 'usage', usage: sentUsage }
    }
  }
}

/**
 * `reading`, with each item it yields noted in `alive`. Ending the answer ends `reading` too, so whatever it reads (the library's stream of events) is
 * closed as it was without this.
 */
export async function * keepingAlive<Final> (reading: AsyncGenerator<ModelItem, Final>, alive: KeepAlive): AsyncGenerator<ModelItem, Final> {
  try {
    for (;;) {
      const step = await reading.next()
      if (step.done === true) return step.value
      alive.sent()
      yield step.value
    }
  } finally {
    await reading.return(undefined as never)
  }
}
