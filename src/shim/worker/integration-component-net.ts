// The host document's half of an egress component's sockets: answers the requests of one Worker with the browser's sockets for the
// integration. A session is made for each Worker and holds that Worker's sockets by numbers of its own; when the Worker ends,
// every socket it held is closed. The Worker is untrusted (its glue is a site's JavaScript), so every request is checked here.

import { READ_BYTES, WRITE_BYTES } from './integration-component-protocol.js'
import type { NetOutcome, NetRequest, NetValue } from './integration-component-protocol.js'

/** One socket of the browser's, as the host document holds it: the part of a bridge socket this file reads and writes. */
export interface BridgeSocket {
  readonly remoteAddress: string
  readonly remotePort: number
  readonly localAddress: string
  readonly localPort: number
  readonly onData: (listener: (chunk: Uint8Array) => void) => void
  readonly onReadEnd: (listener: (code: string | undefined, platformCode?: string) => void) => void
  readonly reportConsumed: (bytes: number) => void
  readonly write: (chunk: Uint8Array) => Promise<void>
  readonly endWrite: () => Promise<void>
  readonly abortWrite: () => void
  readonly onFatal: (listener: (code: string) => void) => void
  readonly close: () => Promise<void>
  readonly setNoDelay: (on: boolean) => Promise<void>
  readonly setKeepAlive: (on: boolean, initialDelayMs?: number) => Promise<void>
}

/** What the host document asks of the browser for a component: `connect` and `lookup` of `orivonIntegration.net`, and nothing else. */
export interface ComponentNetBridge {
  readonly netConnect: (opts: { host: string, port: number }) => Promise<BridgeSocket>
  readonly netLookup: (opts: { hostname: string }) => Promise<ReadonlyArray<{ readonly address: string, readonly family: 'IPv4' | 'IPv6' }>>
}

export interface NetSession {
  /** Answers one request of the Worker. Never rejects. */
  readonly handle: (request: unknown) => Promise<NetOutcome>
  /** The Worker is gone: every socket it held is closed and every read waiting ends. */
  readonly close: () => void
}

/** Sockets one Worker may hold at once, those still connecting included; the browser's own allowance for the integration is the limit that matters. */
export const MAX_SOCKETS = 64

/** Requests of one Worker being answered at once. A Worker that never waits for an answer is refused `limit` rather than buffered. */
export const MAX_IN_FLIGHT = 128

interface Held {
  readonly socket: BridgeSocket
  readonly chunks: Uint8Array[]
  /** Set once the peer ended its side or the connection failed: what a read finds when `chunks` is empty. */
  ended: { readonly code: string | undefined, readonly platformCode: string | undefined } | undefined
  reader: { readonly max: number, readonly settle: (outcome: NetOutcome) => void } | undefined
}

const refused = (code: string, platformCode?: string): NetOutcome => ({ ok: false, code, ...(platformCode === undefined ? {} : { platformCode }) })
const done: NetOutcome = { ok: true, value: { kind: 'done' } }
const answer = (value: NetValue): NetOutcome => ({ ok: true, value })

/** An error the bridge rejected with, as the code (and platform code) that crosses to the Worker; anything else is `unavailable`. */
function outcomeOf (error: unknown): NetOutcome {
  const { code, platformCode } = typeof error === 'object' && error !== null ? error as { code?: unknown, platformCode?: unknown } : {}
  return refused(typeof code === 'string' ? code : 'unavailable', typeof platformCode === 'string' ? platformCode : undefined)
}

const isInteger = (value: unknown, min: number, max: number): value is number => typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max

/** The request as a typed value, or undefined when it is not one a Worker may send. */
export function parseNetRequest (raw: unknown): NetRequest | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const request = raw as Record<string, unknown>
  switch (request.op) {
    case 'connect':
      return typeof request.host === 'string' && request.host !== '' && request.host.length <= 255 && isInteger(request.port, 1, 65535) ? { op: 'connect', host: request.host, port: request.port } : undefined
    case 'lookup':
      return typeof request.hostname === 'string' && request.hostname !== '' && request.hostname.length <= 255 ? { op: 'lookup', hostname: request.hostname } : undefined
    case 'read':
      return isInteger(request.socket, 1, Number.MAX_SAFE_INTEGER) && isInteger(request.max, 1, READ_BYTES) ? { op: 'read', socket: request.socket, max: request.max } : undefined
    case 'write':
      return isInteger(request.socket, 1, Number.MAX_SAFE_INTEGER) && request.data instanceof Uint8Array && request.data.byteLength <= WRITE_BYTES ? { op: 'write', socket: request.socket, data: request.data } : undefined
    case 'end': case 'abort': case 'close':
      return isInteger(request.socket, 1, Number.MAX_SAFE_INTEGER) ? { op: request.op, socket: request.socket } : undefined
    case 'no-delay':
      return isInteger(request.socket, 1, Number.MAX_SAFE_INTEGER) && typeof request.on === 'boolean' ? { op: 'no-delay', socket: request.socket, on: request.on } : undefined
    case 'keep-alive':
      return isInteger(request.socket, 1, Number.MAX_SAFE_INTEGER) && typeof request.on === 'boolean' && (request.delayMs === undefined || isInteger(request.delayMs, 0, 2 ** 31))
        ? { op: 'keep-alive', socket: request.socket, on: request.on, ...(request.delayMs === undefined ? {} : { delayMs: request.delayMs }) }
        : undefined
    default:
      return undefined
  }
}

