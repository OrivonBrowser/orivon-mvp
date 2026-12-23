// What the gate asks in each mode the person can put an AI agent in, counted by the questions a fake person is asked. Manual is the gate's own tests.
import { describe, expect, it } from 'vitest'
import { decodeFacts } from '../../standards/builtin-decoders.js'
import { callViewOf } from '../../../standards/call-view.js'
import { createOfficialRegistry } from '../../../standards/official/index.js'
import { MODULES, standardsWith } from '../../integrations/tests/plan-support.js'
import type { ConfirmSpec } from '../../shell/confirm-sheet/confirm-spec.js'
import { createAgentCounts } from '../counts.js'
import { createAgentGate, MAX_WAITING, type AgentAsks, type AgentCall, type CallAnswer, type PlanAnswer } from '../gate.js'
import { planCardSpec, type PlanCard } from '../plan-card.js'
import { AGENT_MODES, type AgentMode, type PlanExit } from '../modes.js'

const registry = createOfficialRegistry()
const withThirdParties = standardsWith().view
const AGENT = 'integration:https://agent.example#helper'
const OTHER = 'integration:https://other.example#helper'
const SITE = 'integration:https://site.example#helper'
const NOTE = new Uint8Array([1, 2, 3])
const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const uses = (): boolean => true
const never = new AbortController().signal

/** One function of the official modules for each kind of call the table tells apart. */
const ADD = { code: 'IPFS_0_1', fn: 'add', args: [NOTE] as readonly unknown[], floor: 'gate', effect: 'local' }
const CANONICAL = { code: 'PROTOCOL_0_1', fn: 'canonical', args: ['web3', 'a'] as readonly unknown[], floor: 'gate', effect: 'none' }
const PIN = { code: 'IPFS_0_1', fn: 'pin', args: [CID] as readonly unknown[], floor: 'gate', effect: 'network' }
const BROADCAST = { code: 'ETH_NET_0_1', fn: 'sendRawTransaction', args: ['0x00'] as readonly unknown[], floor: 'gate', effect: 'network' }
const SIGN = { code: 'ETH_0_1', fn: 'signMessage', args: ['hello'] as readonly unknown[], floor: 'own-sheet', effect: 'account' }
const PAY = { code: 'PAY_0_1', fn: 'request', args: [] as readonly unknown[], floor: 'own-sheet', effect: 'none' }
const READ = { code: 'IPFS_0_1', fn: 'get', args: ['x'] as readonly unknown[], floor: 'free', effect: 'network' }
const SAMPLES = [ADD, CANONICAL, PIN, BROADCAST, SIGN, PAY, READ]
/** Payments and signatures no sheet of the browser's own asks about: a third party's codes, and a record a resolver changes. */
const PAY_THROUGH = { code: MODULES.payments.code, fn: 'act', args: [] as readonly unknown[], floor: 'each-call', effect: 'none' }
const SIGN_THROUGH = { code: MODULES.signing.code, fn: 'act', args: [] as readonly unknown[], floor: 'each-call', effect: 'account' }
const SET_RECORD = { code: 'NAMES_0_2', fn: 'setRecord', args: ['a.eth', 'contenthash', 'ipfs://x'] as readonly unknown[], floor: 'each-call', effect: 'account' }
const UNSHEETED = [PAY_THROUGH, SIGN_THROUGH, SET_RECORD]

const step = (sample: { code: string, fn: string }, why = 'Because'): { code: string, fn: string, why: string } => ({ code: sample.code, fn: sample.fn, why })

