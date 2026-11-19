import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fail } from '../../../broker/errors.js'
import { ACCOUNT_CODE } from '../../../integrations/dependency-graph.js'
import { streamModuleJson } from '../../../standards/tests/module-fixture.js'
import type { ToIntegration } from '../../../integrations/host-protocol.js'
import type { ChannelAgentDoor } from '../channel-agent.js'
import { AGENT_MODES, USE_LIMITS } from '../../../contracts/index.js'
import type { AgentMode } from '../../../contracts/index.js'
import { NET, NODE, answersOf, rig } from './channel-fakes.js'
import type { Rig } from './channel-fakes.js'

beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }) })
afterEach(() => { vi.useRealTimers() })

const settle = async (ms = 0): Promise<void> => { await vi.advanceTimersByTimeAsync(ms) }
const stepsOf = (sent: readonly ToIntegration[]): Array<Extract<ToIntegration, { type: 'step' }>> => sent.filter((message): message is Extract<ToIntegration, { type: 'step' }> => message.type === 'step')

type Admit = Parameters<ChannelAgentDoor['admit']>[0]

interface Door {
  readonly door: ChannelAgentDoor
  readonly admitted: Admit[]
  readonly declared: unknown[]
  /** What the person does with the next question; a function holds it until called. */
  decide: (what: 'yes' | 'no' | 'wait') => void
  /** The mode the person puts the agent in from now on. */
  put: (mode: AgentMode) => void
  release: () => void
}

function door (): Door {
  const admitted: Admit[] = []
  const declared: unknown[] = []
  let mode: 'yes' | 'no' | 'wait' = 'yes'
  let open: (() => void) | undefined
  let chosen: AgentMode = 'manual'
  const answer = async (signal: AbortSignal): Promise<void> => {
    if (mode === 'no') throw fail('denied', 'this call is not allowed')
    if (mode === 'wait') {
      await new Promise<void>((resolve, reject) => {
        open = resolve
        signal.addEventListener('abort', () => { reject(fail('closed', 'the call is no longer wanted')) }, { once: true })
      })
    }
  }
  return {
    admitted,
    declared,
    decide: (what) => { mode = what },
    put: (next) => { chosen = next },
    release: () => { open?.() },
    door: {
      mode: () => chosen,
      admit: async (call) => { admitted.push(call); await answer(call.signal) },
      declare: async (steps, _declaresUse, signal) => { declared.push(steps); await answer(signal) }
    }
  }
}

const call = (r: Rig, message: Record<string, unknown> = {}): void => {
  r.channel.receive({ type: 'call-code', id: 1, code: NET, fn: 'getBlockHeight', args: [], ...message })
}
const PLAN = [{ code: NET, fn: 'getBlockHeight', why: 'to know the height' }]

