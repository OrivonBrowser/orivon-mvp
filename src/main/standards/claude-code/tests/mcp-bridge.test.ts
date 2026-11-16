import { request } from 'node:http'
import type { IncomingHttpHeaders } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import { USE_LIMITS } from '../../../../contracts/index.js'
import { MAX_BRIDGE_BODY_BYTES, MAX_LINE_BYTES } from '../limits.js'
import { startBridge } from '../mcp-bridge.js'
import type { Bridge, BridgeCall, Refusal } from '../mcp-bridge.js'

const TOOLS = [{ name: 'get_time', description: 'Tells the time.', inputSchema: { type: 'object', properties: {} } }]

interface Reply { readonly status: number, readonly body: string, readonly headers: IncomingHttpHeaders }

/** One request, written by hand so a test can set a header `fetch` forbids (Host, Origin). */
async function send (bridge: Bridge, options: { method?: string, headers?: Record<string, string>, body?: string, token?: string | null, path?: string, signal?: AbortSignal } = {}): Promise<Reply> {
  const url = new URL(bridge.url)
  const headers: Record<string, string> = { 'content-type': 'application/json', ...(options.token === null ? {} : { authorization: `Bearer ${options.token ?? bridge.token}` }), ...options.headers }
  return await new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: url.port, path: options.path ?? '/mcp', method: options.method ?? 'POST', headers, ...(options.signal === undefined ? {} : { signal: options.signal }) }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('end', () => { resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8'), headers: res.headers }) })
    })
    req.on('error', reject)
    req.end(options.body)
  })
}

const rpc = (method: string, params: unknown = {}, id = 1): string => JSON.stringify({ jsonrpc: '2.0', id, method, params })

let bridge: Bridge | undefined
let calls: BridgeCall[]
let abandoned: BridgeCall[]
let refused: Refusal[]

async function start (): Promise<Bridge> {
  calls = []
  abandoned = []
  refused = []
  bridge = await startBridge({ tools: TOOLS, onCall: (call) => { calls.push(call) }, onAbandoned: (call) => { abandoned.push(call) }, onRefused: (why) => { refused.push(why) } })
  return bridge
}

afterEach(async () => { await bridge?.close() })