function build (start: AgentMode) {
  const state = { cards: [] as PlanCard[], sheets: [] as ConfirmSpec[], plan: 'go' as PlanAnswer | (() => Promise<PlanAnswer>), confirm: 'confirm' as CallAnswer | (() => Promise<CallAnswer>), signals: [] as AbortSignal[] }
  const answer = async <T,>(given: T | (() => Promise<T>)): Promise<T> => typeof given === 'function' ? await (given as () => Promise<T>)() : given
  const asks: AgentAsks = {
    planCard: async (card, signal) => { state.cards.push(card); state.signals.push(signal); return await answer(state.plan) },
    confirm: async (spec, signal) => { state.sheets.push(spec); state.signals.push(signal); return await answer(state.confirm) }
  }
  const modes = new Map<string, AgentMode>([[AGENT, start]])
  const switched: Array<{ principal: string, mode: PlanExit }> = []
  let saves = true
  const counts = createAgentCounts()
  const gate = createAgentGate({
    view: withThirdParties,
    agentNamed: (principal) => principal === AGENT || principal === OTHER ? { name: 'Helper' } : undefined,
    asks: () => asks,
    now: () => 0,
    decode: (decoder, payload) => decodeFacts(decoder, payload),
    counts,
    modes: {
      modeOf: (principal) => modes.get(principal) ?? 'manual',
      switchTo: (principal, mode) => {
        if (!saves) return false
        modes.set(principal, mode)
        switched.push({ principal, mode })
        return true
      }
    }
  })
  const call = (sample: { code: string, fn: string, args: readonly unknown[] }, principal = AGENT, signal: AbortSignal = never): AgentCall => ({ principal, code: sample.code, fn: sample.fn, args: sample.args, signal })
  return { gate, state, counts, call, modes, switched, failSaves: () => { saves = false } }
}

const refusal = async (work: Promise<unknown>): Promise<{ code: string, message: string } | 'resolved'> => {
  try {
    await work
    return 'resolved'
  } catch (error) {
    const { code, message } = error as { code: string, message: string }
    return { code, message }
  }
}
const denied = { code: 'denied', message: 'this call is not allowed' }
const asked = (rig: ReturnType<typeof build>): { cards: number, sheets: number } => ({ cards: rig.state.cards.length, sheets: rig.state.sheets.length })

describe('the samples are the calls they say they are', () => {
  it.each([...SAMPLES, ...UNSHEETED])('$code $fn has floor $floor and effect $effect', (sample) => {
    const view = callViewOf(withThirdParties, sample.code, sample.fn)
    expect({ floor: view?.floor, effect: view?.effect }).toEqual({ floor: sample.floor, effect: sample.effect })
  })
})

describe('Edit automatically', () => {
  it.each([ADD, CANONICAL])('lets $code $fn go with no card and no sheet, for it stays on this computer', async (sample) => {
    const rig = build('edits')
    await rig.gate.admit(rig.call(sample))
    expect(asked(rig)).toEqual({ cards: 0, sheets: 0 })
  })

  it.each([PIN, BROADCAST])('asks as Manual does for $code $fn, which leaves this computer: a card for a call outside the plan, then the sheet', async (sample) => {
    const rig = build('edits')
    await rig.gate.admit(rig.call(sample))
    expect(asked(rig)).toEqual({ cards: 1, sheets: 1 })
    expect(rig.state.cards[0]).toMatchObject({ changed: true, mode: 'edits' })
    expect(rig.state.cards[0]?.steps.map((each) => each.asks)).toEqual([true])
  })

  it.each([SIGN, PAY])('still needs the plan for $code $fn, and leaves the question to the Account\'s or the payment\'s own sheet', async (sample) => {
    const rig = build('edits')
    await rig.gate.admit(rig.call(sample))
    expect(asked(rig)).toEqual({ cards: 1, sheets: 0 })
  })

  it('accepts with no card a plan whose only asking steps stay on this computer, and counts what it answered', async () => {
    const rig = build('edits')
    await rig.gate.declare(AGENT, [step(ADD), step(CANONICAL), step(READ)], uses, never)
    expect(asked(rig)).toEqual({ cards: 0, sheets: 0 })
    expect(rig.counts.reading().byMode).toEqual({ edits: { went: { write: 1, protocol: 1 }, refused: {} } })
    expect(rig.counts.reading().plan).toEqual({ accepted: {}, declined: {}, closed: {} })
  })

  it('does not keep as accepted a plan the person never saw, so asking later is not shortened by it', async () => {
    const rig = build('edits')
    await rig.gate.declare(AGENT, [step(ADD)], uses, never)
    expect(rig.gate.plans.accepted(AGENT)).toEqual([])
  })

  it('puts a plan to the person when a step still asks, saying which steps ask, in words for this mode', async () => {
    const rig = build('edits')
    await rig.gate.declare(AGENT, [step(ADD), step(PIN)], uses, never)
    expect(rig.state.cards).toHaveLength(1)
    expect(rig.state.cards[0]).toMatchObject({ changed: false, mode: 'edits' })
    expect(rig.state.cards[0]?.steps.map((each) => [each.fn, each.asks])).toEqual([['add', false], ['pin', true]])
    const spec = planCardSpec(rig.state.cards[0] as PlanCard)
    expect(spec.message).toMatch(/Edit automatically/)
    expect(spec.buttons).toEqual(['Not now', 'Go ahead'])
    expect(spec.facts?.[1]).toBe('Steps: 2, and 1 of them asks you each time')
    expect(rig.gate.plans.accepted(AGENT)).toHaveLength(2)
  })

  it('goes on to ask the plan again for a call outside the plan that asks, and the plan card never changes the mode', async () => {
    const rig = build('edits')
    await rig.gate.declare(AGENT, [step(PIN)], uses, never)
    await rig.gate.admit(rig.call(PIN))
    expect(asked(rig)).toEqual({ cards: 1, sheets: 1 })
    expect(rig.modes.get(AGENT)).toBe('edits')
    expect(rig.switched).toEqual([])
  })

  it('counts a call it let go, by the section of the call', async () => {
    const rig = build('edits')
    await rig.gate.admit(rig.call(ADD))
    await rig.gate.admit(rig.call(CANONICAL))
    await rig.gate.admit(rig.call(ADD))
    expect(rig.counts.reading().byMode).toEqual({ edits: { went: { write: 2, protocol: 1 }, refused: {} } })
  })
})