describe('the host of an AI agent: a call meets the floors between the broker and the router', () => {
  it('asks the door with the code, the function and the arguments, and goes on to the router when it lets the call through', async () => {
    const d = door()
    const r = rig({ agent: d.door })
    call(r)
    await settle()
    expect(d.admitted.map(({ code, fn, args }) => ({ code, fn, args }))).toEqual([{ code: NET, fn: 'getBlockHeight', args: [] }])
    expect(r.seen).toHaveLength(1)
    expect(answersOf(r.sent)).toEqual([{ type: 'answer', id: 1, ok: true, value: 7 }])
  })

  it('hands the door the arguments the router would be given', async () => {
    const d = door()
    const r = rig({ agent: d.door })
    call(r, { fn: 'getUTXOs', args: [new Uint8Array([1, 2])] })
    await settle()
    expect(d.admitted[0]?.args).toEqual([new Uint8Array([1, 2])])
    expect(r.seen[0]?.args).toEqual([new Uint8Array([1, 2])])
  })

  it('never reaches the router when the door refuses, and tells the document the code of the refusal', async () => {
    const d = door()
    d.decide('no')
    const r = rig({ agent: d.door })
    call(r)
    await settle()
    expect(r.seen).toEqual([])
    expect(answersOf(r.sent)).toEqual([{ type: 'answer', id: 1, ok: false, code: 'denied' }])
  })

  it('frees the place of a refused call, so the next call is made', async () => {
    const d = door()
    d.decide('no')
    const r = rig({ agent: d.door })
    for (let id = 1; id <= 40; id += 1) {
      call(r, { id })
      await settle(100)
    }
    d.decide('yes')
    call(r, { id: 99 })
    await settle()
    expect(answersOf(r.sent).at(-1)).toEqual({ type: 'answer', id: 99, ok: true, value: 7 })
  })

  it('holds the call at the door until the person has answered, and gives the function its time from the answer', async () => {
    const d = door()
    d.decide('wait')
    const r = rig({ agent: d.door })
    call(r)
    await settle(30_000)
    expect(r.seen).toEqual([])
    expect(answersOf(r.sent)).toEqual([])
    d.release()
    await settle()
    expect(r.seen).toHaveLength(1)
    const { deadlineAt } = r.seen[0]!.context as unknown as { deadlineAt: number }
    expect(deadlineAt).toBeGreaterThan(Date.now())
    expect(deadlineAt).toBeLessThanOrEqual(1_000_000 + USE_LIMITS.maxCallMs)
    expect(answersOf(r.sent)).toEqual([{ type: 'answer', id: 1, ok: true, value: 7 }])
  })

  it('ends the question and the call when the person takes longer than a call may last', async () => {
    const d = door()
    d.decide('wait')
    const r = rig({ agent: d.door })
    call(r)
    await settle(USE_LIMITS.maxCallMs + 1_000)
    expect(r.seen).toEqual([])
    expect(d.admitted[0]?.signal.aborted).toBe(true)
    expect(answersOf(r.sent)).toEqual([{ type: 'answer', id: 1, ok: false, code: 'timeout' }])
  })

  it('answers denied, and never reaches the router, when the grant is taken back while the person is asked', async () => {
    const d = door()
    d.decide('wait')
    const r = rig({ agent: d.door })
    call(r)
    await settle(1_000)
    r.ledger.revokeCode(NODE, NET)
    await settle()
    expect(d.admitted[0]?.signal.aborted).toBe(true)
    expect(r.seen).toEqual([])
    expect(answersOf(r.sent)).toEqual([{ type: 'answer', id: 1, ok: false, code: 'denied' }])
  })

  it('ends the question when the host is gone', async () => {
    const d = door()
    d.decide('wait')
    const r = rig({ agent: d.door })
    call(r)
    await settle(1_000)
    r.channel.close()
    await settle()
    expect(d.admitted[0]?.signal.aborted).toBe(true)
    expect(r.seen).toEqual([])
  })

  it('leaves the calls of a host that is no agent\'s alone: nothing is asked', async () => {
    const r = rig()
    call(r)
    await settle()
    expect(r.seen).toHaveLength(1)
  })
})

describe('the host of an AI agent: a stream meets the floors too', () => {
  const streaming = (d: Door): Rig => rig({ module: streamModuleJson(), agent: d.door })

  it('opens nothing when the door refuses, and the first read is told', async () => {
    const d = door()
    d.decide('no')
    const r = streaming(d)
    call(r, { fn: 'watchBlocks', args: [1], stream: true })
    await settle()
    r.channel.receive({ type: 'pull', id: 1 })
    await settle()
    expect(r.seen).toEqual([])
    expect(stepsOf(r.sent)).toEqual([{ type: 'step', id: 1, ok: false, code: 'denied' }])
  })

  it('ends the question when the document cancels the stream meanwhile', async () => {
    const d = door()
    d.decide('wait')
    const r = streaming(d)
    call(r, { fn: 'watchBlocks', args: [1], stream: true })
    await settle(1_000)
    r.channel.receive({ type: 'cancel', id: 1 })
    await settle()
    expect(d.admitted[0]?.signal.aborted).toBe(true)
    expect(r.seen).toEqual([])
  })
})

