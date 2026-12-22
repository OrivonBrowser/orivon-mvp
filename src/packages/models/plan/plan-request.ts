// What the ChatGPT plan's route takes of a Responses request, and nothing else. The library builds a request for the service OpenAI sells by the
// request; this is the last word on what leaves for the plan: the fields the route rejects are removed, nothing is stored, the answer streams, a
// conversation is never continued by a response id, and the instructions go where the route allows them (never as a `system` item). Plain
// TypeScript; the library bridge hands it the request body just before it is sent.

/** The fields the route rejects, and the ones it names as capabilities it does not serve. Sending any is a request the service refuses. */
export const REJECTED_FIELDS = [
  'background', 'conversation', 'max_output_tokens', 'max_tool_calls', 'metadata', 'moderation', 'multi_agent', 'prompt',
  'prompt_cache_options', 'prompt_cache_retention', 'safety_identifier', 'service_tier', 'temperature', 'top_logprobs', 'top_p', 'truncation', 'user',
  'previous_response_id'
] as const

type Body = Record<string, unknown>

const isRecord = (value: unknown): value is Body => typeof value === 'object' && value !== null && !Array.isArray(value)

function textOf (content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.map((part) => isRecord(part) && typeof part['text'] === 'string' ? part['text'] : '').join('')
}

const isSystemItem = (item: unknown): item is Body => isRecord(item) && item['role'] === 'system' && (item['type'] === undefined || item['type'] === 'message')

/**
 * The body the plan's route is sent. The instructions of a `system` item (the library writes one for a model that is not a reasoning model) are
 * joined, in order, with any `instructions` the body has, and the item is dropped.
 */
export function planRequestBody (body: unknown): unknown {
  if (!isRecord(body)) return body
  const sent: Body = { ...body }
  for (const field of REJECTED_FIELDS) delete sent[field]
  sent['store'] = false
  sent['stream'] = true
  if (Array.isArray(sent['input'])) {
    const items = sent['input'] as unknown[]
    const system = items.filter(isSystemItem).map((item) => textOf(item['content'])).filter((text) => text !== '')
    if (system.length > 0 || items.some(isSystemItem)) {
      const given = typeof sent['instructions'] === 'string' && sent['instructions'] !== '' ? [sent['instructions']] : []
      const instructions = [...given, ...system].join('\n\n')
      if (instructions !== '') sent['instructions'] = instructions
      sent['input'] = items.filter((item) => !isSystemItem(item))
    }
  }
  return sent
}