describe('Plan', () => {
  it.each([ADD, CANONICAL, PIN, BROADCAST, SIGN, PAY])('refuses $code $fn as denied at once, asking nothing', async (sample) => {
    const rig = build('plan')
    expect(await refusal(rig.gate.admit(rig.call(sample)))).toEqual(denied)
    expect(asked(rig)).toEqual({ cards: 0, sheets: 0 })
  })

  it('lets a call that only reads go on, as in every mode', async () => {
    const rig = build('plan')
    await rig.gate.admit(rig.call(READ))
    expect(asked(rig)).toEqual({ cards: 0, sheets: 0 })
    expect(rig.counts.reading().byMode).toEqual({})
  })

  it('refuses a call at once even while the agent has a question open, taking no place in the line', async () => {
    const rig = build('manual')
    rig.state.plan = async () => await new Promise<PlanAnswer>(() => undefined)
    const waiting = Array.from({ length: MAX_WAITING }, () => refusal(rig.gate.admit(rig.call(ADD))))
    rig.modes.set(AGENT, 'plan')
    // A call past the number that may wait would be refused `limit`, and one that took a place would wait: it is `denied`, at once.
    expect(await refusal(rig.gate.admit(rig.call(ADD)))).toEqual(denied)
    expect(rig.gate.end(AGENT)).toBe(MAX_WAITING)
    void waiting
  })

  it('counts each refusal by the section of the call, and says nothing of the call itself', async () => {
    const rig = build('plan')
    await refusal(rig.gate.admit(rig.call(ADD)))
    await refusal(rig.gate.admit(rig.call(SIGN)))
    await refusal(rig.gate.admit(rig.call(SIGN)))
    const reading = rig.counts.reading()
    expect(reading.byMode).toEqual({ plan: { went: {}, refused: { write: 1, account: 2 } } })
    expect(JSON.stringify(reading)).not.toMatch(/IPFS|ETH|hello|signMessage/)
  })

  it('shows the card for a plan even when no step asks, with the way out first', async () => {
    const rig = build('plan')
    await rig.gate.declare(AGENT, [step(READ)], uses, never)
    expect(rig.state.cards).toHaveLength(1)
    expect(rig.state.cards[0]).toMatchObject({ changed: false, mode: 'plan' })
    const spec = planCardSpec(rig.state.cards[0] as PlanCard)
    expect(spec.buttons).toEqual(['Keep planning', 'Go ahead, ask each change', 'Go ahead, edit automatically'])
    expect(spec.cancelId).toBe(0)
    expect(spec.guarded).toEqual([1, 2])
  })

  it('marks, on the card, the steps Edit automatically would let go, and says every other step as Manual does', async () => {
    const rig = build('plan')
    await rig.gate.declare(AGENT, [step(ADD), step(PIN), step(SIGN), step(READ)], uses, never)
    expect(rig.state.cards[0]?.steps.map((each) => [each.fn, each.asks, each.stays ?? false])).toEqual([['add', true, true], ['pin', true, false], ['signMessage', true, false], ['get', false, false]])
  })

  it('accepts the plan and moves the agent to Manual on Go ahead, ask each change', async () => {
    const rig = build('plan')
    rig.state.plan = 'go'
    await rig.gate.declare(AGENT, [step(ADD)], uses, never)
    expect(rig.modes.get(AGENT)).toBe('manual')
    expect(rig.switched).toEqual([{ principal: AGENT, mode: 'manual' }])
    expect(rig.gate.plans.accepted(AGENT)).toHaveLength(1)
    // From the press on, it is Manual: the call in the plan asks its sheet.
    await rig.gate.admit(rig.call(ADD))
    expect(asked(rig)).toEqual({ cards: 1, sheets: 1 })
    expect(rig.counts.reading().plan.accepted).toEqual({ write: 1 })
  })

  it('accepts the plan and moves the agent to Edit automatically on Go ahead, edit automatically', async () => {
    const rig = build('plan')
    rig.state.plan = 'go-edits'
    await rig.gate.declare(AGENT, [step(ADD), step(PIN)], uses, never)
    expect(rig.modes.get(AGENT)).toBe('edits')
    expect(rig.gate.plans.accepted(AGENT)).toHaveLength(2)
    await rig.gate.admit(rig.call(ADD))
    expect(asked(rig)).toEqual({ cards: 1, sheets: 0 })
    await rig.gate.admit(rig.call(PIN))
    expect(asked(rig)).toEqual({ cards: 1, sheets: 1 })
  })

  it.each<PlanAnswer>(['not-now', 'closed'])('ends as denied or closed on %s, keeps the mode in Plan and accepts nothing', async (answer) => {
    const rig = build('plan')
    rig.state.plan = answer
    expect(await refusal(rig.gate.declare(AGENT, [step(ADD)], uses, never))).toMatchObject({ code: answer === 'closed' ? 'closed' : 'denied' })
    expect(rig.modes.get(AGENT)).toBe('plan')
    expect(rig.switched).toEqual([])
    expect(rig.gate.plans.accepted(AGENT)).toEqual([])
    expect(await refusal(rig.gate.admit(rig.call(ADD)))).toEqual(denied)
  })

  it('does not accept the plan, and stays in Plan, when the new mode could not be saved', async () => {
    const rig = build('plan')
    rig.failSaves()
    expect(await refusal(rig.gate.declare(AGENT, [step(ADD)], uses, never))).toEqual(denied)
    expect(rig.modes.get(AGENT)).toBe('plan')
    expect(rig.gate.plans.accepted(AGENT)).toEqual([])
  })

  it('stays in Plan when the person stops the agent while the card is open, and answers the declaration closed', async () => {
    const rig = build('plan')
    rig.state.plan = async () => await new Promise<PlanAnswer>((resolve) => { rig.state.signals.at(-1)?.addEventListener('abort', () => { resolve('closed') }) })
    const declared = refusal(rig.gate.declare(AGENT, [step(ADD)], uses, never))
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(rig.gate.end(AGENT)).toBe(1)
    expect(await declared).toMatchObject({ code: 'closed' })
    expect(rig.modes.get(AGENT)).toBe('plan')
    expect(rig.gate.plans.accepted(AGENT)).toEqual([])
    expect(await refusal(rig.gate.admit(rig.call(ADD)))).toEqual(denied)
  })

  it('does not take a press made after the Stop for a yes: the person\'s answer arriving late changes no mode', async () => {
    const rig = build('plan')
    rig.state.plan = async () => {
      rig.gate.end(AGENT)
      return 'go-edits'
    }
    expect(await refusal(rig.gate.declare(AGENT, [step(ADD)], uses, never))).toMatchObject({ code: 'closed' })
    expect(rig.modes.get(AGENT)).toBe('plan')
    expect(rig.switched).toEqual([])
  })
})