describe('the host of an AI agent: the Account\'s door meets the floors first', () => {
  const asked: string[] = []
  const account = { offers: () => ['accountGetKey'], call: async (call: { readonly fn: string }) => { asked.push(call.fn); return { ok: true, publicKey: new Uint8Array(33).fill(2) } } }

  it('is not reached when the door refuses', async () => {
    asked.length = 0
    const d = door()
    d.decide('no')
    const r = rig({ account, agent: d.door })
    r.channel.receive({ type: 'call-code', id: 1, code: ACCOUNT_CODE, fn: 'accountGetKey', args: ['', { scheme: 'secp256k1', path: "m/44'/9999'/0'/0/0" }] })
    await settle()
    expect(asked).toEqual([])
    expect(answersOf(r.sent)).toEqual([{ type: 'answer', id: 1, ok: false, code: 'denied' }])
  })

  it('is reached once the door lets the call through', async () => {
    asked.length = 0
    const d = door()
    const r = rig({ account, agent: d.door })
    r.channel.receive({ type: 'call-code', id: 1, code: ACCOUNT_CODE, fn: 'accountGetKey', args: ['', { scheme: 'secp256k1', path: "m/44'/9999'/0'/0/0" }] })
    await settle()
    expect(d.admitted).toHaveLength(1)
    expect(asked).toEqual(['accountGetKey'])
  })
})

describe('agent.plan through the channel', () => {
  it('hands the plan to the door and answers with nothing when the person accepted it', async () => {
    const d = door()
    const r = rig({ agent: d.door })
    r.channel.receive({ type: 'plan', id: 3, steps: PLAN })
    await settle()
    expect(d.declared).toEqual([PLAN])
    expect(answersOf(r.sent)).toEqual([{ type: 'answer', id: 3, ok: true, value: undefined }])
  })

  it('answers the refusal of the person as denied', async () => {
    const d = door()
    d.decide('no')
    const r = rig({ agent: d.door })
    r.channel.receive({ type: 'plan', id: 3, steps: PLAN })
    await settle()
    expect(answersOf(r.sent)).toEqual([{ type: 'answer', id: 3, ok: false, code: 'denied' }])
  })

  it('refuses a plan from a host that is no agent\'s, and counts it against the host', async () => {
    const r = rig()
    r.channel.receive({ type: 'plan', id: 3, steps: PLAN })
    await settle()
    expect(answersOf(r.sent)).toEqual([{ type: 'answer', id: 3, ok: false, code: 'denied' }])
    expect(r.strikes).toHaveLength(1)
  })

  it('refuses a plan that is not plain data within the size a call may have', async () => {
    const d = door()
    const r = rig({ agent: d.door })
    r.channel.receive({ type: 'plan', id: 3, steps: [{ code: NET, fn: 'getBlockHeight', why: 'x'.repeat(USE_LIMITS.callPayloadBytes + 1) }] })
    await settle()
    expect(d.declared).toEqual([])
    expect(answersOf(r.sent)).toEqual([{ type: 'answer', id: 3, ok: false, code: 'invalid' }])
  })

  it('refuses a plan message with a field it does not have, and tells the request', async () => {
    const d = door()
    const r = rig({ agent: d.door })
    r.channel.receive({ type: 'plan', id: 3, steps: PLAN, approved: true })
    await settle()
    expect(d.declared).toEqual([])
    expect(answersOf(r.sent)).toEqual([{ type: 'answer', id: 3, ok: false, code: 'invalid' }])
    expect(r.strikes).toHaveLength(1)
  })
})

