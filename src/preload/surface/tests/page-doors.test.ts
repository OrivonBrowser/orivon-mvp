import { describe, expect, it, vi } from 'vitest'
import { installPageDoors } from '../page-doors.js'
import type { DoorBridge, DoorPollReply, DoorReply, DrawnDoor } from '../page-doors.js'

const SLOT = Symbol.for('orivon.internal-net')
type Fn = (...args: unknown[]) => Promise<any>

const door = (more: Partial<DrawnDoor> = {}): DrawnDoor => ({
  name: 'fixture',
  title: 'Fixture Wallet',
  icon: 'data:image/png;base64,AAAA',
  methods: ['request', 'sign', 'bit.send'],
  constants: { version: 2 },
  events: ['accountsChanged', 'disconnect'],
  failure: 'throws',
  declined: { code: 4001 },
  absent: { code: 4900 },
  ...more
})

function pageWindow (options: { callerIsPage?: () => boolean, slot?: boolean, events?: boolean } = {}): any {
  const target: any = options.events === true ? new EventTarget() : {}
  if (options.events === true) {
    target.CustomEvent = CustomEvent
    target.addEventListener = target.addEventListener.bind(target)
    target.dispatchEvent = target.dispatchEvent.bind(target)
  }
  target.structuredClone = structuredClone
  if (options.slot !== false) target[SLOT] = Object.freeze({ callerIsPage: options.callerIsPage ?? (() => true) })
  return target
}

function bridgeOf (reply: DoorReply | (() => Promise<DoorReply>), polls: DoorPollReply[] = []) {
  const calls: unknown[] = []
  let waits = 0
  const bridge: DoorBridge = {
    request: async (...sent) => { calls.push(sent); return typeof reply === 'function' ? await reply() : reply },
    wait: async () => { waits += 1; return polls.shift() ?? { kind: 'stop' } }
  }
  return { bridge, calls, waits: () => waits }
}
const ok = (result: unknown): DoorReply => ({ ok: true, result })

describe('a door drawn', () => {
  it('defines the name writable, with its functions, constants and nested names', async () => {
    const target = pageWindow()
    const b = bridgeOf(ok('r'))
    installPageDoors(b.bridge, [door()], target)
    expect(Object.getOwnPropertyDescriptor(target, 'fixture')).toMatchObject({ writable: true, configurable: true, enumerable: true })
    expect(target.fixture.version()).toBe(2)
    const { sign } = target.fixture
    await expect(sign('a', 1)).resolves.toBe('r')
    await target.fixture.bit.send('b')
    expect(b.calls).toEqual([['fixture', 'sign', ['a', 1]], ['fixture', 'bit.send', ['b']]])
    expect(Object.getOwnPropertyDescriptor(target.fixture, 'request')).toMatchObject({ writable: false, configurable: false })
    expect(Object.getOwnPropertyDescriptor(target.fixture, 'on')).toMatchObject({ writable: false, configurable: false })
  })

  it('never takes a name the window already has, and puts two doors of one object side by side', () => {
    const target = pageWindow()
    const own = { mine: true }
    target.fixture = own
    target.Taken = {}
    installPageDoors(bridgeOf(ok(null)).bridge, [door(), door({ name: 'Taken.One' }), door({ name: 'Ns.One' }), door({ name: 'Ns.Two' })], target)
    expect(target.fixture).toBe(own)
    expect(target.Taken).toEqual({})
    expect(Object.keys(target.Ns)).toEqual(['One', 'Two'])
  })

  it('refuses a call that is not the page\'s own, and every call where the check is missing', async () => {
    for (const target of [pageWindow({ callerIsPage: () => false }), pageWindow({ slot: false })]) {
      const b = bridgeOf(ok('r'))
      installPageDoors(b.bridge, [door()], target)
      await expect(target.fixture.sign()).rejects.toMatchObject({ code: 4001 })
      expect(b.calls).toEqual([])
    }
  })

  it('rejects with the code, words and data main answered', async () => {
    const target = pageWindow()
    installPageDoors(bridgeOf({ ok: false, code: 4100, message: 'Not authorized.', data: 'd' }).bridge, [door()], target)
    await expect(target.fixture.sign()).rejects.toMatchObject({ code: 4100, message: 'Not authorized.', data: 'd' })
  })

  it('says how the channel refused it in the door\'s codes, and hides what an internal failure was', async () => {
    for (const [reply, code] of [[{ ok: false, transport: 'denied' }, 4001], [{ ok: false, transport: 'limit' }, 4900], [{ ok: false, transport: 'internal' }, 4900]] as const) {
      const target = pageWindow()
      installPageDoors(bridgeOf(reply).bridge, [door()], target)
      await expect(target.fixture.sign()).rejects.toMatchObject({ code })
    }
    const target = pageWindow()
    installPageDoors(bridgeOf(async () => { throw new Error('/home/person/secret') }).bridge, [door()], target)
    await expect(target.fixture.sign()).rejects.toMatchObject({ code: 4900, message: 'Internal error' })
  })

  it('answers a JSON-RPC response for a door that says so, errors included', async () => {
    const target = pageWindow()
    installPageDoors(bridgeOf(ok(undefined)).bridge, [door({ failure: 'json-rpc' })], target)
    await expect(target.fixture.sign()).resolves.toEqual({ jsonrpc: '2.0', id: '1', result: null })
    const failing = pageWindow()
    installPageDoors(bridgeOf({ ok: false, code: -32000, message: 'no' }).bridge, [door({ failure: 'json-rpc' })], failing)
    await expect(failing.fixture.sign()).resolves.toEqual({ jsonrpc: '2.0', id: '1', error: { code: -32000, message: 'no' } })
  })
})

