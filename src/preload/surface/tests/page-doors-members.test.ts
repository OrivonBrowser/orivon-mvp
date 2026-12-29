// The members of a door that a page of an older kind reads, held against what MetaMask's provider does in the same case.
import { describe, expect, it, vi } from 'vitest'
import { installPageDoors } from '../page-doors.js'
import type { DoorBridge, DoorPollReply, DoorReply, DrawnDoor } from '../page-doors.js'

const SLOT = Symbol.for('orivon.internal-net')

const door: DrawnDoor = {
  name: 'ethereum',
  title: 'Fixture Wallet',
  icon: 'data:image/png;base64,AAAA',
  methods: ['request'],
  events: ['accountsChanged', 'chainChanged', 'networkChanged', 'connect', 'disconnect', 'message'],
  values: {
    chainId: { read: 'eth_chainId', event: 'chainChanged' },
    networkVersion: { read: 'net_version', event: 'networkChanged' },
    selectedAddress: { read: 'eth_accounts', also: ['eth_requestAccounts'], clears: ['wallet_revokePermissions'], event: 'accountsChanged', first: true }
  },
  connection: { says: 'isConnected', value: 'chainId', up: 'connect', down: 'disconnect' },
  older: {
    enable: 'eth_requestAccounts',
    send: true,
    now: { eth_accounts: { list: 'selectedAddress' }, eth_coinbase: { value: 'selectedAddress' }, net_version: { value: 'networkVersion' }, eth_uninstallFilter: { answer: true, sends: true } },
    resolves: { '_metamask.isUnlocked': true }
  },
  initialized: true,
  failure: 'throws',
  declined: { code: 4001 },
  absent: { code: 4900 }
}

interface Rig {
  readonly target: any
  readonly provider: any
  readonly asked: string[]
  readonly polls: DoorPollReply[]
  readonly state: { accounts: string[], chain: string | undefined }
  readonly waits: () => number
}

function rig (options: { accounts?: string[], chain?: string | undefined, callerIsPage?: () => boolean, extra?: Partial<DrawnDoor>, events?: boolean } = {}): Rig {
  const target: any = new EventTarget()
  target.CustomEvent = CustomEvent
  target.addEventListener = target.addEventListener.bind(target)
  target.dispatchEvent = target.dispatchEvent.bind(target)
  target.structuredClone = structuredClone
  target[SLOT] = Object.freeze({ callerIsPage: options.callerIsPage ?? (() => true) })
  const asked: string[] = []
  const polls: DoorPollReply[] = []
  const state = { accounts: options.accounts ?? [], chain: 'chain' in options ? options.chain : '0x1' }
  let waits = 0
  const bridge: DoorBridge = {
    async request (_door, _method, args) {
      const { method } = args[0] as { method: string }
      asked.push(method)
      const reply = (result: unknown): DoorReply => ({ ok: true, result })
      if (method === 'eth_chainId') return state.chain === undefined ? { ok: false, code: 4900, message: 'gone' } : reply(state.chain)
      if (method === 'net_version') return state.chain === undefined ? { ok: false, code: 4900, message: 'gone' } : reply(String(Number(state.chain)))
      if (method === 'eth_accounts') return reply(state.accounts)
      if (method === 'eth_requestAccounts') return reply(['0xaa'])
      if (method === 'wallet_revokePermissions' || method === 'eth_uninstallFilter') return reply(null)
      if (method === 'fail') return { ok: false, code: 4100, message: 'Not authorized.', data: 'd' }
      return reply(`${method}!`)
    },
    async wait () {
      waits += 1
      const next = polls.shift()
      if (next !== undefined) return next
      await new Promise((resolve) => { setTimeout(resolve, 20) })
      return { kind: 'idle' }
    }
  }
  installPageDoors(bridge, [{ ...door, ...options.extra }], target)
  return { target, provider: target.ethereum, asked, polls, state, waits: () => waits }
}

const settled = async (): Promise<void> => { await new Promise((resolve) => { setTimeout(resolve, 5) }) }

