import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fail } from '../../../broker/errors.js'
import { ACCOUNT_CODE } from '../../../integrations/dependency-graph.js'
import type { ChannelAccountDoor } from '../channel.js'
import type { InboundCall } from '../channel.js'
import { NET, NODE, SITE, answersOf, callsOf, rig } from './channel-fakes.js'
import type { Rig } from './channel-fakes.js'

beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }) })
afterEach(() => { vi.useRealTimers() })

const settle = async (ms = 0): Promise<void> => { await vi.advanceTimersByTimeAsync(ms) }
const KEY = { scheme: 'secp256k1', path: "m/44'/9999'/0'/0/0" }
const PUBLIC_KEY = new Uint8Array(33).fill(2)

type DoorCall = Parameters<ChannelAccountDoor['call']>[0]

function door (answer: (call: DoorCall) => unknown = () => ({ ok: true, publicKey: PUBLIC_KEY }), offers: readonly string[] | null = ['accountGetKey', 'accountOperate']): { door: ChannelAccountDoor, calls: DoorCall[] } {
  const calls: DoorCall[] = []
  return { calls, door: { offers: () => offers, call: async (call) => { calls.push(call); return answer(call) } } }
}

function inbound (): InboundCall {
  const deadlineAt = Date.now() + 10_000
  return { code: NET, fn: 'getBlockHeight', args: [], depth: 1, deadlineAt, signal: new AbortController().signal, serves: { caller: SITE, depth: 1, deadlineAt } }
}

/** The document is asked for a call, which it is serving while it makes requests of its own. */
async function serving (r: Rig): Promise<number> {
  const settled = r.channel.call(inbound())
  settled.catch(() => {})
  await settle()
  return callsOf(r.sent).at(-1)?.id ?? 0
}

async function send (r: Rig, message: Record<string, unknown>): Promise<void> {
  r.channel.receive({ type: 'call-code', id: 1, code: ACCOUNT_CODE, fn: 'accountGetKey', args: ['', KEY], ...message } as never)
  await settle()
}

describe('the Account through the channel of a site\'s own integration', () => {
  it('answers a use of the Account with the door\'s functions, and with the broker\'s own answer when the door is not offered', async () => {
    const offered = rig({ account: door().door })
    offered.channel.receive({ type: 'use', id: 1, codes: [ACCOUNT_CODE] })
    await settle()
    expect(answersOf(offered.sent)).toEqual([{ type: 'answer', id: 1, ok: true, value: [{ code: ACCOUNT_CODE, functions: ['accountGetKey', 'accountOperate'], noDeadline: ['accountGetKey', 'accountOperate'] }] }])
    const closed = rig({ account: door(undefined, null).door })
    closed.channel.receive({ type: 'use', id: 1, codes: [ACCOUNT_CODE] })
    await settle()
    expect(answersOf(closed.sent)).toEqual([{ type: 'answer', id: 1, ok: true, value: [null] }])
  })

  it('answers a call of the Account from the door and never from the router', async () => {
    const r = rig({ account: door().door })
    const id = await serving(r)
    await send(r, { serving: id })
    expect(r.seen).toEqual([])
    expect(answersOf(r.sent)).toEqual([{ type: 'answer', id: 1, ok: true, value: { ok: true, publicKey: PUBLIC_KEY } }])
  })

  it('tells the door whom the chain serves: the root of the call being answered, one level deeper, with the integration as the caller', async () => {
    const seat = door()
    const r = rig({ account: seat.door })
    const id = await serving(r)
    await send(r, { serving: id })
    expect(seat.calls).toHaveLength(1)
    expect(seat.calls[0]?.serves?.caller).toBe(NODE)
    expect(seat.calls[0]?.serves?.onBehalfOf).toBe(SITE)
    expect(seat.calls[0]?.serves?.depth).toBe(2)
    expect(seat.calls[0]?.fn).toBe('accountGetKey')
  })

  it('tells the door the route of an instance in the chain it serves: the Account is asked on that route, and an own host\'s chain carries none', async () => {
    const seat = door()
    const instance = rig({ account: seat.door, route: 'socks5' })
    await send(instance, { serving: await serving(instance) })
    expect(seat.calls[0]?.serves?.tunnel).toBe('socks5')
    const own = rig({ account: seat.door })
    await send(own, { serving: await serving(own) })
    expect(seat.calls[1]?.serves?.tunnel).toBeUndefined()
  })

  it('tells the door of no one a call made on its own behalf serves', async () => {
    const seat = door()
    const r = rig({ account: seat.door })
    await send(r, {})
    expect(seat.calls[0]?.serves).toBeUndefined()
  })

  it('cannot name whom it serves: a message that names a call it is not serving is refused, and is no call on its own behalf', async () => {
    const seat = door()
    const r = rig({ account: seat.door })
    await send(r, { serving: 9999 })
    expect(seat.calls).toEqual([])
    expect(answersOf(r.sent).at(-1)).toMatchObject({ ok: false, code: 'closed' })
  })

  it('refuses a function the door does not offer, without reaching it', async () => {
    const seat = door()
    const r = rig({ account: seat.door })
    await send(r, { fn: 'accountCipher', args: ['', { scheme: 'secp256k1', path: KEY.path, peer: '', message: '', encrypt: true }] })
    expect(seat.calls).toEqual([])
    expect(answersOf(r.sent).at(-1)).toMatchObject({ ok: false, code: 'invalid' })
  })

  it('passes on the code the door refused with', async () => {
    const r = rig({ account: door(() => { throw fail('denied', 'the person did not allow it') }).door })
    await send(r, {})
    expect(answersOf(r.sent)).toEqual([{ type: 'answer', id: 1, ok: false, code: 'denied' }])
  })

  it('refuses an answer that does not have the shape the standard defines, as unavailable', async () => {
    const r = rig({ account: door(() => 'a key').door })
    await send(r, {})
    expect(answersOf(r.sent)).toEqual([{ type: 'answer', id: 1, ok: false, code: 'unavailable' }])
  })

  it('does not reach the door for another code, and answers the Account as before for a host with no door', async () => {
    const seat = door()
    const withDoor = rig({ account: seat.door })
    await send(withDoor, { code: NET, fn: 'getBlockHeight', args: [] })
    expect(seat.calls).toEqual([])
    const without = rig()
    await send(without, {})
    expect(answersOf(without.sent).at(-1)).toMatchObject({ ok: false })
  })
})

