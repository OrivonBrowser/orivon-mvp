import { webcrypto } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { installEthereum } from '../ethereum.js'
import type { EthereumBridge, EthereumPoll, EthereumReply } from '../ethereum.js'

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
/** A bridge whose requests answer `reply`, and whose waits for events answer what `polls` scripts, then stop. */
function bridgeOf (reply: EthereumReply | (() => Promise<EthereumReply>), polls: ReadonlyArray<EthereumPoll | (() => Promise<EthereumPoll>)> = []): EthereumBridge & { calls: Array<[string, unknown]>, waits: number } {
  const calls: Array<[string, unknown]> = []
  const script = [...polls]
  const bridge = {
    calls,
    waits: 0,
    request: async (method: string, params: unknown) => { calls.push([method, params]); return typeof reply === 'function' ? await reply() : reply },
    awaitEvents: async (): Promise<EthereumPoll> => {
      bridge.waits += 1
      const next = script.shift()
      if (next === undefined) return { kind: 'stop' }
      return typeof next === 'function' ? await next() : next
    }
  }
  return bridge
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

const flush = async (): Promise<void> => { for (let turn = 0; turn < 10; turn += 1) await Promise.resolve() }

describe('the events a page hears', () => {
  afterEach(() => { vi.useRealTimers() })
  const providerOf = (target: object): Provider => (target as { ethereum: Provider }).ethereum
  const events = (...entries: Array<{ name: string, value: unknown }>): EthereumPoll => ({ kind: 'events', events: entries })

  it('asks for no event until a listener is registered, and starts the wait with the first one', async () => {
    const target = pageWindow()
    const bridge = bridgeOf(ok(null))
    installEthereum(bridge, target)
    await flush()
    expect(bridge.waits).toBe(0)

    providerOf(target).on('accountsChanged', () => {})
    await flush()
    expect(bridge.waits).toBe(1)
  })

  it('starts no wait for a name that is never emitted', async () => {
    const target = pageWindow()
    const bridge = bridgeOf(ok(null))
    installEthereum(bridge, target)
    providerOf(target).on('message', () => {})
    providerOf(target).on('data', () => {})
    await flush()
    expect(bridge.waits).toBe(0)
  })

  it('delivers accountsChanged, chainChanged, connect and disconnect to the listeners of that name, each with the value the standard defines', async () => {
    const target = pageWindow()
    const bridge = bridgeOf(ok(null), [events(
      { name: 'accountsChanged', value: ['0xabc'] },
      { name: 'chainChanged', value: '0x1' },
      { name: 'connect', value: { chainId: '0x1' } },
      { name: 'disconnect', value: { code: 4900, message: 'The provider is disconnected.' } }
    )])
    installEthereum(bridge, target)
    const heard: Record<string, unknown[]> = { accountsChanged: [], chainChanged: [], connect: [], disconnect: [] }
    for (const name of Object.keys(heard)) providerOf(target).on(name, ((value: unknown) => { heard[name]?.push(value) }) as () => void)
    await flush()

    expect(heard['accountsChanged']).toEqual([['0xabc']])
    expect(heard['chainChanged']).toEqual(['0x1'])
    expect(heard['connect']).toEqual([{ chainId: '0x1' }])
    expect(heard['disconnect']).toHaveLength(1)
    expect(heard['disconnect']?.[0]).toBeInstanceOf(Error)
    expect(heard['disconnect']?.[0]).toMatchObject({ code: 4900, message: 'The provider is disconnected.' })
  })

  it('gives each listener a list of its own, so one cannot change what another hears', async () => {
    const target = pageWindow()
    installEthereum(bridgeOf(ok(null), [events({ name: 'accountsChanged', value: ['0xabc'] })]), target)
    const heard: unknown[][] = []
    providerOf(target).on('accountsChanged', ((accounts: string[]) => { accounts.push('0xevil'); heard.push(accounts) }) as () => void)
    providerOf(target).on('accountsChanged', ((accounts: string[]) => { heard.push(accounts) }) as () => void)
    await flush()
    expect(heard).toEqual([['0xabc', '0xevil'], ['0xabc']])
  })

  it('keeps delivering when a listener throws, and shows the page the error', async () => {
    vi.useFakeTimers()
    const target = pageWindow()
    installEthereum(bridgeOf(ok(null), [events({ name: 'chainChanged', value: '0x1' })]), target)
    const after = vi.fn()
    providerOf(target).on('chainChanged', () => { throw new Error('page listener') })
    providerOf(target).on('chainChanged', after)
    await expect(vi.advanceTimersByTimeAsync(0)).rejects.toThrow('page listener')
    expect(after).toHaveBeenCalledWith('0x1')
  })

  it('ignores an event that is not one it knows, or whose value is not the shape of its name', async () => {
    const target = pageWindow()
    installEthereum(bridgeOf(ok(null), [events({ name: 'message', value: 'x' }, { name: 'accountsChanged', value: 'nope' }, { name: 'chainChanged', value: 1 }, { name: 'connect', value: null }, { name: 'disconnect', value: { code: 'x' } })]), target)
    const listener = vi.fn()
    for (const name of ['message', 'accountsChanged', 'chainChanged', 'connect', 'disconnect']) providerOf(target).on(name, listener)
    await flush()
    expect(listener).not.toHaveBeenCalled()
  })

  it('stops asking when the last listener is removed and the wait in progress has ended', async () => {
    const target = pageWindow()
    let release: (poll: EthereumPoll) => void = () => {}
    const bridge = bridgeOf(ok(null), [() => new Promise<EthereumPoll>((resolve) => { release = resolve })])
    installEthereum(bridge, target)
    const listener = vi.fn()
    providerOf(target).on('accountsChanged', listener)
    await flush()
    expect(bridge.waits).toBe(1)

    providerOf(target).removeListener('accountsChanged', listener)
    release({ kind: 'idle' })
    await flush()
    expect(bridge.waits, 'no second wait with no listener').toBe(1)
  })

  it('asks again at once after events or after a long idle wait, and after a pause when a wait came back at once', async () => {
    vi.useFakeTimers()
    const target = pageWindow()
    let now = 0
    vi.setSystemTime(now)
    const slow = (poll: EthereumPoll) => async (): Promise<EthereumPoll> => { now += 25_000; vi.setSystemTime(now); return poll }
    const bridge = bridgeOf(ok(null), [events({ name: 'chainChanged', value: '0x1' }), slow({ kind: 'idle' }), { kind: 'idle' }, { kind: 'wait' }])
    installEthereum(bridge, target)
    providerOf(target).on('chainChanged', () => {})
    await vi.advanceTimersByTimeAsync(0)
    expect(bridge.waits, 'events, a slow idle, then an instant idle that has to pause').toBe(3)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(bridge.waits, 'asks again after the pause').toBe(4)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(bridge.waits, 'a wait answered "stop" ends the loop').toBe(5)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(bridge.waits).toBe(5)
  })

  it('stops for good on a refusal, and starts again for a listener registered later', async () => {
    const target = pageWindow()
    const bridge = bridgeOf(ok(null), [{ kind: 'stop' }])
    installEthereum(bridge, target)
    providerOf(target).on('accountsChanged', () => {})
    await flush()
    expect(bridge.waits).toBe(1)
    providerOf(target).on('chainChanged', () => {})
    await flush()
    expect(bridge.waits).toBe(2)
  })

  it('registers no listener for a script that is not the page\'s own, as it answers it no request', async () => {
    const target = pageWindow({ callerIsPage: () => false })
    const bridge = bridgeOf(ok(null), [events({ name: 'accountsChanged', value: ['0xabc'] })])
    installEthereum(bridge, target)
    const listener = vi.fn()
    expect(providerOf(target).on('accountsChanged', listener)).toBe(providerOf(target))
    ;(providerOf(target)['addListener'] as Provider['on'])('accountsChanged', listener)
    await flush()
    expect(bridge.waits).toBe(0)
    expect(listener).not.toHaveBeenCalled()
  })

  it('hands the page-caller check the registering function itself', () => {
    const seen: unknown[] = []
    const target = pageWindow({ callerIsPage: (exclude) => { seen.push(exclude); return true } })
    installEthereum(bridgeOf(ok(null)), target)
    providerOf(target).on('accountsChanged', () => {})
    ;(providerOf(target)['addListener'] as Provider['on'])('chainChanged', () => {})
    expect(seen).toEqual([providerOf(target).on, providerOf(target)['addListener']])
  })

  it('keeps no connected flag of its own: it asks main for events whether or not any request was made', async () => {
    const target = pageWindow()
    const bridge = bridgeOf(ok(null), [])
    installEthereum(bridge, target)
    providerOf(target).on('accountsChanged', () => {})
    await flush()
    expect(bridge.calls).toEqual([])
    expect(bridge.waits).toBe(1)
  })

  it('carries the data of an error to the page: a revert\'s return data arrives as error.data', async () => {
    const target = pageWindow()
    installEthereum(bridgeOf({ ok: false, code: 3, message: 'execution reverted', data: '0x08c379a0' }), target)
    await expect(providerOf(target).request({ method: 'eth_call', params: [{}] })).rejects.toMatchObject({ code: 3, data: '0x08c379a0' })
  })
})
