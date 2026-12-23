import { createServer } from 'node:net'
import { createSocket } from 'node:dgram'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { ListenedSecureServer, SecureListenTls } from '../../secure-listen-contracts.js'
import type { PortRange } from '../../policy/bind.js'
import { bindTcpServer, listenTcp } from '../node-adapters.js'
import { bindUdp } from '../udp-adapter.js'
import { listenSecureTcp } from '../tls-listen-adapter.js'
import { generateTlsFixture } from './tls-adapter.test-helpers.js'
import type { TlsFixture } from './tls-adapter.test-helpers.js'

// The ports the broker hands an adapter as taken (`TakenPort`) are tried as no other: a named one fails as a port another program holds fails, a random pick moves on past it, and
// nothing is ever opened on it. Against real sockets, because what is checked is what the system answers for a port a program really holds.

const never = new AbortController().signal
const closers: Array<() => Promise<void>> = []
let tls: TlsFixture

beforeAll(() => { tls = generateTlsFixture() })

afterEach(async () => {
  for (const close of closers.splice(0)) await close()
})

/** A port nothing holds now, for TCP or for UDP, found by asking the system for one and letting it go. */
async function freePort (kind: 'tcp' | 'udp'): Promise<number> {
  if (kind === 'udp') {
    const socket = createSocket('udp4')
    await new Promise<void>((resolve) => { socket.bind(0, '127.0.0.1', resolve) })
    const port = socket.address().port
    await new Promise<void>((resolve) => { socket.close(() => resolve()) })
    return port
  }
  const server = createServer()
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const port = (server.address() as { port: number }).port
  await new Promise<void>((resolve) => { server.close(() => resolve()) })
  return port
}

/** Whether `port` can be bound now, which no adapter below may have left it unable to. */
async function bindable (kind: 'tcp' | 'udp', port: number): Promise<boolean> {
  if (kind === 'udp') {
    const socket = createSocket('udp4')
    const bound = await new Promise<boolean>((resolve) => { socket.once('error', () => resolve(false)); socket.bind(port, '127.0.0.1', () => resolve(true)) })
    await new Promise<void>((resolve) => { try { socket.close(() => resolve()) } catch { resolve() } })
    return bound
  }
  const server = createServer()
  const bound = await new Promise<boolean>((resolve) => { server.once('error', () => resolve(false)); server.listen(port, '127.0.0.1', () => resolve(true)) })
  if (bound) await new Promise<void>((resolve) => { server.close(() => resolve()) })
  return bound
}

/** What binding a port a real program holds answers, as a page reads it: the one shape a taken port must have. */
async function realAnswer (kind: 'tcp' | 'udp'): Promise<{ code?: string, message?: string, platformCode?: string }> {
  const port = await freePort(kind)
  if (kind === 'tcp') {
    const holder = createServer()
    await new Promise<void>((resolve) => { holder.listen(port, '127.0.0.1', resolve) })
    try {
      return await bindTcpServer([{ lo: port, hi: port }], never, 'local').then(() => ({}), (error: unknown) => error as { code?: string })
    } finally {
      await new Promise<void>((resolve) => { holder.close(() => resolve()) })
    }
  }
  const holder = createSocket('udp4')
  await new Promise<void>((resolve) => { holder.bind(port, '127.0.0.1', resolve) })
  try {
    return await bindUdp([{ lo: port, hi: port }], never, 'local').then(() => ({}), (error: unknown) => error as { code?: string })
  } finally {
    await new Promise<void>((resolve) => { holder.close(() => resolve()) })
  }
}

/** The bind of `ranges` as each adapter takes it, so one table of cases holds for every adapter. */
const adapters = {
  tcp: {
    kind: 'tcp',
    bind: async (ranges: readonly PortRange[], taken?: (port: number) => boolean): Promise<number> => {
      const { servers, address } = await bindTcpServer(ranges, never, 'local', {}, taken)
      closers.push(...servers.map((server) => async () => { await new Promise<void>((resolve) => { server.close(() => resolve()) }) }))
      return address.port
    }
  },
  'tcp listener': {
    kind: 'tcp',
    bind: async (ranges: readonly PortRange[], taken?: (port: number) => boolean): Promise<number> => {
      const listened = await listenTcp(ranges, never, 'local', taken)
      closers.push(async () => { await listened.destroy('closed') })
      return listened.localPort
    }
  },
  udp: {
    kind: 'udp',
    bind: async (ranges: readonly PortRange[], taken?: (port: number) => boolean): Promise<number> => {
      const socket = await bindUdp(ranges, never, 'local', taken)
      closers.push(async () => { await socket.destroy('closed') })
      return socket.localPort
    }
  },
  'tls listener': {
    kind: 'tcp',
    bind: async (ranges: readonly PortRange[], taken?: (port: number) => boolean): Promise<number> => {
      const listened = await listenSecureTcp(ranges, never, 'local', { cert: tls.leafCert, key: tls.leafKey } as SecureListenTls, taken)
      closers.push(async () => { await listened.destroy('closed') })
      return listened.localPort
    }
  }
} as const