describe('the Account through that channel while the person has the Account\'s standard switched off', () => {
  /** A switch the test turns, and the standards each ask it refused, as the report is told. */
  function switched () {
    const off = new Set<string>()
    const refused: string[] = []
    return { off, refused, standardSwitch: { isOn: (moduleCode: string) => !off.has(moduleCode), refused: (moduleCode: string) => { refused.push(moduleCode) } } }
  }

  it('gives no handle for the Account, as for a code the browser does not describe, and gives it again when the switch is on', async () => {
    const { off, refused, standardSwitch } = switched()
    const r = rig({ account: door().door, standardSwitch })
    off.add(ACCOUNT_CODE)
    r.channel.receive({ type: 'use', id: 1, codes: [ACCOUNT_CODE] })
    await settle()
    expect(answersOf(r.sent)).toEqual([{ type: 'answer', id: 1, ok: true, value: [null] }])
    expect(refused).toEqual([ACCOUNT_CODE])

    off.delete(ACCOUNT_CODE)
    r.channel.receive({ type: 'use', id: 2, codes: [ACCOUNT_CODE] })
    await settle()
    expect(answersOf(r.sent).at(-1)).toEqual({ type: 'answer', id: 2, ok: true, value: [{ code: ACCOUNT_CODE, functions: ['accountGetKey', 'accountOperate'], noDeadline: ['accountGetKey', 'accountOperate'] }] })
  })

  it('refuses a call of the Account to the host the door is offered to, as unavailable, without reaching the door, and serves again when the switch is on', async () => {
    const { off, refused, standardSwitch } = switched()
    const seat = door()
    const r = rig({ account: seat.door, standardSwitch })
    off.add(ACCOUNT_CODE)
    await send(r, {})
    expect(seat.calls).toEqual([])
    expect(answersOf(r.sent)).toEqual([{ type: 'answer', id: 1, ok: false, code: 'unavailable' }])
    expect(refused).toEqual([ACCOUNT_CODE])

    off.delete(ACCOUNT_CODE)
    await send(r, { id: 2 })
    expect(seat.calls).toHaveLength(1)
    expect(answersOf(r.sent).at(-1)).toEqual({ type: 'answer', id: 2, ok: true, value: { ok: true, publicKey: PUBLIC_KEY } })
  })

  it('refuses a host the door is not offered to with the denial it always had, so only a holder is told why', async () => {
    const { off, refused, standardSwitch } = switched()
    const seat = door(undefined, null)
    const r = rig({ account: seat.door, standardSwitch })
    await send(r, {})
    const before = answersOf(r.sent).at(-1)
    off.add(ACCOUNT_CODE)
    await send(r, { id: 2 })
    expect(seat.calls).toEqual([])
    expect(before).toEqual({ type: 'answer', id: 1, ok: false, code: 'denied' })
    expect(answersOf(r.sent).at(-1)).toEqual({ type: 'answer', id: 2, ok: false, code: 'denied' })
    expect(refused).toEqual([])
  })

  it('withholds what a call the door was still answering came to when the switch went off meanwhile, as a denial', async () => {
    const { off, standardSwitch } = switched()
    const r = rig({ account: door(() => { off.add(ACCOUNT_CODE); return { ok: true, publicKey: PUBLIC_KEY } }).door, standardSwitch })
    await send(r, {})
    expect(answersOf(r.sent)).toEqual([{ type: 'answer', id: 1, ok: false, code: 'denied' }])
  })

  it('switches the Account and no other standard', async () => {
    const { off, standardSwitch } = switched()
    const seat = door()
    const r = rig({ account: seat.door, standardSwitch })
    off.add(NET)
    await send(r, {})
    expect(answersOf(r.sent).at(-1)).toMatchObject({ ok: true })
  })
})