describe('a door\'s events', () => {
  it('waits only while something listens, and delivers each listener its own copy', async () => {
    const target = pageWindow()
    const b = bridgeOf(ok(null), [{ kind: 'events', events: [{ name: 'accountsChanged', value: ['a'] }, { name: 'disconnect', value: { code: 4900, message: 'gone' } }, { name: 'unlisted', value: 1 }] }])
    installPageDoors(b.bridge, [door()], target)
    await Promise.resolve()
    expect(b.waits()).toBe(0)
    const first = vi.fn((value: string[]) => { value.push('mine') })
    const second = vi.fn()
    const gone = vi.fn()
    target.fixture.on('accountsChanged', first)
    target.fixture.on('accountsChanged', second)
    target.fixture.on('disconnect', gone)
    await vi.waitFor(() => { expect(gone).toHaveBeenCalled() })
    expect(second).toHaveBeenCalledWith(['a'])
    expect(gone.mock.calls[0]?.[0]).toBeInstanceOf(Error)
    expect(gone.mock.calls[0]?.[0]).toMatchObject({ code: 4900, message: 'gone' })
  })

  it('waits a second between two answers, so a Crypto that always has an event for a page keeps neither it nor its own host busy', async () => {
    vi.useFakeTimers()
    try {
      const target = pageWindow()
      const always = Array.from({ length: 20 }, (): DoorPollReply => ({ kind: 'events', events: [{ name: 'accountsChanged', value: [] }] }))
      const b = bridgeOf(ok(null), always)
      installPageDoors(b.bridge, [door()], target)
      const heard = vi.fn()
      target.fixture.on('accountsChanged', heard)
      await vi.advanceTimersByTimeAsync(900)
      expect(heard).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(2_000)
      expect(heard).toHaveBeenCalledTimes(3)
      expect(b.waits()).toBe(3)
    } finally {
      vi.useRealTimers()
    }
  })

  it('takes no listener from a script that is not the page\'s own', async () => {
    const target = pageWindow({ callerIsPage: () => false })
    const b = bridgeOf(ok(null))
    installPageDoors(b.bridge, [door()], target)
    target.fixture.on('accountsChanged', () => {})
    expect(b.waits()).toBe(0)
  })
})

describe('the installer crossing into the page\'s world', () => {
  it('runs from its own source alone, as executeInMainWorld evaluates it', async () => {
    const rebuilt = new Function(`return (${installPageDoors.toString()})`)() as typeof installPageDoors
    const target = pageWindow()
    rebuilt(bridgeOf(ok('r'), [{ kind: 'events', events: [{ name: 'accountsChanged', value: [] }] }]).bridge, [door()], target)
    await expect(target.fixture.sign()).resolves.toBe('r')
    const heard = vi.fn()
    target.fixture.on('accountsChanged', heard)
    await vi.waitFor(() => { expect(heard).toHaveBeenCalled() })
  })
})

describe('the announce', () => {
  it('says the provider at load and again whenever the page asks', () => {
    const target = pageWindow({ events: true })
    const seen: any[] = []
    target.addEventListener('fixture:announce', (event: any) => { seen.push(event.detail) })
    installPageDoors(bridgeOf(ok(null)).bridge, [door({ announce: { event: 'fixture:announce', asks: 'fixture:ask', rdns: 'example.fixture' } })], target)
    target.dispatchEvent(new CustomEvent('fixture:ask'))
    expect(seen).toHaveLength(2)
    expect(seen[0].provider).toBe(target.fixture)
    expect(seen[0].info).toMatchObject({ name: 'Fixture Wallet', rdns: 'example.fixture', icon: 'data:image/png;base64,AAAA' })
    expect(Object.isFrozen(seen[0])).toBe(true)
  })

  it('adds itself to a list once and never replaces what is there', () => {
    const target = pageWindow()
    target.providers = [{ id: 'other' }]
    const announced = door({ announce: { list: 'providers' } })
    installPageDoors(bridgeOf(ok(null)).bridge, [announced], target)
    expect(target.providers.map((each: any) => each.id)).toEqual(['other', 'fixture'])
    const locked = pageWindow()
    locked.providers = 'not a list'
    installPageDoors(bridgeOf(ok(null)).bridge, [announced], locked)
    expect(locked.providers).toBe('not a list')
  })
})
