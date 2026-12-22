// The line protocol of one running program. Everything travels on its standard input and output: the instructions and the name of this package's tool server go in
// `initialize`, the model and effort in `apply_flag_settings`, and the program reaches the caller's tools by sending `mcp_message` requests, which are answered
// here. A `tools/call` is not answered until the session answers it with the caller's result, so the program waits inside its own call.
import { base64 } from '../../../standards/llm/bytes.js'
import { SERVER_NAME } from './limits.js'

export interface WireTool {
  readonly name: string
  readonly description: string
  readonly inputSchema: Record<string, unknown>
}

/** A picture a tool returned, as the caller sent it: written as base64 in the item the protocol has for one. */
export interface ToolImage {
  readonly mediaType: string
  readonly data: Uint8Array
}

export interface ToolAnswer {
  readonly text: string
  readonly isError: boolean
  readonly images?: readonly ToolImage[]
}

/** A tool call the program made and is waiting on. */
export interface ToolCall {
  /** The id the program gave the call in its own stream, or one made here when it gave none. */
  readonly id: string
  readonly name: string
  readonly arguments: unknown
  /** Answers the waiting call. False when it was answered before, or the program took it back. */
  answer: (answer: ToolAnswer) => boolean
}

export interface WireOptions {
  readonly tools: readonly WireTool[]
  readonly send: (line: string) => void
  readonly onCall: (call: ToolCall) => void
  /** The program took back a call before it was answered. */
  readonly onAbandoned: (call: ToolCall) => void
}

export interface Wire {
  /** Reads a line that is this protocol's, answering it; false for any other line, which is the session's to read. */
  take: (event: Record<string, unknown>) => boolean
  /** Sends a control request and resolves with its `response`, or rejects when the program refuses it or the wire is closed. */
  ask: (request: Record<string, unknown>) => Promise<unknown>
  /** Answers every waiting call and fails every waiting request. */
  close: () => void
}

type Json = Record<string, unknown>
const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
const TOOL_USE_ID = 'claudecode/toolUseId'
const MAX_ID = 64

/** The items of a tool's reply: its text, then each picture in order. A result of pictures alone carries no text item, since the service takes no empty text block. */
function contentOf (answer: ToolAnswer): Json[] {
  const pictures = (answer.images ?? []).map((image): Json => ({ type: 'image', data: base64(image.data), mimeType: image.mediaType }))
  return answer.text === '' && pictures.length > 0 ? pictures : [{ type: 'text', text: answer.text }, ...pictures]
}

export function createWire (options: WireOptions): Wire {
  const tools = new Map(options.tools.map((tool) => [tool.name, tool]))
  const asked = new Map<string, { readonly resolve: (value: unknown) => void, readonly reject: (error: Error) => void }>()
  /** The calls still open, by the id of their JSON-RPC request, which is what a cancellation names. */
  const open = new Map<unknown, ToolCall>()
  let made = 0
  let closed = false

  const reply = (requestId: unknown, message: Json): void => {
    options.send(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: requestId, response: { mcp_response: message } } }))
  }

  function callFor (requestId: unknown, rpcId: unknown, name: string, args: unknown, meta: unknown): ToolCall {
    const given = isRecord(meta) ? meta[TOOL_USE_ID] : undefined
    const taken = (id: string): boolean => [...open.values()].some((call) => call.id === id)
    made += 1
    const id = typeof given === 'string' && given !== '' && given.length <= MAX_ID && !taken(given) ? given : `call-${String(made)}-${crypto.randomUUID().slice(0, 6)}`
    let answered = false
    const call: ToolCall = {
      id,
      name,
      arguments: args,
      answer: (answer) => {
        if (answered) return false
        answered = true
        open.delete(rpcId)
        reply(requestId, { jsonrpc: '2.0', id: rpcId, result: { content: contentOf(answer), isError: answer.isError } })
        return true
      }
    }
    open.set(rpcId, call)
    return call
  }

  function toolServer (requestId: unknown, message: Json): void {
    const id = message['id']
    const method = message['method']
    const params = isRecord(message['params']) ? message['params'] : {}
    // Every message is answered, a notification too, or the program waits for the answer.
    if (method === 'notifications/cancelled') {
      const call = open.get(params['requestId'])
      if (call !== undefined) {
        open.delete(params['requestId'])
        options.onAbandoned(call)
      }
    }
    const result = (value: unknown): void => { reply(requestId, { jsonrpc: '2.0', id: id ?? 0, result: value }) }
    const failed = (code: number, words: string): void => { reply(requestId, { jsonrpc: '2.0', id: id ?? null, error: { code, message: words } }) }
    if (id === undefined) return result({})
    if (method === 'initialize') {
      const version = typeof params['protocolVersion'] === 'string' && VERSIONS.includes(params['protocolVersion']) ? params['protocolVersion'] : VERSIONS[0]
      return result({ protocolVersion: version, capabilities: { tools: {} }, serverInfo: { name: SERVER_NAME, version: '1' } })
    }
    if (method === 'ping') return result({})
    if (method === 'tools/list') return result({ tools: [...tools.values()] })
    if (method === 'tools/call') {
      const name = params['name']
      if (typeof name !== 'string' || !tools.has(name)) return failed(-32602, 'unknown tool')
      options.onCall(callFor(requestId, id, name, params['arguments'] ?? {}, params['_meta']))
      return
    }
    failed(-32601, 'method not found')
  }

  return {
    take (event) {
      if (event['type'] === 'control_request') {
        const request = isRecord(event['request']) ? event['request'] : {}
        if (request['subtype'] === 'mcp_message' && request['server_name'] === SERVER_NAME && isRecord(request['message'])) toolServer(event['request_id'], request['message'])
        // Any other request of the program is refused: nothing here grants it a thing.
        else options.send(JSON.stringify({ type: 'control_response', response: { subtype: 'error', request_id: event['request_id'], error: 'unsupported' } }))
        return true
      }
      if (event['type'] !== 'control_response' || !isRecord(event['response'])) return false
      const response = event['response']
      const waiting = asked.get(String(response['request_id']))
      if (waiting === undefined) return true
      asked.delete(String(response['request_id']))
      if (response['subtype'] === 'success') waiting.resolve(response['response'])
      else waiting.reject(new Error('the program refused the request'))
      return true
    },
    ask (request) {
      if (closed) return Promise.reject(new Error('the program is gone'))
      const id = `orivon-${crypto.randomUUID()}`
      return new Promise((resolve, reject) => {
        asked.set(id, { resolve, reject })
        options.send(JSON.stringify({ type: 'control_request', request_id: id, request }))
      })
    },
    close () {
      closed = true
      for (const call of [...open.values()]) call.answer({ text: 'the session ended', isError: true })
      for (const waiting of asked.values()) waiting.reject(new Error('the program is gone'))
      asked.clear()
    }
  }
}
