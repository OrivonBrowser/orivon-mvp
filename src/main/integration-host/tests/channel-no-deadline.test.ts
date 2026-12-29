// A call whose function reaches an Account and declares no deadline has no timer in the channel: only the asker, the document, the person and the host end it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fail } from '../../../broker/errors.js'
import type { Principal } from '../../../broker/policy/principal.js'
import { ACCOUNT_CODE } from '../../../integrations/dependency-graph.js'
import { NO_DEADLINE } from '../../../standards/call-context.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { callsInFlight } from '../calls-in-flight.js'
import type { ChannelAccountDoor, InboundCall } from '../channel.js'
import type { ChannelAgentDoor } from '../channel-agent.js'
import { NET, NODE, SITE, answersOf, callsOf, rig } from './channel-fakes.js'
import type { Rig } from './channel-fakes.js'

beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }) })
afterEach(() => { vi.useRealTimers() })

const settle = async (ms = 0): Promise<void> => { await vi.advanceTimersByTimeAsync(ms) }
const LONG = 6 * 60 * 60_000

/** The fixture module with `getBlockHeight` a function of an Account that declares no deadline; `getUTXOs` keeps its twenty seconds. */
function accountModule (): Record<string, any> {
  const module = moduleJson()
  module.functions.getBlockHeight.effect = 'account'
  delete module.functions.getBlockHeight.deadlineMs
  return module
}

function inbound (deadlineAt: number, signal: AbortSignal = new AbortController().signal): InboundCall {
  return { code: NET, fn: 'getBlockHeight', args: [], depth: 1, deadlineAt, signal, serves: { caller: SITE, depth: 1, deadlineAt } }
}

/** Asks the document for a call and waits until it was sent; returns the call's id and the promise of its end. */
async function ask (r: Rig, deadlineAt: number, signal?: AbortSignal): Promise<{ id: number, settled: Promise<unknown> }> {
  const settled = r.channel.call(inbound(deadlineAt, signal))
  settled.catch(() => {})
  await settle()
  return { id: callsOf(r.sent).at(-1)?.id ?? 0, settled }
}

