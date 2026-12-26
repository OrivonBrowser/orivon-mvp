// A broker whose system sends connections as a test says, and an integration in it that holds the network. The proxies are real, on loopback; the public addresses are only ever written in a request to one.

import { expect } from 'vitest'
import type { CreateBrokerOptions, Broker } from '../../broker-contracts.js'
import { createBroker } from '../../index.js'
import type { ProxyEntry } from '../../route/proxy-upstream.js'
import { baseDeps } from '../../tests/index.test-helpers.js'
import type { SignInAnswer, SignInAsk, SystemProxy, SystemWay, WayWord } from '../way.js'

export const NODE = 'integration:https://nodes.example#node'
export const OTHER = 'integration:https://other.example#thing'
export const PEER = '8.8.8.8'

export const http = (port: number): ProxyEntry => ({ scheme: 'http', host: '127.0.0.1', port })
export const via = (...proxies: ProxyEntry[]): SystemWay => ({ kind: 'proxies', proxies })

export type Way = SystemWay | ((host: string, port: number, asker?: string) => SystemWay | Promise<SystemWay>)

export interface World {
  readonly broker: Broker
  /** What the system was asked, `host:port`. */
  readonly asked: string[]
  readonly told: Array<[string, WayWord | undefined]>
  readonly lines: string[]
  /** What the browser was asked for a sign-in, in order. */
  readonly signInAsks: SignInAsk[]
  readonly moved: () => void
  readonly renew: () => void
  /** Whether the system may send a connection through a proxy; a function, for one that cannot tell. */
  applies: boolean | (() => Promise<boolean>)
}

export interface WorldOptions {
  /** The answers to asks for a sign-in, in turn; `unanswered` after the last. */
  readonly answers?: Array<SignInAnswer | Promise<SignInAnswer>>
  readonly names?: ReturnType<SystemProxy['namesOver']>
  /** The browser's own names over DNS-over-HTTPS, in place of `names`. */
  readonly namesOver?: SystemProxy['namesOver']
  readonly deps?: Partial<CreateBrokerOptions>
  readonly signIn?: false
}

/** A broker with `way` as the system's answer to everything, and `NODE` and `OTHER` in it holding every network kind. */
export async function world (way: Way, options: WorldOptions = {}): Promise<World> {
  const asked: string[] = []
  const told: World['told'] = []
  const lines: string[] = []
  const signInAsks: SignInAsk[] = []
  let moved: () => void = () => {}
  let renew: () => void = () => {}
  const made: { applies: World['applies'] } = { applies: true }
  const system: SystemProxy = {
    applies: async () => typeof made.applies === 'function' ? await made.applies() : made.applies,
    wayTo: async (host, port, asker) => { asked.push(`${host}:${String(port)}`); return typeof way === 'function' ? await way(host, port, asker) : way },
    ...(options.signIn === false ? {} : { signIn: async (ask) => { signInAsks.push(ask); return await (options.answers?.shift() ?? { none: 'unanswered' as const }) } }),
    onSignInsChanged: (listener) => { renew = listener },
    onMoved: (listener) => { moved = listener },
    namesOver: options.namesOver ?? (() => options.names ?? { lookup: async () => { throw new Error('no server answered') }, ask: async () => undefined }),
    told: (integration, word) => { told.push([integration, word]) },
    log: (line) => { lines.push(line) }
  }
  const broker = createBroker(baseDeps({ proxyConfigured: async () => { throw new Error('an integration is not asked about as an app is') }, systemProxy: system, ...options.deps }))
  for (const principal of [NODE, OTHER]) {
    await broker.grant(principal, 'tcp.connect', ['*:*', 'localhost:*', '192.168.1.9:8545'])
    await broker.grant(principal, 'https.connect', ['*:443'])
    await broker.grant(principal, 'tcp.listen.local', ['24000-24999'])
    await broker.grant(principal, 'tcp.listen.network', ['30000-30010'])
    await broker.grant(principal, 'udp.bind.network', ['1024-65535'])
    await broker.grant(principal, 'udp.send', ['1.1.1.1:53', '*:4001'])
  }
  return Object.defineProperties({ broker, asked, told, lines, signInAsks, moved: () => { moved() }, renew: () => { renew() } }, { applies: { get: () => made.applies, set: (next: World['applies']) => { made.applies = next } } }) as World
}

/** The failure of `attempt`, which must not succeed. */
export async function failure (attempt: Promise<unknown>): Promise<{ code?: string, platformCode?: string, message: string }> {
  return await attempt.then(() => { throw new Error('it succeeded') }, (error: unknown) => error as { code?: string, platformCode?: string, message: string })
}

/** Writes `text` to `socket` and reads it back from the echo at the far end. */
export async function echoes (socket: { readonly readable: ReadableStream<Uint8Array>, readonly writable: WritableStream<Uint8Array> }, text = 'hello'): Promise<void> {
  const writer = socket.writable.getWriter()
  await writer.write(new TextEncoder().encode(text))
  writer.releaseLock()
  const reader = socket.readable.getReader()
  const { value } = await reader.read()
  reader.releaseLock()
  expect(new TextDecoder().decode(value)).toBe(text)
}

/** Whether `socket`'s stream has ended, however it did. */
export async function ended (socket: { readonly readable: ReadableStream<Uint8Array> }): Promise<boolean> {
  return await socket.readable.getReader().read().then(({ done }) => done, () => true)
}
