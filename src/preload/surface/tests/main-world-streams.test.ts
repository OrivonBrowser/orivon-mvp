// installStreamBuilders and the slot it shares with installOrivon (../main-world-streams.ts, README.md's Design notes):
// installOrivon takes the builders off the target in the same turn, and without them the net methods that build a
// stream refuse before reaching the bridge. The slot's invisibility to an extension is measured end to end by
// test/capabilities/e2e-stream-builders-slot.test.ts.

import { describe, expect, it, vi } from 'vitest'
import { installOrivon } from '../main-world-socket.js'
import { installStreamBuilders } from '../main-world-streams.js'
import { LIMITS, asPage, fakeBridge, fakeSocketBridgeResult, fakeUdpBridgeResult, installWithStreams } from './main-world-socket.test-helpers.js'

const SLOT = Symbol.for('orivon.stream-builders')

type Orivon = { net: {
  connect: (opts: unknown) => Promise<unknown>
  connectSecure: (opts: unknown) => Promise<unknown>
  udpBind: (opts: unknown) => Promise<unknown>
  listen: (opts: unknown) => Promise<unknown>
  lookup: (opts: unknown) => Promise<unknown>
} }

function spiedBridge (): ReturnType<typeof fakeBridge> & { spies: ReturnType<typeof vi.fn>[] } {
  const bridge = fakeBridge(fakeSocketBridgeResult(), fakeUdpBridgeResult())
  const spies = [vi.fn(bridge.netConnect), vi.fn(bridge.netConnectSecure), vi.fn(bridge.netUdpBind), vi.fn(bridge.netListen)]
  return Object.assign(bridge, { netConnect: spies[0] as never, netConnectSecure: spies[1] as never, netUdpBind: spies[2] as never, netListen: spies[3] as never, spies })
}

describe('installStreamBuilders', () => {
  it('leaves one function on the target, not enumerable, and nothing else', () => {
    const target: Record<PropertyKey, unknown> = {}
    installStreamBuilders(target)

    const descriptor = Object.getOwnPropertyDescriptor(target, SLOT)
    expect(typeof descriptor?.value).toBe('function')
    expect(descriptor?.enumerable).toBe(false)
    expect(descriptor?.configurable).toBe(true)
    expect(Reflect.ownKeys(target)).toEqual([SLOT])
  })

  it('throws when a non-configurable property already sits in the slot, so installOrivon never takes a planted value', () => {
    const target: Record<PropertyKey, unknown> = {}
    Reflect.defineProperty(target, SLOT, { value: () => ({}), configurable: false })
    expect(() => installStreamBuilders(target)).toThrow('the stream-builders slot is taken')
  })

  it('declares no require or import (serialisation safety)', () => {
    const source = installStreamBuilders.toString()
    expect(source).not.toMatch(/\brequire\s*\(/)
    expect(source).not.toMatch(/\bimport\s*\(/)
  })
})

describe('installOrivon and the stream-builders slot', () => {
  it('takes the slot off the target in the same call', () => {
    const target: Record<PropertyKey, unknown> = {}
    installStreamBuilders(target)
    expect(Object.getOwnPropertyDescriptor(target, SLOT)).toBeDefined()

    installOrivon(fakeBridge(fakeSocketBridgeResult()), LIMITS, target)

    expect(Object.getOwnPropertyDescriptor(target, SLOT)).toBeUndefined()
    expect(Reflect.ownKeys(target)).not.toContain(SLOT)
  })

  it('builds real streams over the builders it took', async () => {
    const target: Record<string, unknown> = {}
    installWithStreams(fakeBridge(fakeSocketBridgeResult()), LIMITS, target)
    const orivon = asPage(target.orivon) as Orivon

    const socket = await orivon.net.connect({ host: 'x.example', port: 443 }) as { readable: unknown, writable: unknown }

    expect(socket.readable).toBeInstanceOf(ReadableStream)
    expect(socket.writable).toBeInstanceOf(WritableStream)
  })

  it('refuses every stream-building net method with denied, before the bridge, when the slot is missing', async () => {
    const bridge = spiedBridge()
    const target: Record<string, unknown> = {}
    expect(() => { installOrivon(bridge, LIMITS, target) }).not.toThrow()
    const orivon = asPage(target.orivon) as Orivon

    await expect(orivon.net.connect({ host: 'x.example', port: 443 })).rejects.toMatchObject({ code: 'denied' })
    await expect(orivon.net.connectSecure({ host: 'x.example', port: 443 })).rejects.toMatchObject({ code: 'denied' })
    await expect(orivon.net.udpBind({ port: 6881 })).rejects.toMatchObject({ code: 'denied' })
    await expect(orivon.net.listen({ port: 0 })).rejects.toMatchObject({ code: 'denied' })
    for (const spy of bridge.spies) expect(spy).not.toHaveBeenCalled()
  })

  it('leaves the methods that build no stream working when the slot is missing', async () => {
    const target: Record<string, unknown> = {}
    installOrivon(fakeBridge(fakeSocketBridgeResult()), LIMITS, target)
    const orivon = asPage(target.orivon) as { app: { manifest: () => Promise<unknown> }, net: Orivon['net'] }

    await expect(orivon.app.manifest()).resolves.toBeDefined()
    await expect(orivon.net.lookup({ hostname: 'x.example' })).resolves.toBeDefined()
  })

  it('fails closed, without throwing, when the slot holds something that is not the builders function', async () => {
    const bridge = spiedBridge()
    const target: Record<PropertyKey, unknown> = {}
    Reflect.defineProperty(target, SLOT, { value: 'not a function', configurable: true })
    expect(() => { installOrivon(bridge, LIMITS, target) }).not.toThrow()
    const orivon = asPage(target.orivon) as Orivon

    await expect(orivon.net.connect({ host: 'x.example', port: 443 })).rejects.toMatchObject({ code: 'denied' })
    expect(Object.getOwnPropertyDescriptor(target, SLOT)).toBeUndefined()
  })

  it('fails closed, without throwing, when the builders function throws', async () => {
    const target: Record<PropertyKey, unknown> = {}
    Reflect.defineProperty(target, SLOT, { value: () => { throw new Error('boom') }, configurable: true })
    expect(() => { installOrivon(fakeBridge(fakeSocketBridgeResult()), LIMITS, target) }).not.toThrow()
    const orivon = asPage(target.orivon) as Orivon

    await expect(orivon.net.udpBind({ port: 6881 })).rejects.toMatchObject({ code: 'denied' })
  })

  it('does not read the slot through a getter', () => {
    const target: Record<PropertyKey, unknown> = {}
    const getter = vi.fn(() => () => ({}))
    Reflect.defineProperty(target, SLOT, { get: getter, configurable: true })

    installOrivon(fakeBridge(fakeSocketBridgeResult()), LIMITS, target)

    expect(getter).not.toHaveBeenCalled()
  })
})
