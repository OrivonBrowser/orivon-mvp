import { webcrypto } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { installEthereum } from '../ethereum.js'
import type { EthereumBridge, EthereumReply } from '../ethereum.js'

const SLOT = Symbol.for('orivon.internal-net')
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

interface Announce { readonly info: { uuid: string, name: string, icon: string, rdns: string }, readonly provider: unknown }
type Provider = {
  request: (args: unknown) => Promise<unknown>
  on: (event: string, listener: () => void) => unknown
  removeListener: (event: string, listener: () => void) => unknown
  [key: string]: unknown
}

/** A page's window as far as the installer touches it. `randomUUID` is absent on purpose: a plain http page has none. */
function pageWindow (options: { callerIsPage?: (exclude: unknown) => boolean, slot?: boolean, getRandomValues?: boolean } = {}): EventTarget & Record<string | symbol, unknown> {
  const target = new EventTarget() as EventTarget & Record<string | symbol, unknown>
  target.CustomEvent = CustomEvent
  if (options.getRandomValues !== false) target.crypto = { getRandomValues: (bytes: Uint8Array) => webcrypto.getRandomValues(bytes) }
  if (options.slot !== false) target[SLOT] = Object.freeze({ callerIsPage: options.callerIsPage ?? (() => true) })
  return target
}

const ok = (result: unknown): EthereumReply => ({ ok: true, result })
function bridgeOf (reply: EthereumReply | (() => Promise<EthereumReply>)): EthereumBridge & { calls: Array<[string, unknown]> } {
  const calls: Array<[string, unknown]> = []
  return { calls, request: async (method, params) => { calls.push([method, params]); return typeof reply === 'function' ? await reply() : reply } }
}

function announced (target: EventTarget): Announce[] {
  const seen: Announce[] = []
  target.addEventListener('eip6963:announceProvider', (event) => { seen.push((event as CustomEvent<Announce>).detail) })
  return seen
}

describe('installEthereum', () => {
  it('defines window.ethereum writable and configurable, with no isMetaMask and an extensible provider', () => {
    const target = pageWindow()
    installEthereum(bridgeOf(ok(null)), target)

    const descriptor = Object.getOwnPropertyDescriptor(target, 'ethereum')
    expect(descriptor).toMatchObject({ writable: true, configurable: true })
    const provider = descriptor?.value as Provider
    expect('isMetaMask' in provider).toBe(false)
    expect(Object.isExtensible(provider)).toBe(true)
    for (const name of ['request', 'on', 'removeListener']) expect(Object.getOwnPropertyDescriptor(provider, name)).toMatchObject({ writable: false, configurable: false })
    // A library sets this flag on the provider it finds; in strict mode (this file is a module) a frozen object would throw.
    expect(() => { provider['autoRefreshOnNetworkChange'] = false }).not.toThrow()
    expect(() => { (provider as { request: unknown }).request = () => {} }).toThrow(TypeError)
  })

  it('lets another wallet replace window.ethereum and still announces this provider from its own closure', () => {
    const target = pageWindow()
    const seen = announced(target)
    installEthereum(bridgeOf(ok(null)), target)
    const own = (target['ethereum'] as Provider)
    target['ethereum'] = { request: async () => 'someone else' }

    target.dispatchEvent(new CustomEvent('eip6963:requestProvider'))

    expect(seen.length).toBeGreaterThanOrEqual(2)
    expect(seen.at(-1)?.provider).toBe(own)
    expect(seen.at(-1)?.provider).not.toBe(target['ethereum'])
  })

  it('announces name Orivon, rdns org.orivon, an svg data icon and a frozen detail, at install and on each request', () => {
    const target = pageWindow()
    const seen = announced(target)
    installEthereum(bridgeOf(ok(null)), target)
    expect(seen).toHaveLength(1)

    target.dispatchEvent(new Event('eip6963:requestProvider'))

    expect(seen).toHaveLength(2)
    const [detail] = seen
    expect(detail?.info).toMatchObject({ name: 'Orivon', rdns: 'org.orivon' })
    expect(detail?.info.icon.startsWith('data:image/svg+xml;base64,')).toBe(true)
    expect(Object.isFrozen(detail)).toBe(true)
    expect(Object.isFrozen(detail?.info)).toBe(true)
    expect(detail?.info.uuid).toMatch(UUID)
  })

  it('takes the announce uuid from getRandomValues, fresh for each document, when the window has no randomUUID', () => {
    const first = pageWindow()
    const second = pageWindow()
    const seenFirst = announced(first)
    const seenSecond = announced(second)
    expect((first['crypto'] as Record<string, unknown>)['randomUUID']).toBeUndefined()

    installEthereum(bridgeOf(ok(null)), first)
    installEthereum(bridgeOf(ok(null)), second)

    expect(seenFirst[0]?.info.uuid).toMatch(UUID)
    expect(seenSecond[0]?.info.uuid).toMatch(UUID)
    expect(seenFirst[0]?.info.uuid).not.toBe(seenSecond[0]?.info.uuid)
  })

  it('still installs window.ethereum when the window has no crypto at all', () => {
    const target = pageWindow({ getRandomValues: false })
    const seen = announced(target)
    expect(() => { installEthereum(bridgeOf(ok(null)), target) }).not.toThrow()
    expect(target['ethereum']).toBeDefined()
    expect(seen[0]?.info.uuid).toMatch(UUID)
  })

  it('still defines window.ethereum on a window that cannot dispatch events', () => {
    const target = { CustomEvent, [SLOT]: { callerIsPage: () => true } } as unknown as object
    installEthereum(bridgeOf(ok(null)), target)
    expect((target as Record<string, unknown>)['ethereum']).toBeDefined()
  })
})

