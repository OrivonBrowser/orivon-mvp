// The output limit of a call to the ChatGPT plan, kept on the stream because the route takes none (`plan-request.ts` removes `max_output_tokens`). The
// provider hands each item to the cut as it comes; the cut passes it, shortens it where the limit falls, or drops it, and says when the stream is over.
import { inputWeight } from '../../../standards/meter.js'
import { createOfficialRegistry } from '../../../standards/official/index.js'
import type { ModelItem, ModelUsage } from '../../../standards/llm/model-types.js'
import { PLAN_ADDED_TOKENS } from './plan-connection.js'

/**
 * How many bytes of output one token is taken to be. A token of any model covers at least one byte, and about four of English; three leaves a stream
 * that is cut a little short of the limit for prose and close to it for code and for languages with a byte count to the letter.
 */
export const BYTES_PER_OUTPUT_TOKEN = 3
const MOST_TOKENS = 1_000_000_000
/** What a call that was cut counts for the reasoning a model of the plan writes and never streams, which no byte received shows. Provisional. */
export const PLAN_HIDDEN_TOKENS = 2048

const encoder = new TextEncoder()
const bytesOf = (text: string): number => encoder.encode(text).byteLength

/** The longest start of `text` that is at most `bytes` long and ends between two characters. */
function prefixWithin (text: string, bytes: number): string {
  let taken = 0
  let end = 0
  for (const letter of text) {
    taken += bytesOf(letter)
    if (taken > bytes) break
    end += letter.length
  }
  return text.slice(0, end)
}

export interface OutputCut {
  /** What of `item` the caller may have: the item, its start when the limit falls in it, or nothing. A usage item is never held back. */
  admit (item: ModelItem): ModelItem | undefined
  /** Whether the limit has been met and the stream is to end. */
  readonly reached: boolean
  /** The bytes of text, reasoning and tool calls (name and arguments) the service sent, those the cut passed and those it shortened or dropped. */
  readonly received: number
}

/** A cut at `limit` tokens of output. An item that fits whole is passed even when it takes the last of the limit: the stream ends at the item after it. */
export function createOutputCut (limit: number): OutputCut {
  const allowed = limit * BYTES_PER_OUTPUT_TOKEN
  let used = 0
  let received = 0
  let reached = false
  return {
    get reached () { return reached },
    get received () { return received },
    admit (item) {
      if (item.type === 'usage') return item
      const text = item.type === 'toolCall' ? `${item.name ?? ''}${item.arguments ?? ''}` : item.text ?? ''
      const size = bytesOf(text)
      received += size
      if (size <= allowed - used) {
        used += size
        return item
      }
      reached = true
      if (item.type === 'toolCall') return undefined
      const start = prefixWithin(text, allowed - used)
      used = allowed
      return start === '' ? undefined : { ...item, text: start }
    }
  }
}

/**
 * What a call that was cut is recorded as using. The route reports no usage for a stream that is not read to its end, so it is counted as the router counts
 * a call that ends with no report: the request as input with what the route adds, and as output the limit, or the bytes the service sent when they are more.
 * A token of any model covers at least one byte, so the bytes received, those the cut dropped included, are an upper bound on the tokens the service wrote
 * for them, whatever the model; where the stream is cut (`BYTES_PER_OUTPUT_TOKEN`) is a choice about the answer, and this count is not. Reasoning that is not
 * streamed is in none of those bytes and may come before the first of them, so `PLAN_HIDDEN_TOKENS` is added for it.
 */
export function cutUsage (request: unknown, limit: number, received: number): ModelUsage {
  const blob = createOfficialRegistry().meterOf('LLM_0_1', 'respond')?.input?.perBlob ?? MOST_TOKENS
  return { inputTokens: Math.min(MOST_TOKENS, inputWeight(request, blob) + PLAN_ADDED_TOKENS), outputTokens: Math.min(MOST_TOKENS, Math.max(limit, received) + PLAN_HIDDEN_TOKENS) }
}
