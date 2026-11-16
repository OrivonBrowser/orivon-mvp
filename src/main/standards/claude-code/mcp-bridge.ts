// The loopback server the program reaches the caller's tools through: Model Context Protocol over HTTP, JSON replies only, on 127.0.0.1 and a port
// the system picks. A request is served only with the session's bearer token, with the host it was addressed to, and with no `Origin` header (a
// browser page always sends one; the program never does). A `tools/call` is not answered here: it is handed out as a call, and the HTTP request
// waits until the session answers it with the caller's result. Five methods are spoken, so no MCP library is used (README.md's Design notes).
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { MAX_BRIDGE_BODY_BYTES } from './limits.js'

export interface BridgeTool {
  readonly name: string
  readonly description: string
  readonly inputSchema: Record<string, unknown>
}

/** A picture a tool returned, as the caller sent it: the bridge writes it as base64 in the item the protocol has for one. */
export interface BridgeImage {
  readonly mediaType: string
  readonly data: Uint8Array
}

export interface BridgeAnswer {
  readonly text: string
  readonly isError: boolean
  /** The pictures of the result, in order. They follow the text in the reply, and nothing bounds them here: the request they came in held them within `LLM_0_1`'s bound. */
  readonly images?: readonly BridgeImage[]
}

/** A tool call the program made and is waiting on. */
export interface BridgeCall {
  /** The id the program gave the call in its own stream, or one made here when it gave none. */
  readonly id: string
  readonly name: string
  readonly arguments: unknown
  /** Answers the waiting request. False when it was answered before, or the program hung up. */
  answer (answer: BridgeAnswer): boolean
}

export type Refusal = 'origin' | 'host' | 'token' | 'shape'

export interface BridgeOptions {
  readonly tools: readonly BridgeTool[]
  readonly onCall: (call: BridgeCall) => void
  /** The program hung up on a call before it was answered. */
  readonly onAbandoned: (call: BridgeCall) => void
  readonly onRefused?: (why: Refusal) => void
}

export interface Bridge {
  /** Where the program reaches the bridge. */
  readonly url: string
  /** The bearer token of this bridge: handed to the program in a file and to nothing else. */
  readonly token: string
  close (): Promise<void>
}

const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
const TOOL_USE_ID = 'claudecode/toolUseId'
const MAX_ID = 64

type Json = Record<string, unknown>

const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)
const digest = (text: string): Buffer => createHash('sha256').update(text).digest()

function send (res: ServerResponse, status: number, body?: unknown): void {
  if (res.headersSent || res.destroyed) return
  if (body === undefined) {
    res.writeHead(status).end()
    return
  }
  const text = JSON.stringify(body)
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) }).end(text)
}

/** The items of a tool's reply: its text, then each picture in order. A result of pictures alone carries no text item, since the service takes no empty text block. */
function contentOf (answer: BridgeAnswer): Json[] {
  const pictures = (answer.images ?? []).map((image): Json => ({ type: 'image', data: Buffer.from(image.data.buffer, image.data.byteOffset, image.data.byteLength).toString('base64'), mimeType: image.mediaType }))
  return answer.text === '' && pictures.length > 0 ? pictures : [{ type: 'text', text: answer.text }, ...pictures]
}

const rpcResult = (id: unknown, result: unknown): Json => ({ jsonrpc: '2.0', id, result })
const rpcError = (id: unknown, code: number, message: string): Json => ({ jsonrpc: '2.0', id, error: { code, message } })

/** The body as text, or undefined when it is over the bound. A body over the bound is read to its end and kept in no part, so the refusal reaches a sender that is still sending. */
async function readBody (req: IncomingMessage): Promise<string | undefined> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size <= MAX_BRIDGE_BODY_BYTES) chunks.push(chunk as Buffer)
  }
  return size > MAX_BRIDGE_BODY_BYTES ? undefined : Buffer.concat(chunks).toString('utf8')
}

