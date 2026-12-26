// What an answer is counted as when its service sent no count of its own. The library starts each message at nothing and changes it only when the server
// says, so a count of nothing for a finished answer is no report, and passing it on would leave a daily budget that never fills.
import { inputWeight } from '../../../standards/meter.js'
import { createOfficialRegistry } from '../../../standards/official/index.js'
import type { ModelUsage } from '../../../standards/llm/model-types.js'

/** `usage`, or, when it counts nothing, the most the call can have used: the request as the meter weighs it, and a token for each byte received. */
export function countedUsage (usage: ModelUsage, request: unknown, received: number): ModelUsage {
  if (usage.inputTokens > 0 || usage.outputTokens > 0) return usage
  const blob = createOfficialRegistry().meterOf('LLM_0_1', 'respond')?.input?.perBlob ?? 0
  return { inputTokens: inputWeight(request, blob), outputTokens: received }
}