describe('the bridge refuses what it must', () => {
  it('listens on the loopback address alone, at a path, with a token that is long and random', async () => {
    const one = await start()
    expect(one.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/)
    expect(one.token.length).toBeGreaterThanOrEqual(40)
    const other = await startBridge({ tools: [], onCall: () => undefined, onAbandoned: () => undefined })
    expect(other.token).not.toBe(one.token)
    await other.close()
  })

  it('refuses a request that carries an Origin header, whatever else is right about it', async () => {
    const one = await start()
    for (const origin of ['https://evil.example', 'http://127.0.0.1', 'null', '']) {
      const reply = await send(one, { body: rpc('tools/list'), headers: { origin } })
      expect(reply.status, `Origin ${JSON.stringify(origin)}`).toBe(403)
      expect(reply.body).toBe('')
    }
    expect(refused).toEqual(['origin', 'origin', 'origin', 'origin'])
  })

  it('refuses a request without the token, with another token, or with the token in another scheme', async () => {
    const one = await start()
    expect((await send(one, { body: rpc('tools/list'), token: null })).status).toBe(401)
    expect((await send(one, { body: rpc('tools/list'), token: 'x'.repeat(one.token.length) })).status).toBe(401)
    expect((await send(one, { body: rpc('tools/list'), token: '' })).status).toBe(401)
    expect((await send(one, { body: rpc('tools/list'), token: null, headers: { authorization: one.token } })).status).toBe(401)
    expect((await send(one, { body: rpc('tools/list'), token: null, headers: { authorization: `Basic ${one.token}` } })).status).toBe(401)
    expect(refused).toEqual(['token', 'token', 'token', 'token', 'token'])
    expect((await send(one, { body: rpc('tools/list') })).status).toBe(200)
  })

  it('refuses a request addressed to another host name, which a page could reach by rebinding a name to this address', async () => {
    const one = await start()
    expect((await send(one, { body: rpc('tools/list'), headers: { host: 'attacker.example' } })).status).toBe(403)
    expect((await send(one, { body: rpc('tools/list'), headers: { host: `localhost:${new URL(one.url).port}` } })).status).toBe(403)
    expect(refused).toEqual(['host', 'host'])
  })

  it('refuses what is not a JSON object posted to the path, and a body that is too large', async () => {
    const one = await start()
    expect((await send(one, { body: 'not json' })).status).toBe(400)
    expect((await send(one, { body: '[]' })).status).toBe(400)
    expect((await send(one, { body: rpc('tools/list'), headers: { 'content-type': 'text/plain' } })).status).toBe(415)
    expect((await send(one, { body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', params: { pad: 'x'.repeat(1_300_000) } }) })).status).toBe(413)
    expect((await send(one, { method: 'GET' })).status).toBe(405)
    expect((await send(one, { method: 'DELETE' })).status).toBe(405)
    expect((await send(one, { body: rpc('ping'), path: '/other' })).status).toBe(404)
  })
})

describe('the bridge speaks enough of the protocol for the program', () => {
  it('answers initialize with the version asked for when it knows it, and with its own when not', async () => {
    const one = await start()
    const known = JSON.parse((await send(one, { body: rpc('initialize', { protocolVersion: '2025-06-18' }) })).body)
    expect(known.result).toMatchObject({ protocolVersion: '2025-06-18', capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'orivon' } })
    const unknown = JSON.parse((await send(one, { body: rpc('initialize', { protocolVersion: '2099-01-01' }) })).body)
    expect(unknown.result.protocolVersion).toBe('2025-11-25')
  })

  it('answers a notification with 202 and nothing, ping with an empty result and the probe of a newer protocol with a method error', async () => {
    const one = await start()
    const notification = await send(one, { body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) })
    expect(notification).toMatchObject({ status: 202, body: '' })
    expect(JSON.parse((await send(one, { body: rpc('ping', {}, 7) })).body)).toEqual({ jsonrpc: '2.0', id: 7, result: {} })
    expect(JSON.parse((await send(one, { body: rpc('server/discover') })).body).error.code).toBe(-32601)
  })

  it('lists exactly the tools it was started with', async () => {
    const one = await start()
    expect(JSON.parse((await send(one, { body: rpc('tools/list') })).body).result).toEqual({ tools: TOOLS })
  })
})

describe('a tool call', () => {
  it('waits for its answer, with the id the program gave it, and returns the answer as the tool\'s content', async () => {
    const one = await start()
    const waiting = send(one, { body: rpc('tools/call', { name: 'get_time', arguments: { zone: 'UTC' }, _meta: { 'claudecode/toolUseId': 'toolu_01' } }, 9) })
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ id: 'toolu_01', name: 'get_time', arguments: { zone: 'UTC' } })
    expect(calls[0]?.answer({ text: 'noon', isError: false })).toBe(true)
    expect(calls[0]?.answer({ text: 'again', isError: false }), 'a call is answered once').toBe(false)
    expect(JSON.parse((await waiting).body)).toEqual({ jsonrpc: '2.0', id: 9, result: { content: [{ type: 'text', text: 'noon' }], isError: false } })
  })

  it('returns the pictures of a result as image items after its text, in order, each as base64 with its media type', async () => {
    const one = await start()
    const waiting = send(one, { body: rpc('tools/call', { name: 'get_time' }, 3) })
    await new Promise((resolve) => setTimeout(resolve, 100))
    calls[0]?.answer({ text: 'the page', isError: false, images: [{ mediaType: 'image/png', data: Uint8Array.of(1, 2, 3) }, { mediaType: 'image/jpeg', data: Uint8Array.of(255, 216) }] })
    expect(JSON.parse((await waiting).body)).toEqual({ jsonrpc: '2.0', id: 3, result: { content: [
      { type: 'text', text: 'the page' },
      { type: 'image', data: 'AQID', mimeType: 'image/png' },
      { type: 'image', data: '/9g=', mimeType: 'image/jpeg' }
    ], isError: false } })
  })

  it('returns a result of pictures alone with no text item, and reads the bytes of a view, not the buffer behind it', async () => {
    const one = await start()
    const waiting = send(one, { body: rpc('tools/call', { name: 'get_time' }) })
    await new Promise((resolve) => setTimeout(resolve, 100))
    const window = new Uint8Array([9, 9, 1, 2, 3, 9]).subarray(2, 5)
    calls[0]?.answer({ text: '', isError: false, images: [{ mediaType: 'image/png', data: window }] })
    expect(JSON.parse((await waiting).body).result.content).toEqual([{ type: 'image', data: 'AQID', mimeType: 'image/png' }])
  })

  it('serves the largest picture a request may carry whole, though the body it reads from the program is bound lower, and the program\'s echo of it fits its line', async () => {
    const one = await start()
    const biggest = new Uint8Array(USE_LIMITS.callPayloadBytes).map((_, at) => at % 251)
    const waiting = send(one, { body: rpc('tools/call', { name: 'get_time' }) })
    await new Promise((resolve) => setTimeout(resolve, 100))
    calls[0]?.answer({ text: 'big', isError: false, images: [{ mediaType: 'image/png', data: biggest }] })
    const reply = JSON.parse((await waiting).body) as { result: { content: Array<{ type: string, data?: string }> } }
    expect(Buffer.from(reply.result.content[1]?.data ?? '', 'base64').equals(Buffer.from(biggest))).toBe(true)
    // The program prints the result twice on one line of its output (as the tool's content and as its own copy of it).
    expect(2 * (reply.result.content[1]?.data?.length ?? 0) + 4096).toBeLessThan(MAX_LINE_BYTES)
    expect(MAX_BRIDGE_BODY_BYTES).toBeLessThan((reply.result.content[1]?.data?.length ?? 0))
  })

  it('carries an error answer as an error result', async () => {
    const one = await start()
    const waiting = send(one, { body: rpc('tools/call', { name: 'get_time' }) })
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(calls[0]?.arguments).toEqual({})
    calls[0]?.answer({ text: 'no result', isError: true })
    expect(JSON.parse((await waiting).body).result).toEqual({ content: [{ type: 'text', text: 'no result' }], isError: true })
  })

  it('makes an id when the program gives none, or gives one that is too long or already waiting', async () => {
    const one = await start()
    const pending = [
      send(one, { body: rpc('tools/call', { name: 'get_time' }, 1) }),
      send(one, { body: rpc('tools/call', { name: 'get_time', _meta: { 'claudecode/toolUseId': 'x'.repeat(65) } }, 2) }),
      send(one, { body: rpc('tools/call', { name: 'get_time', _meta: { 'claudecode/toolUseId': 'same' } }, 3) }),
      send(one, { body: rpc('tools/call', { name: 'get_time', _meta: { 'claudecode/toolUseId': 'same' } }, 4) })
    ]
    await new Promise((resolve) => setTimeout(resolve, 150))
    const ids = calls.map((call) => call.id)
    expect(new Set(ids).size).toBe(4)
    expect(ids.every((id) => id.length <= 64)).toBe(true)
    for (const call of calls) call.answer({ text: 'ok', isError: false })
    await Promise.all(pending)
  })

  it('names a tool it does not offer as a parameter error, and hands nothing to the session', async () => {
    const one = await start()
    expect(JSON.parse((await send(one, { body: rpc('tools/call', { name: 'delete_everything' }) })).body).error.code).toBe(-32602)
    expect(JSON.parse((await send(one, { body: rpc('tools/call', { arguments: {} }) })).body).error.code).toBe(-32602)
    expect(calls).toEqual([])
  })

  it('tells the session when the program hangs up before the answer, and then refuses the late answer', async () => {
    const one = await start()
    const controller = new AbortController()
    const waiting = send(one, { body: rpc('tools/call', { name: 'get_time' }), signal: controller.signal }).catch(() => undefined)
    await new Promise((resolve) => setTimeout(resolve, 100))
    controller.abort()
    await waiting
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(abandoned).toHaveLength(1)
    expect(abandoned[0]?.answer({ text: 'late', isError: false })).toBe(false)
  })

  it('answers every waiting call with an error when the bridge is closed, so no request is left open', async () => {
    const one = await start()
    const waiting = send(one, { body: rpc('tools/call', { name: 'get_time' }) })
    await new Promise((resolve) => setTimeout(resolve, 100))
    await one.close()
    expect(JSON.parse((await waiting).body).result.isError).toBe(true)
    expect(abandoned).toEqual([])
  })
})
