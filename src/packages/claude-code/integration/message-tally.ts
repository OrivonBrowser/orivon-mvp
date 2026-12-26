// What the messages of one answer used, as far as the program has said. A message's count is final when its `message_delta` arrives; until then
// what the program has printed of it is a snapshot that falls short, so the output of a message that has not ended is the larger of that snapshot and
// the bytes of it that were seen. A token is at least a byte of text, so the bytes are an upper bound on the tokens, and a count the budget reads
// is never lower than what was written. The bytes are counted as the program streams them and again as it prints each block whole.
import type { ModelUsage } from '../../../standards/llm/model-types.js'
import { laterUsage } from './cli-events.js'
import type { MessageUsage } from './cli-events.js'
import { STREAM_BYTES_PER_TOKEN } from './limits.js'

const whole = (count: number): number => Math.min(1_000_000_000, Math.max(0, Math.round(count)))

export class MessageTally {
  private readonly usageOf = new Map<string, MessageUsage>()
  private readonly ended = new Set<string>()
  private readonly streamedBytes = new Map<string, number>()
  private readonly printedBytes = new Map<string, number>()
  private readonly thoughtTokens = new Map<string, number>()

  get size (): number {
    return this.usageOf.size
  }

  /** The count of a message at its start, which holds every token the model reads for it, or a snapshot the program printed of it. */
  snapshot (id: string, usage: MessageUsage): void {
    this.usageOf.set(id, laterUsage(this.usageOf.get(id), usage))
  }

  /** The count of a message when its stream ends: nothing is added to it after. */
  end (id: string, usage: MessageUsage): void {
    this.snapshot(id, usage)
    this.ended.add(id)
  }

  /** Bytes the program streamed of a message. */
  stream (id: string, bytes: number): void {
    this.streamedBytes.set(id, (this.streamedBytes.get(id) ?? 0) + bytes)
  }

  /** Tokens of thinking a message was said to have done, with no words to count. */
  think (id: string, tokens: number): void {
    this.thoughtTokens.set(id, (this.thoughtTokens.get(id) ?? 0) + tokens)
  }

  private thought (id: string): number {
    return this.thoughtTokens.get(id) ?? 0
  }

  /** Bytes of the blocks the program printed whole of a message, one print for each block. */
  print (id: string, bytes: number): void {
    this.printedBytes.set(id, (this.printedBytes.get(id) ?? 0) + bytes)
  }

  /** The bytes of a message seen, whichever way they came: an upper bound on the tokens it wrote. */
  seen (id: string): number {
    return Math.max(this.streamedBytes.get(id) ?? 0, this.printedBytes.get(id) ?? 0)
  }

  /** What the answer has written so far, for deciding where to cut it: a message that ended by its count, one under way by its bytes at `STREAM_BYTES_PER_TOKEN` to a token. */
  estimate (): number {
    let tokens = 0
    for (const [id, usage] of this.usageOf) tokens += this.ended.has(id) ? usage.output : Math.ceil(this.seen(id) / STREAM_BYTES_PER_TOKEN) + this.thought(id)
    return tokens
  }

  /** What the answer is sure to have used so far, never more than it turns out to have used: each message's input, and its output as its last snapshot or its end gave it, with no bytes of it counted. */
  known (): ModelUsage {
    let input = 0
    let output = 0
    let cached = 0
    for (const usage of this.usageOf.values()) {
      input += usage.input
      output += usage.output
      cached += usage.cached
    }
    return { inputTokens: whole(input), outputTokens: whole(output), ...(cached > 0 ? { cachedInputTokens: whole(cached) } : {}) }
  }

  /**
   * What the answer used: the final count of each message that ended, and for each other message the input it read and an output no lower than its snapshot
   * and its bytes seen. `floor` is the bytes of the output of `current` that something else saw (the calls it made), counted when it is higher.
   */
  total (current = '', floor = 0): ModelUsage {
    let input = 0
    let output = 0
    let cached = 0
    for (const [id, usage] of this.usageOf) {
      input += usage.input
      cached += usage.cached
      output += this.ended.has(id) ? usage.output : Math.max(usage.output, this.seen(id) + this.thought(id), id === current ? floor : 0)
    }
    return { inputTokens: whole(input), outputTokens: whole(output), ...(cached > 0 ? { cachedInputTokens: whole(cached) } : {}) }
  }
}

/** The usage of a turn that printed no message, from the program's own total for it. */
export function usageOfResult (usage: MessageUsage): ModelUsage {
  return { inputTokens: whole(usage.input), outputTokens: whole(usage.output), ...(usage.cached > 0 ? { cachedInputTokens: whole(usage.cached) } : {}) }
}
