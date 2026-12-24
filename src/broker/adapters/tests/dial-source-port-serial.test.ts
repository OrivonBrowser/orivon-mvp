// A dial from a given port tries the addresses of a name one at a time. Two sockets bound to one port at once is an address-in-use failure on Windows,
// so a second address raced beside the first would fail at the bind instead of connecting. Without a port the addresses race as they always did.

import { EventEmitter } from 'node:events'
import { createServer } from 'node:net'
import type { AddressInfo, Server } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DIAL_STAGGER_MS, dialTcp } from '../node-adapters.js'

interface Call { readonly host: string, readonly port: number, readonly localPort?: number }
const net = vi.hoisted(() => ({ calls: [] as Array<{ host: string, port: number, localPort?: number }>, fakes: new Map<string, unknown>() }))

vi.mock('node:net', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:net')>()
  return {
    ...original,
    connect: (options: Call) => {
      net.calls.push(options)
      return net.fakes.get(options.host) ?? (original.connect as (given: Call) => unknown)(options)
    }
  }
})

const FROM = 52_000
const SLOW = '203.0.113.1'
const FAST = '127.0.0.1'
const open: Server[] = []

/** An address whose connect neither succeeds nor fails until the test says so. */
function pending (host: string): EventEmitter & { destroy: ReturnType<typeof vi.fn> } {
  const socket = Object.assign(new EventEmitter(), { destroy: vi.fn() })
  net.fakes.set(host, socket)
  return socket
}

const errno = (code: string): Error => Object.assign(new Error(code), { code })

async function serve (): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  open.push(server)
  return (server.address() as AddressInfo).port
}

const hosts = (): string[] => net.calls.map((call) => call.host)

beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }) })
afterEach(() => {
  vi.useRealTimers()
  net.calls.length = 0
  net.fakes.clear()
  for (const server of open.splice(0)) server.close()
})

describe('dialTcp over the addresses of a name', () => {
  it('from a given port starts the next address only once the one running has failed, and a failure to bind does not fail a dial the next address wins', async () => {
    const slow = pending(SLOW)
    const port = await serve()
    const dialing = dialTcp([SLOW, FAST], port, new AbortController().signal, FROM)
    await vi.advanceTimersByTimeAsync(DIAL_STAGGER_MS * 4)
    expect(hosts()).toEqual([SLOW])
    slow.emit('error', errno('EADDRINUSE'))
    const dialed = await dialing
    expect(net.calls.map((call) => [call.host, call.localPort])).toEqual([[SLOW, FROM], [FAST, FROM]])
    expect(dialed.localPort).toBe(FROM)
    await dialed.destroy('closed')
  })

  it('from a given port fails as that port in use when an address found it so, and whatever else failed', async () => {
    const first = pending(SLOW)
    const second = pending('203.0.113.2')
    const dialing = dialTcp([SLOW, '203.0.113.2'], 4001, new AbortController().signal, FROM).catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(0)
    first.emit('error', errno('EADDRINUSE'))
    await vi.advanceTimersByTimeAsync(0)
    second.emit('error', errno('ECONNREFUSED'))
    expect(await dialing).toMatchObject({ code: 'limit', platformCode: 'EADDRINUSE' })
    expect(hosts()).toEqual([SLOW, '203.0.113.2'])
  })

  it('with no port races them as it always did: the next address starts beside a slow one after the stagger', async () => {
    const slow = pending(SLOW)
    const port = await serve()
    const dialing = dialTcp([SLOW, FAST], port, new AbortController().signal)
    await vi.advanceTimersByTimeAsync(DIAL_STAGGER_MS)
    expect(hosts()).toEqual([SLOW, FAST])
    const dialed = await dialing
    expect(slow.destroy).toHaveBeenCalled()
    expect(net.calls.every((call) => call.localPort === undefined)).toBe(true)
    await dialed.destroy('closed')
  })
})
