// The sockets of an egress component, inside its Worker: `orivon.net` for wasi:sockets, with every call carried to the host
// document, which holds the browser's sockets for the integration. A socket's bytes are requests and answers, one round trip
// each; see README.md's Design notes for why, and for what a listener or a datagram socket is given.

import type { TcpSocket } from '../../contracts/handles.js'
import type { SocketNet } from '../wasi-p2/addresses.js'
import { READ_BYTES, WRITE_BYTES } from './integration-component-protocol.js'
import type { NetOutcome, NetRequest, NetSocketFacts, NetValue } from './integration-component-protocol.js'

/** Asks the host document for one thing and resolves with its answer; rejects with an error carrying the `code` the browser gave. */
export type NetCall = (request: NetRequest) => Promise<NetValue>

/** A failure as an `orivon.net` call fails: `code`, and the platform's own code when the broker named one. */
export function netError (code: string, message: string, platformCode?: string): Error & { code: string, platformCode?: string } {
  return Object.assign(new Error(message), { code }, platformCode === undefined ? {} : { platformCode })
}

/** A request's outcome as the value it carries, or the error it ended in. */
export function valueOf (outcome: NetOutcome): NetValue {
  if (outcome.ok) return outcome.value
  throw netError(outcome.code, `the browser refused: ${outcome.code}`, outcome.platformCode)
}

const expect = <K extends NetValue['kind']>(value: NetValue, kind: K): Extract<NetValue, { kind: K }> => {
  if (value.kind !== kind) throw netError('unavailable', 'the browser answered something else than was asked')
  return value as Extract<NetValue, { kind: K }>
}

/** The socket a component holds: the streams `tcp.ts` reads and writes, over requests on the socket's number. */
class BindingSocket implements TcpSocket {
  readonly id: string
  readonly remoteAddress: string
  readonly remotePort: number
  readonly localAddress: string
  readonly localPort: number
  readonly readable: ReadableStream<Uint8Array>
  readonly writable: WritableStream<Uint8Array>
  readonly closed: Promise<void>
  readonly #call: NetCall
  readonly #socket: number
  #finish!: () => void
  #closing: Promise<void> | undefined

  constructor (call: NetCall, facts: NetSocketFacts) {
    this.#call = call
    this.#socket = facts.socket
    this.id = String(facts.socket)
    this.remoteAddress = facts.remoteAddress
    this.remotePort = facts.remotePort
    this.localAddress = facts.localAddress
    this.localPort = facts.localPort
    this.closed = new Promise<void>((resolve) => { this.#finish = resolve })
    this.readable = new ReadableStream<Uint8Array>({
      pull: async (controller) => {
        let answer: NetValue
        try {
          answer = expect(await call({ op: 'read', socket: this.#socket, max: READ_BYTES }), 'data')
        } catch (error) {
          if ((error as { code?: unknown }).code === 'closed') { controller.close(); return }
          throw error
        }
        if (answer.data.byteLength === 0) { controller.close(); return }
        controller.enqueue(answer.data)
      },
      cancel: async () => { await this.close() }
    }, { highWaterMark: 0 })
    this.writable = new WritableStream<Uint8Array>({
      write: async (chunk) => {
        for (let at = 0; at < chunk.byteLength; at += WRITE_BYTES) {
          expect(await call({ op: 'write', socket: this.#socket, data: chunk.slice(at, at + WRITE_BYTES) }), 'done')
        }
      },
      close: async () => { expect(await call({ op: 'end', socket: this.#socket }), 'done') },
      abort: async () => { await call({ op: 'abort', socket: this.#socket }).catch(() => undefined) }
    })
  }

  async close (): Promise<void> {
    this.#closing ??= this.#call({ op: 'close', socket: this.#socket }).then(() => undefined).finally(() => { this.#finish() })
    await this.#closing
  }

  async setNoDelay (on: boolean): Promise<void> {
    expect(await this.#call({ op: 'no-delay', socket: this.#socket, on }), 'done')
  }

  async setKeepAlive (on: boolean, initialDelayMs?: number): Promise<void> {
    expect(await this.#call({ op: 'keep-alive', socket: this.#socket, on, ...(initialDelayMs === undefined ? {} : { delayMs: initialDelayMs }) }), 'done')
  }
}

/**
 * `orivon.net` for a component's wasi:sockets. A connection and a lookup are the browser's, under the integration's own name. A
 * listener and a datagram socket are refused at every scope, so `openAtScope`'s retry of a refused network bind on loopback ends
 * refused too: nothing a component binds is ever reachable from this computer.
 */
export function createSocketBinding (call: NetCall): SocketNet {
  return {
    connect: async (opts) => {
      const { host, port } = opts
      if (typeof host !== 'string' || typeof port !== 'number') throw netError('invalid', 'a connection names a host and a port')
      return new BindingSocket(call, expect(await call({ op: 'connect', host, port }), 'socket').facts)
    },
    lookup: async (opts) => {
      if (typeof opts.hostname !== 'string') throw netError('invalid', 'a lookup names a host')
      return expect(await call({ op: 'lookup', hostname: opts.hostname }), 'addresses').addresses
    },
    listen: async () => { throw netError('denied', 'a component of an integration does not listen') },
    udpBind: async () => { throw netError('denied', 'a component of an integration has no datagram sockets', 'ENOTSUP') }
  }
}