describe('provider.request', () => {
  const provider = (target: object): Provider => (target as { ethereum: Provider }).ethereum

  it('sends the method and params over the bridge and resolves the result', async () => {
    const target = pageWindow()
    const bridge = bridgeOf(ok('0x1'))
    installEthereum(bridge, target)

    await expect(provider(target).request({ method: 'eth_chainId' })).resolves.toBe('0x1')
    await expect(provider(target).request({ method: 'personal_sign', params: ['0x00', '0xabc'] })).resolves.toBe('0x1')

    expect(bridge.calls).toEqual([['eth_chainId', undefined], ['personal_sign', ['0x00', '0xabc']]])
  })

  it('rejects with the error code and words the main process answered', async () => {
    const target = pageWindow()
    installEthereum(bridgeOf({ ok: false, code: 4001, message: 'User rejected the request.' }), target)

    await expect(provider(target).request({ method: 'eth_requestAccounts' })).rejects.toMatchObject({ code: 4001, message: 'User rejected the request.' })
  })

  it('rejects with -32603 when the bridge fails or answers something that is not a reply', async () => {
    const failing = pageWindow()
    installEthereum(bridgeOf(async () => { throw new Error('ipc') }), failing)
    await expect(provider(failing).request({ method: 'eth_chainId' })).rejects.toMatchObject({ code: -32603 })

    const odd = pageWindow()
    installEthereum(bridgeOf(() => Promise.resolve(undefined as unknown as EthereumReply)), odd)
    await expect(provider(odd).request({ method: 'eth_chainId' })).rejects.toMatchObject({ code: -32603 })
  })

  it('rejects a malformed argument with -32602 before anything is sent', async () => {
    const target = pageWindow()
    const bridge = bridgeOf(ok(null))
    installEthereum(bridge, target)

    for (const args of [undefined, null, 'eth_chainId', ['eth_chainId'], {}, { method: '' }, { method: 7 }, { method: 'x'.repeat(65) }, { method: 'eth_chainId', params: 'a' }, { method: 'eth_chainId', params: null }]) {
      await expect(provider(target).request(args)).rejects.toMatchObject({ code: -32602 })
    }
    expect(bridge.calls).toEqual([])
  })

  it('rejects with -32602 when reading the argument throws', async () => {
    const target = pageWindow()
    installEthereum(bridgeOf(ok(null)), target)
    const hostile = { get method (): string { throw new Error('page getter') } }

    await expect(provider(target).request(hostile)).rejects.toMatchObject({ code: -32602 })
  })

  it('refuses every call, with 4100, when the page-caller check says the caller is not the page', async () => {
    const target = pageWindow({ callerIsPage: () => false })
    const bridge = bridgeOf(ok('0x1'))
    installEthereum(bridge, target)

    await expect(provider(target).request({ method: 'eth_chainId' })).rejects.toMatchObject({ code: 4100 })
    expect(bridge.calls).toEqual([])
  })

  it('refuses every call, with 4100, when the window has no internal-net slot', async () => {
    const target = pageWindow({ slot: false })
    const bridge = bridgeOf(ok('0x1'))
    installEthereum(bridge, target)

    await expect(provider(target).request({ method: 'eth_chainId' })).rejects.toMatchObject({ code: 4100 })
    expect(bridge.calls).toEqual([])
  })

  it('reads the page-caller check once, at install, so a later plant under the registered symbol grants nothing', async () => {
    const target = pageWindow({ callerIsPage: () => false })
    const bridge = bridgeOf(ok('0x1'))
    installEthereum(bridge, target)
    Reflect.defineProperty(target, SLOT, { value: { callerIsPage: () => true }, configurable: true })

    await expect(provider(target).request({ method: 'eth_chainId' })).rejects.toMatchObject({ code: 4100 })
    expect(bridge.calls).toEqual([])
  })

  it('hands the page-caller check the request function itself, so the stack is read from the page that called it', async () => {
    const seen: unknown[] = []
    const target = pageWindow({ callerIsPage: (exclude) => { seen.push(exclude); return true } })
    installEthereum(bridgeOf(ok('0x1')), target)

    await provider(target).request({ method: 'eth_chainId' })

    expect(seen).toEqual([provider(target).request])
  })
})

describe('provider listeners', () => {
  it('accepts on, addListener, removeListener and off without delivering anything yet, and chains', () => {
    const target = pageWindow()
    installEthereum(bridgeOf(ok(null)), target)
    const provider = (target as unknown as { ethereum: Provider }).ethereum
    const listener = vi.fn()

    expect(provider.on('accountsChanged', listener)).toBe(provider)
    expect((provider['addListener'] as Provider['on'])('chainChanged', listener)).toBe(provider)
    expect(provider.removeListener('accountsChanged', listener)).toBe(provider)
    expect((provider['off'] as Provider['on'])('chainChanged', listener)).toBe(provider)
    expect(() => provider.on(7 as unknown as string, 'nope' as unknown as () => void)).not.toThrow()
    expect(listener).not.toHaveBeenCalled()
  })
})