describe('a payment or a signature no sheet of the browser\'s own asks about', () => {
  it.each(UNSHEETED)('is asked about at each call of $code $fn in Auto, on its own sheet and with no card', async (sample) => {
    const rig = build('auto')
    for (const _ of [1, 2, 3]) await rig.gate.admit(rig.call(sample))
    expect(asked(rig)).toEqual({ cards: 0, sheets: 3 })
    expect(rig.counts.reading().byMode).toEqual({})
    expect(Object.values(rig.counts.reading().confirm.accepted)).toEqual([3])
  })

  it.each(UNSHEETED)('does not go on in Auto without the person\'s press for $code $fn', async (sample) => {
    const rig = build('auto')
    rig.state.confirm = 'reject'
    expect(await refusal(rig.gate.admit(rig.call(sample)))).toEqual(denied)
    rig.state.confirm = 'closed'
    expect(await refusal(rig.gate.admit(rig.call(sample)))).toMatchObject({ code: 'closed' })
  })

  it('is covered by no plan declared in Auto, which draws no card and counts only the steps the mode answered', async () => {
    const rig = build('auto')
    await rig.gate.declare(AGENT, [step(PAY_THROUGH), step(ADD)], uses, never)
    expect(asked(rig)).toEqual({ cards: 0, sheets: 0 })
    expect(rig.counts.reading().byMode).toEqual({ auto: { went: { write: 1 }, refused: {} } })
    await rig.gate.admit(rig.call(PAY_THROUGH))
    expect(asked(rig)).toEqual({ cards: 0, sheets: 1 })
  })

  it.each(UNSHEETED)('asks a card once and then a sheet at each call of $code $fn in Edit automatically, though the effect may stay here', async (sample) => {
    const rig = build('edits')
    for (const _ of [1, 2, 3]) await rig.gate.admit(rig.call(sample))
    expect(asked(rig)).toEqual({ cards: 1, sheets: 3 })
  })

  it.each(UNSHEETED)('is refused in Plan with nothing asked: $code $fn', async (sample) => {
    const rig = build('plan')
    expect(await refusal(rig.gate.admit(rig.call(sample)))).toEqual(denied)
    expect(asked(rig)).toEqual({ cards: 0, sheets: 0 })
  })

  it('is still asked when the agent went to Auto while the call waited its turn', async () => {
    const rig = build('manual')
    const open: Array<(value: PlanAnswer) => void> = []
    rig.state.plan = async () => await new Promise<PlanAnswer>((resolve) => { open.push(resolve) })
    const first = refusal(rig.gate.admit(rig.call(ADD)))
    const second = refusal(rig.gate.admit(rig.call(PAY_THROUGH)))
    await new Promise((resolve) => setTimeout(resolve, 5))
    rig.modes.set(AGENT, 'auto')
    open[0]?.('go')
    expect([await first, await second]).toEqual(['resolved', 'resolved'])
    expect(rig.state.sheets.map((sheet) => sheet.code)).toEqual(['IPFS_0_1', PAY_THROUGH.code])
  })
})