describe.each(Object.entries(adapters))('%s: a port named taken', (_name, adapter) => {
  it('fails as a port a program holds fails, in code, words and platform code, and opens nothing on it', async () => {
    const real = await realAnswer(adapter.kind)
    expect(real.code, 'the answer being copied').toBe('limit')
    const port = await freePort(adapter.kind)
    const refusal = await adapter.bind([{ lo: port, hi: port }], (candidate) => candidate === port).then(() => ({}), (error: unknown) => error as { code?: string, message?: string, platformCode?: string })

    expect(refusal).toMatchObject({ code: real.code, message: real.message, platformCode: 'EADDRINUSE' })
    expect(await bindable(adapter.kind, port), 'the port is free still: nothing was opened on it').toBe(true)
  })

  it('is skipped by a random pick, which lands on the port beside it every time', async () => {
    const [held, free] = [await freePort(adapter.kind), await freePort(adapter.kind)]
    expect(free).not.toBe(held)
    for (let round = 0; round < 12; round += 1) {
      const landed = await adapter.bind([{ lo: held, hi: held }, { lo: free, hi: free }], (candidate) => candidate === held)
      expect(landed).toBe(free)
      await closers.pop()!()
    }
  })

  it('fails as a port in use when every port the ranges offer is taken, having asked once about each', async () => {
    const ports = [await freePort(adapter.kind), await freePort(adapter.kind)]
    const asked: number[] = []
    const refusal = await adapter.bind(ports.map((port) => ({ lo: port, hi: port })), (candidate) => { asked.push(candidate); return true }).then(() => ({}), (error: unknown) => error as { code?: string, platformCode?: string })

    expect(refusal).toMatchObject({ code: 'limit', platformCode: 'EADDRINUSE' })
    expect([...asked].sort()).toEqual([...ports].sort())
  })

  it('reads what is taken as it tries each port, so the port a first ask names is skipped and the next is bound', async () => {
    const ports = [await freePort(adapter.kind), await freePort(adapter.kind)]
    const asked: number[] = []
    // Taken at the first ask and free after it: the answer follows the moment, not the port.
    const landed = await adapter.bind(ports.map((port) => ({ lo: port, hi: port })), (candidate) => { asked.push(candidate); return asked.length === 1 })

    expect(asked).toHaveLength(2)
    expect(landed).toBe(asked[1])
    expect(landed).not.toBe(asked[0])
  })

  it('ends with the check\'s own failure when the check throws, and opens nothing', async () => {
    const port = await freePort(adapter.kind)
    await expect(adapter.bind([{ lo: port, hi: port }], () => { throw new Error('the check failed') })).rejects.toThrow('the check failed')
    expect(await bindable(adapter.kind, port)).toBe(true)
  })

  it('binds as before when no port is taken', async () => {
    const port = await freePort(adapter.kind)
    expect(await adapter.bind([{ lo: port, hi: port }])).toBe(port)
    expect(await bindable(adapter.kind, port), 'the port is held now').toBe(false)
  })
})

// The credentials are read before any port is tried, so a held port named gets the answer every other port gets for them.
describe('a secure listener on a taken port reads its credentials first', () => {
  async function answerOn (tlsOptions: Partial<SecureListenTls>, port: number, taken: (candidate: number) => boolean): Promise<{ code?: string, message?: string, platformCode?: string }> {
    let listened: ListenedSecureServer | undefined
    try {
      listened = await listenSecureTcp([{ lo: port, hi: port }], never, 'local', { cert: tls.leafCert, key: tls.leafKey, ...tlsOptions } as SecureListenTls, taken)
      closers.push(async () => { await listened!.destroy('closed') })
      return {}
    } catch (error) {
      return error as { code?: string, message?: string, platformCode?: string }
    }
  }

  it.each([
    ['a pfx that is not PKCS#12', { cert: undefined, key: undefined, pfx: new Uint8Array([1, 2, 3]) }],
    ['a key that is not PEM', { key: 'not-a-key' }]
  ])('answers %s as invalid on a taken port as on a free one', async (_what, bad) => {
    const [held, free] = [await freePort('tcp'), await freePort('tcp')]
    const onHeld = await answerOn(bad as Partial<SecureListenTls>, held, (candidate) => candidate === held)
    const onFree = await answerOn(bad as Partial<SecureListenTls>, free, (candidate) => candidate === held)

    expect(onFree.code).toBe('invalid')
    expect([onHeld.code, onHeld.message, onHeld.platformCode]).toEqual([onFree.code, onFree.message, onFree.platformCode])
  })

  it('answers good credentials on a taken port as a port in use', async () => {
    const held = await freePort('tcp')
    expect(await answerOn({}, held, (candidate) => candidate === held)).toMatchObject({ code: 'limit', platformCode: 'EADDRINUSE' })
  })
})