describe('a call to the integration that has no deadline', () => {
  it('is sent as it is, is not ended by any time, and arms no timer', async () => {
    const r = rig()
    const { id, settled } = await ask(r, NO_DEADLINE)
    expect(callsOf(r.sent)[0]).toEqual({ type: 'call', id, code: NET, fn: 'getBlockHeight', args: [], depth: 1, deadlineAt: Infinity })
    await settle(LONG)
    expect(vi.getTimerCount()).toBe(0)
    expect(r.sent.some((message) => message.type === 'cancel')).toBe(false)
    r.channel.receive({ type: 'reply', id, ok: true, value: 812000 })
    expect(await settled).toBe(812000)
    expect(r.logged).toEqual([])
    expect(r.strikes).toEqual([])
  })

  it('keeps its host counted as answering until the reply, so the idle timer leaves it up', async () => {
    const r = rig()
    const { id, settled } = await ask(r, NO_DEADLINE)
    await settle(LONG)
    expect(callsInFlight.answering(NODE as Principal)).toBe(true)
    r.channel.receive({ type: 'reply', id, ok: true, value: 812000 })
    await settled
    expect(callsInFlight.answering(NODE as Principal)).toBe(false)
    expect(callsInFlight.answeredAt(NODE as Principal)).toBe(Date.now())
  })

  it('counts no host as answering once the host is gone', async () => {
    const r = rig()
    const { settled } = await ask(r, NO_DEADLINE)
    r.channel.close()
    await expect(settled).rejects.toMatchObject({ code: 'unavailable' })
    expect(callsInFlight.answering(NODE as Principal)).toBe(false)
  })

  it('is closed and cancelled when its asker leaves, and the log says nothing of a deadline', async () => {
    const r = rig()
    const leaving = new AbortController()
    const { id, settled } = await ask(r, NO_DEADLINE, leaving.signal)
    await settle(LONG)
    leaving.abort()
    await expect(settled).rejects.toMatchObject({ code: 'closed' })
    expect(r.sent.at(-1)).toEqual({ type: 'cancel', id })
    expect(r.logged).toEqual([])
  })

  it('ends with the host: the call is unavailable when the host is gone', async () => {
    const r = rig()
    const { settled } = await ask(r, NO_DEADLINE)
    await settle(LONG)
    r.channel.close()
    await expect(settled).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('waits for the document to provide the code for as long as the host is young, and no longer', async () => {
    const r = rig({ provide: false, provideWaitMs: 3_000 })
    const settled = r.channel.call(inbound(NO_DEADLINE))
    settled.catch(() => {})
    await settle(2_000)
    expect(callsOf(r.sent)).toEqual([])
    await settle(2_000)
    await expect(settled).rejects.toMatchObject({ code: 'unavailable' })
  })
})

describe('a request the integration makes while it answers', () => {
  const request = async (r: Rig, message: Record<string, unknown>): Promise<void> => {
    r.channel.receive({ type: 'call-code', id: 1, code: NET, fn: 'getBlockHeight', args: [], ...message })
    await settle()
  }

  it('inside a call with no deadline is given its own function\'s deadline when it has one', async () => {
    const r = rig({ module: accountModule() })
    const { id } = await ask(r, NO_DEADLINE)
    await request(r, { serving: id, fn: 'getUTXOs', args: [new Uint8Array(2)] })
    expect(r.seen[0]?.context.deadlineAt).toBe(Date.now() + 20_000)
  })

  it('inside a call with no deadline has none either when its own function declares none', async () => {
    const r = rig({ module: accountModule() })
    const { id } = await ask(r, NO_DEADLINE)
    await request(r, { serving: id })
    expect(r.seen[0]?.context.deadlineAt).toBe(NO_DEADLINE)
    expect(answersOf(r.sent)).toEqual([{ type: 'answer', id: 1, ok: true, value: 7 }])
  })

  it('on its own behalf to a function with no deadline has none, and to any other the longest a call may take at most', async () => {
    const r = rig({ module: accountModule() })
    await request(r, { id: 1 })
    await request(r, { id: 2, fn: 'getUTXOs', args: [new Uint8Array(2)] })
    expect(r.seen.map((seen) => seen.context.deadlineAt)).toEqual([NO_DEADLINE, Date.now() + 20_000])
  })

  it('inside a call that has a deadline is bounded by what is left of it, when its own function declares none', async () => {
    const r = rig({ module: accountModule() })
    const { id } = await ask(r, Date.now() + 10_000)
    await request(r, { serving: id })
    expect(r.seen[0]?.context.deadlineAt).toBe(Date.now() + 10_000 - 250)
  })
})

describe('the person\'s answer to an AI agent\'s floors before a call that has no deadline', () => {
  function agent () {
    let release: () => void = () => {}
    const door: ChannelAgentDoor = {
      mode: () => 'manual',
      declare: async () => {},
      admit: async (call) => {
        await new Promise<void>((resolve, reject) => {
          release = resolve
          call.signal.addEventListener('abort', () => { reject(fail('closed', 'the call is no longer wanted')) }, { once: true })
        })
      }
    }
    return { door, release: () => { release() } }
  }

  it('is waited for as long as the person takes, and the function is then given no deadline', async () => {
    const floors = agent()
    const r = rig({ agent: floors.door, module: accountModule() })
    r.channel.receive({ type: 'call-code', id: 1, code: NET, fn: 'getBlockHeight', args: [] })
    await settle(LONG)
    expect(r.seen).toEqual([])
    expect(answersOf(r.sent)).toEqual([])
    floors.release()
    await settle()
    expect(r.seen[0]?.context.deadlineAt).toBe(NO_DEADLINE)
    expect(answersOf(r.sent)).toEqual([{ type: 'answer', id: 1, ok: true, value: 7 }])
  })

  it('is still ended when the host is gone', async () => {
    const floors = agent()
    const r = rig({ agent: floors.door, module: accountModule() })
    r.channel.receive({ type: 'call-code', id: 1, code: NET, fn: 'getBlockHeight', args: [] })
    await settle(LONG)
    r.channel.close()
    await settle()
    expect(r.seen).toEqual([])
  })
})

describe('the Account\'s door for a call that has no deadline', () => {
  type DoorCall = Parameters<ChannelAccountDoor['call']>[0]

  /** A door whose answer comes when the test says. */
  function slowDoor () {
    const calls: DoorCall[] = []
    let finish: (value: unknown) => void = () => {}
    const door: ChannelAccountDoor = {
      offers: () => ['accountGetKey', 'accountOperate'],
      call: async (call) => {
        calls.push(call)
        return await new Promise<unknown>((resolve) => { finish = resolve })
      }
    }
    return { door, calls, finish: (value: unknown) => { finish(value) } }
  }

  const KEY = { scheme: 'secp256k1', path: "m/44'/9999'/0'/0/0" }
  const send = async (r: Rig, message: Record<string, unknown>): Promise<void> => {
    r.channel.receive({ type: 'call-code', id: 1, code: ACCOUNT_CODE, fn: 'accountGetKey', args: ['', KEY], ...message } as never)
    await settle()
  }
  const serving = async (r: Rig, deadlineAt: number): Promise<number> => (await ask(r, deadlineAt)).id

  it('is not ended at the longest a call may take, nor at any later time, inside a call that has none', async () => {
    const seat = slowDoor()
    const r = rig({ account: seat.door })
    await send(r, { serving: await serving(r, NO_DEADLINE) })
    await settle(LONG)
    expect(seat.calls[0]?.serves?.deadlineAt).toBe(NO_DEADLINE)
    expect(seat.calls[0]?.signal.aborted).toBe(false)
    expect(answersOf(r.sent)).toEqual([])
    const key = { ok: true, publicKey: new Uint8Array(33).fill(2) }
    seat.finish(key)
    await settle()
    expect(answersOf(r.sent)).toEqual([{ type: 'answer', id: 1, ok: true, value: key }])
  })

  it('is ended with the host', async () => {
    const seat = slowDoor()
    const r = rig({ account: seat.door })
    await send(r, { serving: await serving(r, NO_DEADLINE) })
    await settle(LONG)
    r.channel.close()
    await settle()
    expect(seat.calls[0]?.signal.aborted).toBe(true)
  })

  it('is still ended at the deadline of the call it is inside, when that has one', async () => {
    const seat = slowDoor()
    const r = rig({ account: seat.door })
    await send(r, { serving: await serving(r, Date.now() + 10_000) })
    await settle(10_000)
    expect(seat.calls[0]?.signal.aborted).toBe(true)
    expect(answersOf(r.sent).at(-1)).toMatchObject({ ok: false, code: 'timeout' })
  })
})