describe('agent.mode through the channel', () => {
  it.each(AGENT_MODES)('answers the mode the person has put the agent in: %s', async (mode) => {
    const d = door()
    d.put(mode)
    const r = rig({ agent: d.door })
    r.channel.receive({ type: 'mode', id: 5 })
    await settle()
    expect(answersOf(r.sent)).toEqual([{ type: 'answer', id: 5, ok: true, value: mode }])
    expect(r.strikes).toEqual([])
  })

  it('reads the mode again at each request, because the person can change it between two', async () => {
    const d = door()
    const r = rig({ agent: d.door })
    r.channel.receive({ type: 'mode', id: 1 })
    d.put('plan')
    r.channel.receive({ type: 'mode', id: 2 })
    d.put('auto')
    r.channel.receive({ type: 'mode', id: 3 })
    await settle()
    expect(answersOf(r.sent).map((answer) => (answer as { value?: unknown }).value)).toEqual(['manual', 'plan', 'auto'])
  })

  it('asks the person nothing and sets nothing: the door is read and not called', async () => {
    const d = door()
    const r = rig({ agent: d.door })
    r.channel.receive({ type: 'mode', id: 5 })
    await settle()
    expect(d.declared).toEqual([])
    expect(d.admitted).toEqual([])
  })

  it('refuses a request from a host that is no agent\'s, and counts it against the host', async () => {
    const r = rig()
    r.channel.receive({ type: 'mode', id: 5 })
    await settle()
    expect(answersOf(r.sent)).toEqual([{ type: 'answer', id: 5, ok: false, code: 'denied' }])
    expect(r.strikes).toHaveLength(1)
  })

  it('refuses a request with a field it does not have, and tells the request', async () => {
    const d = door()
    d.put('plan')
    const r = rig({ agent: d.door })
    r.channel.receive({ type: 'mode', id: 5, set: 'auto' })
    await settle()
    expect(answersOf(r.sent)).toEqual([{ type: 'answer', id: 5, ok: false, code: 'invalid' }])
    expect(r.strikes).toHaveLength(1)
  })

  it('counts a request with no valid id against the host and answers nothing, there being no request to answer', async () => {
    const d = door()
    const r = rig({ agent: d.door })
    r.channel.receive({ type: 'mode', id: -1 })
    await settle()
    expect(answersOf(r.sent)).toEqual([])
    expect(r.strikes).toHaveLength(1)
  })
})

describe('the host of an AI agent: the record of what it was shown', () => {
  it('tells the door the call it let through, with the arguments the router is given, before the router is reached', async () => {
    const d = door()
    const asked: unknown[] = []
    const r = rig({ agent: { ...d.door, asked: (call) => { asked.push({ ...call, reached: r.seen.length }) } } })
    call(r, { fn: 'getUTXOs', args: [new Uint8Array([1, 2])] })
    await settle()
    expect(asked).toEqual([{ code: NET, fn: 'getUTXOs', args: [new Uint8Array([1, 2])], reached: 0 }])
    expect(r.seen).toHaveLength(1)
  })

  it('does not tell the door of a call it refused', async () => {
    const d = door()
    d.decide('no')
    const asked: unknown[] = []
    const r = rig({ agent: { ...d.door, asked: (call) => { asked.push(call) } } })
    call(r)
    await settle()
    expect(asked).toEqual([])
  })

  it('tells the door of the answer the router gave and hands the document the answer the door returned', async () => {
    const d = door()
    const heard: unknown[] = []
    const r = rig({ agent: { ...d.door, heard: (call, value) => { heard.push([call.code, call.fn, value]); return value } } })
    call(r)
    await settle()
    expect(heard).toEqual([[NET, 'getBlockHeight', 7]])
    expect(answersOf(r.sent)).toEqual([{ type: 'answer', id: 1, ok: true, value: 7 }])
  })

  it('does not tell the door of an answer the call did not get', async () => {
    const d = door()
    d.decide('no')
    const heard: unknown[] = []
    const r = rig({ agent: { ...d.door, heard: (call, value) => { heard.push(call); return value } } })
    call(r)
    await settle()
    expect(heard).toEqual([])
  })

  it('tells the door of a stream it opens, which is how the request of the agent\'s model is read', async () => {
    const d = door()
    const asked: unknown[] = []
    const r = rig({ module: streamModuleJson(), agent: { ...d.door, asked: (call) => { asked.push([call.fn, call.args]) } } })
    call(r, { fn: 'watchBlocks', args: [1], stream: true })
    await settle()
    r.channel.receive({ type: 'pull', id: 1 })
    await settle()
    expect(asked).toEqual([['watchBlocks', [1]]])
  })

  it('works with a door that has neither member', async () => {
    const r = rig({ agent: door().door })
    call(r)
    await settle()
    expect(answersOf(r.sent)).toEqual([{ type: 'answer', id: 1, ok: true, value: 7 }])
  })
})