describe('the values a page reads at once', () => {
  it('asks nothing until the page touches the provider, then is null until answered', async () => {
    const at = rig()
    await settled()
    expect(at.asked).toEqual([])
    expect(at.provider.chainId).toBeNull()
    expect(at.asked).toEqual(['eth_chainId', 'net_version', 'eth_accounts'])
    await settled()
    expect([at.provider.chainId, at.provider.networkVersion, at.provider.selectedAddress]).toEqual(['0x1', '1', null])
  })

  it('takes the answer of a connect before the page reads it, says accountsChanged, and is null again after a revoke', async () => {
    const at = rig()
    const changed = vi.fn()
    at.provider.on('accountsChanged', changed)
    await settled()
    await at.provider.request({ method: 'eth_requestAccounts' })
    expect(at.provider.selectedAddress).toBe('0xaa')
    expect(changed).toHaveBeenLastCalledWith(['0xaa'])
    await at.provider.request({ method: 'wallet_revokePermissions' })
    expect(at.provider.selectedAddress).toBeNull()
    expect(changed).toHaveBeenLastCalledWith([])
  })

  it('cannot be set, and tells a script that is not the page\'s own nothing', async () => {
    const at = rig({ callerIsPage: () => false })
    expect(() => { at.provider.chainId = '0x2' }).toThrow(TypeError)
    expect(at.provider.chainId).toBeNull()
    expect(at.asked).toEqual([])
  })

  it('follows the events, and says each change once however it was learned', async () => {
    const at = rig()
    const chain = vi.fn()
    const network = vi.fn()
    at.provider.on('chainChanged', chain)
    at.provider.on('networkChanged', network)
    await settled()
    at.polls.push({ kind: 'events', events: [{ name: 'chainChanged', value: '0x1' }, { name: 'chainChanged', value: '0x5' }, { name: 'networkChanged', value: '5' }] })
    await vi.waitFor(() => { expect(at.provider.chainId).toBe('0x5') }, 3_000)
    expect(chain.mock.calls).toEqual([['0x5']])
    expect(network.mock.calls).toEqual([['5']])
    expect(at.provider.networkVersion).toBe('5')
  })
})

describe('the connection', () => {
  it('says connect once when the chain is first known, and is connected before and after a disconnect as they say', async () => {
    const at = rig()
    const connect = vi.fn()
    const disconnect = vi.fn()
    at.provider.on('connect', connect)
    at.provider.on('disconnect', disconnect)
    expect(at.provider.isConnected()).toBe(true)
    await settled()
    await at.provider.request({ method: 'eth_chainId' })
    expect(connect.mock.calls).toEqual([[{ chainId: '0x1' }]])
    at.polls.push({ kind: 'events', events: [{ name: 'disconnect', value: { code: 4900, message: 'gone' } }] })
    await vi.waitFor(() => { expect(disconnect).toHaveBeenCalled() }, 3_000)
    expect(disconnect.mock.calls[0]?.[0]).toBeInstanceOf(Error)
    expect(at.provider.isConnected()).toBe(false)
    at.polls.push({ kind: 'events', events: [{ name: 'connect', value: { chainId: '0x1' } }] })
    await vi.waitFor(() => { expect(connect).toHaveBeenCalledTimes(2) }, 3_000)
    expect(at.provider.isConnected()).toBe(true)
  })

  it('says no connect while no node answers the chain', async () => {
    const at = rig({ chain: undefined })
    const connect = vi.fn()
    at.provider.on('connect', connect)
    await settled()
    expect(connect).not.toHaveBeenCalled()
    expect(at.provider.chainId).toBeNull()
  })
})

describe('the older ways to ask', () => {
  it('enable resolves the accounts', async () => {
    await expect(rig().provider.enable()).resolves.toEqual(['0xaa'])
  })

  it('send(method, params) resolves a response and rejects with the error', async () => {
    const { provider } = rig()
    await expect(provider.send('x_one', [1])).resolves.toMatchObject({ jsonrpc: '2.0', result: 'x_one!' })
    await expect(provider.send('fail')).rejects.toMatchObject({ code: 4100, data: 'd' })
  })

  it('send(payload, callback) and sendAsync answer the callback with the error and the response', async () => {
    const { provider } = rig()
    for (const name of ['send', 'sendAsync']) {
      const good = vi.fn()
      provider[name]({ id: 7, method: 'x_two' }, good)
      await vi.waitFor(() => { expect(good).toHaveBeenCalledWith(null, { id: 7, jsonrpc: '2.0', result: 'x_two!' }) })
      const bad = vi.fn()
      provider[name]({ id: 8, method: 'fail' }, bad)
      await vi.waitFor(() => { expect(bad).toHaveBeenCalled() })
      expect(bad.mock.calls[0]?.[0]).toMatchObject({ code: 4100 })
      expect(bad.mock.calls[0]?.[1]).toEqual({ id: 8, jsonrpc: '2.0', error: { code: 4100, message: 'Not authorized.', data: 'd' } })
    }
  })

  it('sendAsync takes a list and answers a list, failures inside it', async () => {
    const done = vi.fn()
    rig().provider.sendAsync([{ id: 1, method: 'x_a' }, { id: 2, method: 'fail' }], done)
    await vi.waitFor(() => { expect(done).toHaveBeenCalled() })
    expect(done.mock.calls[0]).toEqual([null, [{ id: 1, jsonrpc: '2.0', result: 'x_a!' }, { id: 2, jsonrpc: '2.0', error: { code: 4100, message: 'Not authorized.', data: 'd' } }]])
  })

  it('send(payload) answers at once what the page holds, and throws for anything else', async () => {
    const at = rig({ accounts: ['0xbb'] })
    const ask = (method: string): unknown => at.provider.send({ id: 3, jsonrpc: '2.0', method })
    at.provider.chainId // eslint-disable-line no-unused-expressions
    await settled()
    expect(ask('eth_accounts')).toEqual({ id: 3, jsonrpc: '2.0', result: ['0xbb'] })
    expect(ask('eth_coinbase')).toMatchObject({ result: '0xbb' })
    expect(ask('net_version')).toMatchObject({ result: '1' })
    expect(ask('eth_uninstallFilter')).toMatchObject({ result: true })
    expect(at.asked).toContain('eth_uninstallFilter')
    expect(() => ask('eth_getBalance')).toThrow(/callback/)
  })

  it('checks the caller of every one', async () => {
    const at = rig({ callerIsPage: () => false })
    await expect(at.provider.enable()).rejects.toMatchObject({ code: 4001 })
    await expect(at.provider.send('x')).rejects.toMatchObject({ code: 4001 })
    const done = vi.fn()
    at.provider.sendAsync({ method: 'x' }, done)
    await vi.waitFor(() => { expect(done).toHaveBeenCalled() })
    expect(done.mock.calls[0]?.[0]).toMatchObject({ code: 4001 })
    expect(() => at.provider.send({ method: 'eth_accounts' })).toThrow()
    expect(at.asked).toEqual([])
  })

  it('resolves _metamask.isUnlocked', async () => {
    await expect(rig().provider._metamask.isUnlocked()).resolves.toBe(true)
  })
})