describe('Auto', () => {
  it.each(SAMPLES)('lets $code $fn go with no card and no sheet', async (sample) => {
    const rig = build('auto')
    await rig.gate.admit(rig.call(sample))
    expect(asked(rig)).toEqual({ cards: 0, sheets: 0 })
  })

  it('accepts a plan with no card, and counts the sections it answered', async () => {
    const rig = build('auto')
    await rig.gate.declare(AGENT, [step(ADD), step(PIN), step(SIGN), step(READ)], uses, never)
    expect(asked(rig)).toEqual({ cards: 0, sheets: 0 })
    // A plan is one question: a section counts once for it, however many of its steps are of that section.
    expect(rig.counts.reading().byMode).toEqual({ auto: { went: { write: 1, account: 1 }, refused: {} } })
  })

  it('counts a call it let go, and leaves the Account\'s own sheet to the Account', async () => {
    const rig = build('auto')
    await rig.gate.admit(rig.call(BROADCAST))
    await rig.gate.admit(rig.call(SIGN))
    await rig.gate.admit(rig.call(READ))
    expect(rig.counts.reading().byMode).toEqual({ auto: { went: { write: 1, account: 1 }, refused: {} } })
    expect(rig.counts.reading().confirm).toEqual({ accepted: {}, declined: {}, closed: {} })
  })

  it('does not keep as accepted a plan the person never saw, so Manual asks for the plan later', async () => {
    const rig = build('auto')
    await rig.gate.declare(AGENT, [step(ADD)], uses, never)
    rig.modes.set(AGENT, 'manual')
    await rig.gate.admit(rig.call(ADD))
    expect(asked(rig)).toEqual({ cards: 1, sheets: 1 })
    expect(rig.state.cards[0]).toMatchObject({ changed: true })
  })
})