export async function startBridge (options: BridgeOptions): Promise<Bridge> {
  const token = randomBytes(32).toString('base64url')
  const expected = digest(`Bearer ${token}`)
  const tools = new Map(options.tools.map((tool) => [tool.name, tool]))
  const waiting = new Map<BridgeCall, ServerResponse>()
  let made = 0
  let host = ''

  function callFor (res: ServerResponse, rpcId: unknown, name: string, args: unknown, meta: unknown): BridgeCall {
    const given = isRecord(meta) ? meta[TOOL_USE_ID] : undefined
    const taken = (id: string): boolean => [...waiting.keys()].some((call) => call.id === id)
    made += 1
    const id = typeof given === 'string' && given !== '' && given.length <= MAX_ID && !taken(given) ? given : `call-${made}-${randomBytes(3).toString('hex')}`
    let answered = false
    const call: BridgeCall = {
      id,
      name,
      arguments: args,
      answer: (answer) => {
        if (answered || res.destroyed) return false
        answered = true
        waiting.delete(call)
        send(res, 200, rpcResult(rpcId, { content: contentOf(answer), isError: answer.isError }))
        return true
      }
    }
    waiting.set(call, res)
    res.once('close', () => {
      if (answered) return
      answered = true
      waiting.delete(call)
      options.onAbandoned(call)
    })
    return call
  }

  function toolsCall (res: ServerResponse, id: unknown, params: unknown): void {
    if (!isRecord(params) || typeof params['name'] !== 'string' || !tools.has(params['name'])) {
      send(res, 200, rpcError(id, -32602, 'unknown tool'))
      return
    }
    options.onCall(callFor(res, id, params['name'], params['arguments'] ?? {}, params['_meta']))
  }

  function dispatch (res: ServerResponse, message: Json): void {
    const id = message['id']
    const method = message['method']
    if (typeof method !== 'string') return send(res, 400, rpcError(id ?? null, -32600, 'invalid request'))
    if (id === undefined) return send(res, 202)
    if (method === 'initialize') {
      const asked = isRecord(message['params']) ? message['params']['protocolVersion'] : undefined
      const version = typeof asked === 'string' && VERSIONS.includes(asked) ? asked : VERSIONS[0]
      return send(res, 200, rpcResult(id, { protocolVersion: version, capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'orivon', version: '1' } }))
    }
    if (method === 'ping') return send(res, 200, rpcResult(id, {}))
    if (method === 'tools/list') return send(res, 200, rpcResult(id, { tools: [...tools.values()] }))
    if (method === 'tools/call') return toolsCall(res, id, message['params'])
    send(res, 200, rpcError(id, -32601, 'method not found'))
  }

  async function handle (req: IncomingMessage, res: ServerResponse): Promise<void> {
    const refuse = (status: number, why: Refusal): void => { options.onRefused?.(why); send(res, status) }
    if (req.headers.origin !== undefined) return refuse(403, 'origin')
    if (req.headers.host !== host) return refuse(403, 'host')
    const supplied = digest(req.headers.authorization ?? '')
    if (!timingSafeEqual(supplied, expected)) return refuse(401, 'token')
    if (new URL(req.url ?? '/', 'http://127.0.0.1').pathname !== '/mcp' || req.method !== 'POST') return send(res, req.method === 'POST' ? 404 : 405)
    if (!(req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) return refuse(415, 'shape')
    const body = await readBody(req)
    let parsed: unknown
    try {
      parsed = body === undefined ? undefined : JSON.parse(body)
    } catch {
      parsed = undefined
    }
    if (!isRecord(parsed)) return refuse(body === undefined ? 413 : 400, 'shape')
    dispatch(res, parsed)
  }

  const server = createServer((req, res) => { void handle(req, res).catch(() => { send(res, 500) }) })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => { server.off('error', reject); resolve() })
  })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('the bridge has no port')
  host = `127.0.0.1:${address.port}`

  return {
    url: `http://${host}/mcp`,
    token,
    close: async () => {
      for (const [call] of [...waiting]) call.answer({ text: 'the session ended', isError: true })
      await new Promise<void>((resolve) => {
        server.close(() => { resolve() })
        server.closeAllConnections()
      })
    }
  }
}