describe('the event emitter', () => {
  const heard = (at: Rig, value: unknown): void => { at.polls.push({ kind: 'events', events: [{ name: 'message', value }] }) }

  it('once, prepend, counts and removal act as an emitter\'s', async () => {
    const at = rig()
    const order: string[] = []
    const once = (): void => { order.push('once') }
    const last = (): void => { order.push('on') }
    at.provider.on('message', last).once('message', once).prependListener('message', () => { order.push('first') })
    at.provider.prependOnceListener('message', () => { order.push('firstOnce') })
    expect(at.provider.listenerCount('message')).toBe(4)
    expect(at.provider.listeners('message')).toContain(once)
    expect(at.provider.rawListeners('message')).not.toContain(once)
    expect(at.provider.eventNames()).toEqual(['message'])
    heard(at, 1)
    await vi.waitFor(() => { expect(order).toEqual(['firstOnce', 'first', 'on', 'once']) }, 3_000)
    expect(at.provider.listenerCount('message')).toBe(2)
    at.provider.once('message', once)
    at.provider.removeListener('message', once)
    expect(at.provider.listenerCount('message')).toBe(2)
    at.provider.removeAllListeners()
    expect(at.provider.eventNames()).toEqual([])
  })

  it('takes listeners of any name without throwing, and emit calls them', () => {
    const { provider } = rig()
    const own = vi.fn()
    expect(() => provider.on('notification', own).once('data', own).addListener('close', own)).not.toThrow()
    expect(provider.emit('notification', 1, 2)).toBe(true)
    expect(own).toHaveBeenCalledWith(1, 2)
    expect(provider.emit('unheard')).toBe(false)
    expect(provider.setMaxListeners(3).getMaxListeners()).toBe(3)
  })
})

describe('what web3.js asks of a provider', () => {
  it('is an async request, and a callback beside the payload does not stop the call', async () => {
    const { provider } = rig()
    expect(provider.request.constructor.name).toBe('AsyncFunction')
    await expect(provider.request({ method: 'x_w' }, () => {})).resolves.toBe('x_w!')
  })
})

describe('what a page may do to the provider', () => {
  it('adds a member of its own, and calls request through a Proxy of it, but cannot swap request', async () => {
    const { provider } = rig()
    provider.mine = 1
    expect(provider.mine).toBe(1)
    const seen: unknown[] = []
    const wrapped = new Proxy(provider.request, { apply (target, self, args) { seen.push(args[0]); return Reflect.apply(target, self, args) } })
    await expect(wrapped({ method: 'x_p' })).resolves.toBe('x_p!')
    expect(seen).toEqual([{ method: 'x_p' }])
    expect(Reflect.set(provider, 'request', wrapped)).toBe(false)
    expect(() => { Object.defineProperty(provider, 'request', { value: wrapped }) }).toThrow(TypeError)
    expect(provider.request).not.toBe(wrapped)
    const outer = new Proxy(provider, { get: (target, name) => Reflect.get(target, name) })
    await expect(outer.request({ method: 'x_q' })).resolves.toBe('x_q!')
    // A wallet kit answers a request of its own through a Proxy of the whole provider.
    const kit = new Proxy(provider, { get: (target, name) => name === 'request' ? wrapped : Reflect.get(target, name) })
    await expect(kit.request({ method: 'x_k' })).resolves.toBe('x_k!')
    expect(seen.at(-1)).toEqual({ method: 'x_k' })
  })
})

describe('ethereum#initialized', () => {
  it('is said once, after the name is in place', () => {
    const target: any = new EventTarget()
    target.CustomEvent = CustomEvent
    target.addEventListener = target.addEventListener.bind(target)
    target.dispatchEvent = target.dispatchEvent.bind(target)
    const seen: unknown[] = []
    target.addEventListener('ethereum#initialized', () => { seen.push(target.ethereum) })
    installPageDoors({ request: async () => ({ ok: true, result: null }), wait: async () => ({ kind: 'stop' }) }, [door], target)
    expect(seen).toEqual([target.ethereum])
  })
})