describe('a mode that changes while a call waits', () => {
  it('is applied at the call\'s turn: a call that waited behind a question is refused when the agent went to Plan, and let go when it went to Auto', async () => {
    const rig = build('manual')
    const open: Array<(value: PlanAnswer) => void> = []
    rig.state.plan = async () => await new Promise<PlanAnswer>((resolve) => { open.push(resolve) })
    const first = refusal(rig.gate.admit(rig.call(ADD)))
    const toPlan = refusal(rig.gate.admit(rig.call(ADD)))
    const toAuto = refusal(rig.gate.admit(rig.call(ADD)))
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(open).toHaveLength(1)
    rig.state.confirm = 'confirm'
    // The second waits for the first; the person changes the mode before its turn.
    rig.modes.set(AGENT, 'plan')
    open[0]?.('go')
    // The first call had been asked in Manual: its card was answered, and its sheet is asked as it was.
    expect(await first).toBe('resolved')
    expect(await toPlan).toEqual(denied)
    rig.modes.set(AGENT, 'auto')
    expect(await toAuto).toEqual(denied)
  })

  it('lets a waiting call go when the mode changed to Auto before its turn', async () => {
    const rig = build('manual')
    const open: Array<(value: PlanAnswer) => void> = []
    rig.state.plan = async () => await new Promise<PlanAnswer>((resolve) => { open.push(resolve) })
    const first = refusal(rig.gate.admit(rig.call(ADD)))
    const second = refusal(rig.gate.admit(rig.call(ADD)))
    await new Promise((resolve) => setTimeout(resolve, 5))
    rig.modes.set(AGENT, 'auto')
    open[0]?.('go')
    expect(await first).toBe('resolved')
    expect(await second).toBe('resolved')
    expect(rig.state.cards).toHaveLength(1)
    expect(rig.counts.reading().byMode).toEqual({ auto: { went: { write: 1 }, refused: {} } })
  })
})

describe('what no mode changes', () => {
  it.each(AGENT_MODES)('never asks about or refuses a caller that is no agent, in %s', async (mode) => {
    const rig = build(mode)
    rig.modes.set(SITE, mode)
    await rig.gate.admit(rig.call(ADD, SITE))
    await rig.gate.admit(rig.call(BROADCAST, SITE))
    expect(asked(rig)).toEqual({ cards: 0, sheets: 0 })
  })

  it('keeps each agent in its own mode', async () => {
    const rig = build('auto')
    rig.modes.set(OTHER, 'plan')
    await rig.gate.admit(rig.call(ADD))
    expect(await refusal(rig.gate.admit(rig.call(ADD, OTHER)))).toEqual(denied)
  })

  it('takes a third press on a card that is not the one that ends Plan mode for a plain Go ahead, and moves no mode', async () => {
    const rig = build('manual')
    rig.state.plan = 'go-edits'
    await rig.gate.declare(AGENT, [step(ADD)], uses, never)
    expect(rig.modes.get(AGENT)).toBe('manual')
    expect(rig.switched).toEqual([])
    expect(rig.gate.plans.accepted(AGENT)).toHaveLength(1)
  })

  it('leaves the gate in Manual when no modes are given, however the agent was left', async () => {
    const { rig, gate } = (() => {
      const base = build('manual')
      const counts = createAgentCounts()
      const alone = createAgentGate({ view: registry, agentNamed: (principal) => principal === AGENT ? { name: 'Helper' } : undefined, asks: () => ({ planCard: async (card) => { base.state.cards.push(card); return 'go' }, confirm: async (spec) => { base.state.sheets.push(spec); return 'confirm' } }), now: () => 0, decode: (decoder, payload) => decodeFacts(decoder, payload), counts })
      return { rig: base, gate: alone }
    })()
    await gate.admit({ principal: AGENT, code: ADD.code, fn: ADD.fn, args: ADD.args, signal: never })
    expect(asked(rig)).toEqual({ cards: 1, sheets: 1 })
  })
})