/** A session over `bridge`; without one (the document was given no network) every connection and lookup is refused `denied`. */
export function createNetSession (bridge: ComponentNetBridge | undefined): NetSession {
  const sockets = new Map<number, Held>()
  let next = 0
  let closed = false
  let inFlight = 0
  let opening = 0

  /** Hands a waiting read what has arrived, or how the connection ended. */
  function flush (held: Held): void {
    const reader = held.reader
    if (reader === undefined) return
    const first = held.chunks[0]
    if (first !== undefined) {
      held.reader = undefined
      const taken = first.byteLength <= reader.max ? held.chunks.shift() as Uint8Array : first.subarray(0, reader.max)
      if (taken !== first) held.chunks[0] = first.subarray(reader.max)
      held.socket.reportConsumed(taken.byteLength)
      reader.settle(answer({ kind: 'data', data: taken.slice() }))
    } else if (held.ended !== undefined) {
      held.reader = undefined
      reader.settle(held.ended.code === undefined ? answer({ kind: 'data', data: new Uint8Array(0) }) : refused(held.ended.code, held.ended.platformCode))
    }
  }

  const forget = (id: number): Held | undefined => {
    const held = sockets.get(id)
    sockets.delete(id)
    if (held !== undefined) {
      held.ended ??= { code: undefined, platformCode: undefined }
      flush(held)
    }
    return held
  }

  async function connect (host: string, port: number): Promise<NetOutcome> {
    if (bridge === undefined) return refused('denied')
    // A connection still opening holds its place: a Worker that sends its connects without waiting is counted as it would be if it waited.
    if (sockets.size + opening >= MAX_SOCKETS) return refused('limit')
    opening += 1
    let socket: BridgeSocket
    try {
      socket = await bridge.netConnect({ host, port })
    } finally {
      opening -= 1
    }
    next += 1
    const id = next
    const held: Held = { socket, chunks: [], ended: undefined, reader: undefined }
    if (closed) {
      socket.close().catch(() => undefined)
      return refused('unavailable')
    }
    sockets.set(id, held)
    socket.onData((chunk) => { held.chunks.push(chunk); flush(held) })
    socket.onReadEnd((code, platformCode) => { held.ended ??= { code, platformCode }; flush(held) })
    socket.onFatal((code) => { held.ended ??= { code, platformCode: undefined }; flush(held) })
    return answer({ kind: 'socket', facts: { socket: id, remoteAddress: socket.remoteAddress, remotePort: socket.remotePort, localAddress: socket.localAddress, localPort: socket.localPort } })
  }

  async function run (request: NetRequest): Promise<NetOutcome> {
    if (request.op === 'connect') return await connect(request.host, request.port)
    if (request.op === 'lookup') return bridge === undefined ? refused('denied') : answer({ kind: 'addresses', addresses: (await bridge.netLookup({ hostname: request.hostname })).map(({ address, family }) => ({ address, family })) })
    const held = sockets.get(request.socket)
    if (held === undefined) return refused('closed')
    switch (request.op) {
      case 'read':
        if (held.reader !== undefined) return refused('invalid')
        return await new Promise<NetOutcome>((resolve) => { held.reader = { max: request.max, settle: resolve }; flush(held) })
      case 'write':
        await held.socket.write(request.data.slice())
        return done
      case 'end':
        await held.socket.endWrite()
        return done
      case 'abort':
        held.socket.abortWrite()
        return done
      case 'close':
        forget(request.socket)
        await held.socket.close()
        return done
      case 'no-delay':
        await held.socket.setNoDelay(request.on)
        return done
      case 'keep-alive':
        await held.socket.setKeepAlive(request.on, request.delayMs)
        return done
    }
  }

  return {
    handle: async (raw) => {
      const request = parseNetRequest(raw)
      if (request === undefined) return refused('invalid')
      if (closed) return refused('unavailable')
      if (inFlight >= MAX_IN_FLIGHT) return refused('limit')
      inFlight += 1
      try {
        return await run(request)
      } catch (error) {
        return outcomeOf(error)
      } finally {
        inFlight -= 1
      }
    },
    close: () => {
      closed = true
      for (const id of [...sockets.keys()]) forget(id)?.socket.close().catch(() => undefined)
    }
  }
}
