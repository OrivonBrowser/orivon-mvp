import { describe, expect, it } from 'vitest'
import { REJECTED_FIELDS, planRequestBody } from '../plan-request.js'

const everything = (): Record<string, unknown> => ({
  model: 'gpt-5.5',
  input: [{ role: 'system', content: 'Be brief.' }, { role: 'user', content: [{ type: 'input_text', text: 'Hello' }] }],
  stream: false,
  store: true,
  tools: [{ type: 'function', name: 'get_time', parameters: {} }],
  prompt_cache_key: 'conversation-1',
  ...Object.fromEntries(REJECTED_FIELDS.map((field) => [field, field === 'conversation' ? 'conv_1' : 1]))
})

describe('the request the plan route is sent', () => {
  it.each(REJECTED_FIELDS)('has no %s, whatever the library wrote', (field) => {
    const body = planRequestBody(everything()) as Record<string, unknown>
    expect(Object.hasOwn(body, field), field).toBe(false)
  })

  it('lists every field the route is documented to reject', () => {
    expect([...REJECTED_FIELDS].sort()).toEqual([
      'background', 'conversation', 'max_output_tokens', 'max_tool_calls', 'metadata', 'moderation', 'multi_agent', 'previous_response_id', 'prompt',
      'prompt_cache_options', 'prompt_cache_retention', 'safety_identifier', 'service_tier', 'temperature', 'top_logprobs', 'top_p', 'truncation', 'user'
    ])
  })

  it('stores nothing and streams, whatever the library wrote', () => {
    const body = planRequestBody(everything()) as Record<string, unknown>
    expect(body['store']).toBe(false)
    expect(body['stream']).toBe(true)
    expect(planRequestBody({ model: 'm', input: [] })).toMatchObject({ store: false, stream: true })
  })

  it('sends the instructions as the route allows, and never as a system item', () => {
    const body = planRequestBody(everything()) as { input: Array<Record<string, unknown>>, instructions?: string }
    expect(body.instructions).toBe('Be brief.')
    expect(body.input).toEqual([{ role: 'user', content: [{ type: 'input_text', text: 'Hello' }] }])
    expect(body.input.some((item) => item['role'] === 'system')).toBe(false)
  })

  it('joins instructions with those a body already carries, in order, and takes a system item written as parts', () => {
    const body = planRequestBody({ instructions: 'First.', input: [{ type: 'message', role: 'system', content: [{ type: 'input_text', text: 'Second ' }, { type: 'input_text', text: 'part.' }] }, { role: 'user', content: 'Hi' }] }) as { input: unknown[], instructions: string }
    expect(body.instructions).toBe('First.\n\nSecond part.')
    expect(body.input).toEqual([{ role: 'user', content: 'Hi' }])
  })

  it('leaves developer messages, the conversation, the tools and the cache key as they were', () => {
    const body = planRequestBody({ model: 'm', input: [{ role: 'developer', content: 'Rules' }, { role: 'user', content: 'Hi' }], tools: [{ type: 'function', name: 'f' }], prompt_cache_key: 'k', include: [] }) as Record<string, unknown>
    expect(body['input']).toEqual([{ role: 'developer', content: 'Rules' }, { role: 'user', content: 'Hi' }])
    expect(body['tools']).toEqual([{ type: 'function', name: 'f' }])
    expect(body['prompt_cache_key']).toBe('k')
    expect(body['instructions']).toBeUndefined()
  })

  it('does not change the body it was given', () => {
    const before = everything()
    const copy = JSON.stringify(before)
    planRequestBody(before)
    expect(JSON.stringify(before)).toBe(copy)
  })

  it('passes anything that is not a request body through', () => {
    expect(planRequestBody(undefined)).toBeUndefined()
    expect(planRequestBody('x')).toBe('x')
  })
})
