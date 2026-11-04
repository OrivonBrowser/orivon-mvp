import { describe, expect, it } from 'vitest'
import { installBitcoinProvider } from '../bitcoin-provider.js'
import type { BitcoinBridge, BitcoinReply } from '../bitcoin-provider.js'

const SLOT = Symbol.for('orivon.internal-net')

interface Entry { readonly id: string, readonly name: string, readonly icon: string }
type Provider = {
  request: (method: unknown, params?: unknown) => Promise<{ jsonrpc: string, id: string, result?: unknown, error?: { code: number, message: string } }>
  addListener: (event: string, listener: () => void) => () => void
}

function pageWindow (options: { callerIsPage?: (exclude: unknown) => boolean, slot?: boolean } = {}): Record<string | symbol, unknown> {
  const target: Record<string | symbol, unknown> = {}
  if (options.slot !== false) target[SLOT] = Object.freeze({ callerIsPage: options.callerIsPage ?? (() => true) })
  return target
}

const ok = (result: unknown): BitcoinReply => ({ ok: true, result })
function bridgeOf (reply: BitcoinReply | (() => Promise<BitcoinReply>)): BitcoinBridge & { calls: Array<[string, unknown]> } {
  const calls: Array<[string, unknown]> = []
  return { calls, request: async (method, params) => { calls.push([method, params]); return typeof reply === 'function' ? await reply() : reply } }
}

const providerOf = (target: Record<string | symbol, unknown>): Provider => (target['OrivonProviders'] as { BitcoinProvider: Provider }).BitcoinProvider

