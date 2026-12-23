import { describe, expect, it } from 'vitest'
import { createWire } from '../wire.js'
import type { ToolCall } from '../wire.js'

const TOOLS = [{ name: 'lookup', description: 'Looks up.', inputSchema: { type: 'object' } }]

function rig () {
  const sent: Array<Record<string, any>> = []
  const calls: ToolCall[] = []
  const abandoned: ToolCall[] = []
  const wire = createWire({ tools: TOOLS, send: (line) => { sent.push(JSON.parse(line) as Record<string, any>) }, onCall: (call) => { calls.push(call) }, onAbandoned: (call) => { abandoned.push(call) } })
  let asked = 0
  const mcp = (method: string, params?: unknown, id?: number): boolean => wire.take({ type: 'control_request', request_id: `r${String(++asked)}`, request: { subtype: 'mcp_message', server_name: 'orivon', message: { jsonrpc: '2.0', method, ...(params === undefined ? {} : { params }), ...(id === undefined ? {} : { id }) } } })
  const replies = (): Array<Record<string, any>> => sent.filter((line) => line['type'] === 'control_response').map((line) => line['response'].response.mcp_response as Record<string, any>)
  return { wire, sent, calls, abandoned, mcp, replies }
}

describe('the tool server on the program\'s lines', () => {
  it('answers initialize with the version asked for when it knows it, and with its own when not', () => {
    const r = rig()
    r.mcp('initialize', { protocolVersion: '2025-06-18' }, 0)
    r.mcp('initialize', { protocolVersion: '1999-01-01' }, 1)
    expect(r.replies().map((reply) => reply['result'].protocolVersion)).toEqual(['2025-06-18', '2025-11-25'])
    expect(r.replies()[0]?.['result'].capabilities).toEqual({ tools: {} })
  })

  it('answers every message, a notification too, and an unknown method with a method error', () => {
    const r = rig()
    r.mcp('notifications/initialized')
    r.mcp('ping', {}, 1)
    r.mcp('server/discover', {}, 2)
    expect(r.replies().map((reply) => reply['error']?.code ?? 'ok')).toEqual(['ok', 'ok', -32601])
  })

  it('lists exactly the tools it was started with', () => {
    const r = rig()
    r.mcp('tools/list', {}, 1)
    expect(r.replies()[0]?.['result'].tools).toEqual(TOOLS)
  })

  it('names a tool it does not offer as a parameter error, and hands nothing to the session', () => {
    const r = rig()
    r.mcp('tools/call', { name: 'bash' }, 1)
    expect(r.replies()[0]?.['error']).toMatchObject({ code: -32602 })
    expect(r.calls).toEqual([])
  })

  it('leaves a call unanswered until it is answered, with the id the program gave it, and returns text and pictures as content', () => {
    const r = rig()
    r.mcp('tools/call', { name: 'lookup', arguments: { q: 1 }, _meta: { 'claudecode/toolUseId': 'toolu_1' } }, 4)
    expect(r.sent).toEqual([])
    expect(r.calls[0]).toMatchObject({ id: 'toolu_1', name: 'lookup', arguments: { q: 1 } })
    const view = new Uint8Array([9, 1, 2, 3, 9]).subarray(1, 4)
    expect(r.calls[0]?.answer({ text: 'done', isError: false, images: [{ mediaType: 'image/png', data: view }] })).toBe(true)
    expect(r.calls[0]?.answer({ text: 'again', isError: false })).toBe(false)
    expect(r.replies()[0]).toEqual({ jsonrpc: '2.0', id: 4, result: { content: [{ type: 'text', text: 'done' }, { type: 'image', data: Buffer.from([1, 2, 3]).toString('base64'), mimeType: 'image/png' }], isError: false } })
  })

  it('returns a result of pictures alone with no text item, and an error answer as an error result', () => {
    const r = rig()
    r.mcp('tools/call', { name: 'lookup' }, 1)
    r.mcp('tools/call', { name: 'lookup' }, 2)
    r.calls[0]?.answer({ text: '', isError: false, images: [{ mediaType: 'image/png', data: new Uint8Array([1]) }] })
    r.calls[1]?.answer({ text: 'broke', isError: true })
    expect(r.replies()[0]?.['result'].content).toHaveLength(1)
    expect(r.replies()[0]?.['result'].content[0].type).toBe('image')
    expect(r.replies()[1]?.['result']).toEqual({ content: [{ type: 'text', text: 'broke' }], isError: true })
  })

  it('makes an id when the program gives none, or gives one that is too long or already waiting', () => {
    const r = rig()
    const meta = { 'claudecode/toolUseId': 'same' }
    r.mcp('tools/call', { name: 'lookup', _meta: meta }, 1)
    r.mcp('tools/call', { name: 'lookup', _meta: meta }, 2)
    r.mcp('tools/call', { name: 'lookup', _meta: { 'claudecode/toolUseId': 'x'.repeat(65) } }, 3)
    r.mcp('tools/call', { name: 'lookup' }, 4)
    expect(new Set(r.calls.map((call) => call.id)).size).toBe(4)
    expect(r.calls[0]?.id).toBe('same')
    for (const call of r.calls) expect(call.id.length).toBeLessThanOrEqual(64)
  })

  it('takes a cancellation by the id of the call\'s request, answers it, and tells the session', () => {
    const r = rig()
    r.mcp('tools/call', { name: 'lookup' }, 7)
    r.mcp('notifications/cancelled', { requestId: 7 })
    expect(r.abandoned.map((call) => call.name)).toEqual(['lookup'])
    expect(r.sent).toHaveLength(1)
  })

  it('answers every waiting call with an error when it is closed, and fails what it asked', async () => {
    const r = rig()
    r.mcp('tools/call', { name: 'lookup' }, 1)
    const asked = r.wire.ask({ subtype: 'get_settings' })
    r.wire.close()
    await expect(asked).rejects.toThrow()
    await expect(r.wire.ask({ subtype: 'get_settings' })).rejects.toThrow()
    expect(r.replies().at(-1)?.['result']).toMatchObject({ isError: true })
  })

  it('refuses every other control request of the program, and every server it did not name', () => {
    const r = rig()
    expect(r.wire.take({ type: 'control_request', request_id: 'a', request: { subtype: 'can_use_tool', tool_name: 'Bash' } })).toBe(true)
    r.wire.take({ type: 'control_request', request_id: 'b', request: { subtype: 'mcp_message', server_name: 'other', message: { method: 'tools/call', id: 1 } } })
    expect(r.sent.map((line) => line['response'].subtype)).toEqual(['error', 'error'])
    expect(r.calls).toEqual([])
    expect(r.wire.take({ type: 'assistant' })).toBe(false)
  })
})