describe('installBitcoinProvider', () => {
  it('defines window.OrivonProviders.BitcoinProvider writable and configurable, with read-only methods', () => {
    const target = pageWindow()
    installBitcoinProvider(bridgeOf(ok(null)), target)

    expect(Object.getOwnPropertyDescriptor(target, 'OrivonProviders')).toMatchObject({ writable: true, configurable: true })
    const namespace = target['OrivonProviders'] as object
    expect(Object.getOwnPropertyDescriptor(namespace, 'BitcoinProvider')).toMatchObject({ writable: true, configurable: true })
    const provider = providerOf(target)
    for (const name of ['request', 'addListener']) expect(Object.getOwnPropertyDescriptor(provider, name)).toMatchObject({ writable: false, configurable: false })
  })

  it('lists id OrivonProviders.BitcoinProvider, name Orivon and an svg data icon in btc_providers, made when no script made it first', () => {
    const target = pageWindow()
    installBitcoinProvider(bridgeOf(ok(null)), target)

    expect(Object.getOwnPropertyDescriptor(target, 'btc_providers')).toMatchObject({ writable: true, configurable: true })
    const list = target['btc_providers'] as Entry[]
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ id: 'OrivonProviders.BitcoinProvider', name: 'Orivon' })
    expect(list[0]?.icon).toMatch(/^data:image\/svg\+xml;base64,/)
    expect(Object.isFrozen(list[0])).toBe(true)
  })

  it('appends to a list another wallet made, and adds the entry once', () => {
    const target = pageWindow()
    const other = { id: 'xverse', name: 'Xverse', icon: 'data:,' }
    target['btc_providers'] = [other]
    installBitcoinProvider(bridgeOf(ok(null)), target)
    installBitcoinProvider(bridgeOf(ok(null)), target)

    const list = target['btc_providers'] as Entry[]
    expect(list[0]).toBe(other)
    expect(list.map((entry) => entry.id)).toEqual(['xverse', 'OrivonProviders.BitcoinProvider'])
  })

  it('leaves a list that is not an array alone and keeps the provider reachable by its id', () => {
    const target = pageWindow()
    const held = { not: 'a list' }
    target['btc_providers'] = held
    installBitcoinProvider(bridgeOf(ok(null)), target)
    expect(target['btc_providers']).toBe(held)
    expect(typeof providerOf(target).request).toBe('function')
  })

  it('does not throw when the list is frozen', () => {
    const target = pageWindow()
    target['btc_providers'] = Object.freeze([])
    expect(() => installBitcoinProvider(bridgeOf(ok(null)), target)).not.toThrow()
  })

  it('answers a request with a JSON-RPC result and passes the method and params to the bridge', async () => {
    const target = pageWindow()
    const bridge = bridgeOf(ok({ addresses: [{ address: 'bc1q' }] }))
    installBitcoinProvider(bridge, target)

    const response = await providerOf(target).request('getAddresses', { purposes: ['payment'] })

    expect(response).toEqual({ jsonrpc: '2.0', id: '1', result: { addresses: [{ address: 'bc1q' }] } })
    expect(bridge.calls).toEqual([['getAddresses', { purposes: ['payment'] }]])
  })

  it('numbers each response and passes null params as none, which is how the library asks getInfo', async () => {
    const target = pageWindow()
    const bridge = bridgeOf(ok({ version: '1.0' }))
    installBitcoinProvider(bridge, target)

    const first = await providerOf(target).request('getInfo', null)
    const second = await providerOf(target).request('getInfo')

    expect([first.id, second.id]).toEqual(['1', '2'])
    expect(bridge.calls).toEqual([['getInfo', undefined], ['getInfo', undefined]])
  })

  it('turns an error reply into a JSON-RPC error with its code, and never rejects', async () => {
    const target = pageWindow()
    installBitcoinProvider(bridgeOf({ ok: false, code: -32000, message: 'User rejected the request.' }), target)
    expect(await providerOf(target).request('signPsbt', { psbt: 'x' })).toEqual({ jsonrpc: '2.0', id: '1', error: { code: -32000, message: 'User rejected the request.' } })

    const broken = pageWindow()
    installBitcoinProvider({ request: async () => { throw new Error('boom') } }, broken)
    expect(await providerOf(broken).request('getInfo')).toEqual({ jsonrpc: '2.0', id: '1', error: { code: -32603, message: 'Internal error' } })

    const odd = pageWindow()
    installBitcoinProvider(bridgeOf('nonsense' as unknown as BitcoinReply), odd)
    expect(await providerOf(odd).request('getInfo')).toMatchObject({ error: { code: -32603 } })
  })

  it('answers a bridge that throws while being called with a params error, not a throw', async () => {
    const target = pageWindow()
    installBitcoinProvider({ request: () => { throw new Error('could not clone') } }, target)
    expect(await providerOf(target).request('getInfo', {})).toMatchObject({ error: { code: -32602 } })
  })

  it('refuses a method that is not a short non-empty string, and params that are not an object, without asking main', async () => {
    const target = pageWindow()
    const bridge = bridgeOf(ok(null))
    installBitcoinProvider(bridge, target)
    const provider = providerOf(target)

    for (const method of [undefined, 7, '', 'x'.repeat(65), {}]) expect(await provider.request(method)).toMatchObject({ error: { code: -32600 } })
    for (const params of ['text', 7, true]) expect(await provider.request('getInfo', params)).toMatchObject({ error: { code: -32602 } })
    expect(bridge.calls).toEqual([])
  })

  it('refuses every request when the page-caller check is absent, or says the call is not the page\'s', async () => {
    const bridge = bridgeOf(ok('secret'))
    const noSlot = pageWindow({ slot: false })
    installBitcoinProvider(bridge, noSlot)
    expect(await providerOf(noSlot).request('getInfo')).toMatchObject({ error: { code: -32002 } })

    const foreign = pageWindow({ callerIsPage: () => false })
    installBitcoinProvider(bridge, foreign)
    expect(await providerOf(foreign).request('getAddresses')).toMatchObject({ error: { code: -32002 } })

    const throwing = pageWindow({ callerIsPage: () => { throw new Error('x') } })
    installBitcoinProvider(bridge, throwing)
    expect(await providerOf(throwing).request('getAddresses')).toMatchObject({ error: { code: -32002 } })
    expect(bridge.calls).toEqual([])
  })

  it('reads the page-caller check once, so a slot planted later changes nothing', async () => {
    const target = pageWindow({ callerIsPage: () => false })
    const bridge = bridgeOf(ok('ok'))
    installBitcoinProvider(bridge, target)
    target[SLOT] = { callerIsPage: () => true }
    expect(await providerOf(target).request('getInfo')).toMatchObject({ error: { code: -32002 } })
    expect(bridge.calls).toEqual([])
  })

  it('accepts a listener and returns a function that removes it, because the wallet never changes under a page', () => {
    const target = pageWindow()
    installBitcoinProvider(bridgeOf(ok(null)), target)
    const off = providerOf(target).addListener('accountChange', () => {})
    expect(typeof off).toBe('function')
    expect(() => off()).not.toThrow()
  })
})
