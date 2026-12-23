import { describe, expect, it } from 'vitest'
import { decodeFacts } from '../../standards/builtin-decoders.js'
import { createOfficialRegistry } from '../../../standards/official/index.js'
import type { AgentFloor, Section } from '../../../standards/floors.js'
import { createAgentCounts } from '../counts.js'
import { createAgentGate, MAX_WAITING, type AgentAsks, type AgentCall, type CallAnswer, type PlanAnswer } from '../gate.js'
import { PLAN_VALID_MS, type PlanView } from '../plan.js'
import { MODULES, standardsWith } from '../../integrations/tests/plan-support.js'
import type { ConfirmSpec } from '../../shell/confirm-sheet/confirm-spec.js'
import type { PlanCard } from '../plan-card.js'

const registry = createOfficialRegistry()
const AGENT = 'integration:https://agent.example#helper'
const SITE = 'integration:https://site.example#helper'
const NOTE = new Uint8Array([1, 2, 3])
const uses = (): boolean => true
const never = new AbortController().signal

interface Rig {
  readonly cards: PlanCard[]
  readonly sheets: ConfirmSpec[]
  readonly signals: AbortSignal[]
  plan: PlanAnswer | (() => Promise<PlanAnswer>)
  confirm: CallAnswer | (() => Promise<CallAnswer>)
}

function rig (): { rig: Rig, asks: AgentAsks } {
  const state: Rig = { cards: [], sheets: [], signals: [], plan: 'go', confirm: 'confirm' }
  const answer = async <T,>(given: T | (() => Promise<T>)): Promise<T> => typeof given === 'function' ? await (given as () => Promise<T>)() : given
  return {
    rig: state,
    asks: {
      planCard: async (card, signal) => { state.cards.push(card); state.signals.push(signal); return await answer(state.plan) },
      confirm: async (spec, signal) => { state.sheets.push(spec); state.signals.push(signal); return await answer(state.confirm) }
    }
  }
}

function build (options: { seated?: boolean, now?: () => number, view?: PlanView } = {}) {
  const { rig: asked, asks } = rig()
  const counts = createAgentCounts()
  let seated = options.seated !== false
  const gate = createAgentGate({
    view: options.view ?? registry,
    agentNamed: (principal) => principal === AGENT ? { name: 'Helper' } : undefined,
    asks: () => seated ? asks : undefined,
    now: options.now ?? (() => 0),
    decode: (decoder, payload) => decodeFacts(decoder, payload),
    counts
  })
  const call = (code: string, fn: string, args: readonly unknown[] = [], principal = AGENT, signal: AbortSignal = never): AgentCall => ({ principal, code, fn, args, signal })
  return { gate, asked, counts, call, unseat: () => { seated = false } }
}

const refusal = async (work: Promise<unknown>): Promise<{ code: string, message: string, platformCode: string | undefined } | 'resolved'> => {
  try {
    await work
    return 'resolved'
  } catch (error) {
    const { code, message, platformCode } = error as { code: string, message: string, platformCode?: string }
    return { code, message, platformCode }
  }
}

/** One function of the official modules for each section they have; the table itself, with resource-sharing, is tested in the standards. */
const SAMPLES: ReadonlyArray<readonly [Section, string, string, readonly unknown[], AgentFloor]> = [
  ['read', 'IPFS_0_1', 'get', ['x'], 'free'],
  ['write', 'IPFS_0_1', 'add', [NOTE], 'gate'],
  ['addresses', 'NOSTR_0_1', 'getPublicKey', [], 'free'],
  ['account', 'NOSTR_0_1', 'signEvent', [{}], 'own-sheet'],
  ['crypto-access', 'CRYPTO_ACCESS_0_1', 'supported', [], 'free'],
  ['payments', 'PAY_0_1', 'request', [], 'own-sheet'],
  ['name-resolution', 'NAMES_0_1', 'resolve', ['a.eth'], 'free'],
  ['data-gathering', 'DATA_GATHERING_0_1', 'mount', ['a', 'b', 'c'], 'free'],
  ['score', 'WEB3_SCORE_0_1', 'websiteScore', ['a.eth'], 'free'],
  ['integration-list', 'INTEGRATION_LIST_0_1', 'list', [], 'free'],
  ['protocol', 'PROTOCOL_0_1', 'canonical', ['web3', 'a'], 'gate']
]

const IPFS_STEP = { code: 'IPFS_0_1', fn: 'add', why: 'Keep the note' }

describe('the floors of an AI agent', () => {
  it('asks the person for a call of a section that writes or spends, once for the plan and once for the call', async () => {
    const { gate, asked, call } = build()
    await gate.admit(call('IPFS_0_1', 'add', [NOTE, 'note.txt']))
    expect(asked.cards).toHaveLength(1)
    expect(asked.sheets).toHaveLength(1)
    expect(asked.sheets[0]).toMatchObject({ asker: { label: 'AI agent: Helper' }, code: 'IPFS_0_1', confirmLabel: 'Allow' })
  })

  it('asks nothing for a call of a section that only reads, whatever it is given', async () => {
    const { gate, asked, call } = build()
    await gate.admit(call('IPFS_0_1', 'get', ['x']))
    await gate.admit(call('ETH_NET_0_1', 'getBalance', ['0x00']))
    expect(asked.cards).toHaveLength(0)
    expect(asked.sheets).toHaveLength(0)
  })

  it('makes an Account call need a plan and leaves its own sheet to confirm it', async () => {
    const { gate, asked, call } = build()
    await gate.admit(call('ETH_0_1', 'signMessage', ['hello']))
    expect(asked.cards).toHaveLength(1)
    expect(asked.sheets).toHaveLength(0)
  })

  it('keeps the rules a site has today: a caller that is no agent is never asked and never refused', async () => {
    const { gate, asked, call } = build()
    await gate.admit(call('IPFS_0_1', 'add', [NOTE], SITE))
    await gate.admit(call('ETH_NET_0_1', 'sendRawTransaction', ['0x00'], SITE))
    expect(asked.cards).toHaveLength(0)
    expect(asked.sheets).toHaveLength(0)
    expect(gate.isAgent(SITE)).toBe(false)
    expect(gate.isAgent(AGENT)).toBe(true)
  })

  it('decides every section the official modules have: a section marked for the gate asks twice, one with its own sheet asks for the plan only, a free one not at all', async () => {
    for (const [section, code, fn, args, floor] of SAMPLES) {
      const { gate, asked, call } = build()
      await gate.admit(call(code, fn, args))
      expect({ section, cards: asked.cards.length, sheets: asked.sheets.length }).toEqual({ section, cards: floor === 'free' ? 0 : 1, sheets: floor === 'gate' ? 1 : 0 })
    }
  })

  it('refuses a call that names no function of a code it defines', async () => {
    const { gate, asked, call } = build()
    expect(await refusal(gate.admit(call('IPFS_0_1', 'nothing')))).toMatchObject({ code: 'denied' })
    expect(await refusal(gate.admit(call('NOPE_0_1', 'add')))).toMatchObject({ code: 'denied' })
    expect(asked.cards).toHaveLength(0)
  })
})

describe('a payment or a signature no sheet of the browser\'s own asks about', () => {
  it.each([MODULES.payments.code, MODULES.signing.code, MODULES.account.code])('is confirmed at each call of %s, also inside a plan the person accepted', async (code) => {
    const { gate, asked, call } = build({ view: standardsWith().view })
    await gate.declare(AGENT, [{ code, fn: 'act', why: 'Pay the invoice' }], uses, never)
    expect(asked.cards[0]?.steps.map((step) => step.asks)).toEqual([true])
    for (const _ of [1, 2, 3]) await gate.admit(call(code, 'act'))
    expect(asked.cards).toHaveLength(1)
    expect(asked.sheets).toHaveLength(3)
    expect(asked.sheets[2]).toMatchObject({ asker: { label: 'AI agent: Helper' }, code, confirmLabel: 'Allow', agentWords: 'Pay the invoice' })
  })

  it('is one the browser\'s own code defines too, when a resolver answers it: the change of a name\'s record', async () => {
    const { gate, asked, call } = build()
    await gate.admit(call('NAMES_0_2', 'setRecord', ['a.eth', 'contenthash', 'ipfs://x']))
    expect({ cards: asked.cards.length, sheets: asked.sheets.length }).toEqual({ cards: 1, sheets: 1 })
  })

  it('goes no further on a Reject', async () => {
    const { gate, asked, call } = build({ view: standardsWith().view })
    asked.confirm = 'reject'
    expect(await refusal(gate.admit(call(MODULES.payments.code, 'act')))).toMatchObject({ code: 'denied' })
  })
})

describe('the plan', () => {
  it('lets a call in the accepted plan ask only its own question, with the reason the agent gave', async () => {
    const { gate, asked, call } = build()
    await gate.declare(AGENT, [IPFS_STEP], uses, never)
    expect(asked.cards).toHaveLength(1)
    expect(asked.cards[0]).toMatchObject({ agent: 'Helper', changed: false })
    expect(asked.cards[0]?.steps).toEqual([{ words: 'Keep files on this computer through IPFS', fn: 'add', why: 'Keep the note', asks: true }])
    await gate.admit(call('IPFS_0_1', 'add', [NOTE, 'note.txt']))
    expect(asked.cards).toHaveLength(1)
    expect(asked.sheets).toHaveLength(1)
    expect(asked.sheets[0]?.agentWords).toBe('Keep the note')
  })

  it('asks for a new card when a call is outside the accepted plan, naming the step as added and the agent as giving no reason', async () => {
    const { gate, asked, call } = build()
    await gate.declare(AGENT, [IPFS_STEP], uses, never)
    await gate.admit(call('IPFS_0_1', 'pin', ['bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi']))
    expect(asked.cards).toHaveLength(2)
    expect(asked.cards[1]).toMatchObject({ changed: true })
    expect(asked.cards[1]?.steps.map((step) => [step.fn, step.added])).toEqual([['add', undefined], ['pin', true]])
    expect(asked.sheets[0]?.agentWords).toBe('')
    // The step is in the plan now: the next call of it asks only its own question.
    await gate.admit(call('IPFS_0_1', 'pin', ['bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi']))
    expect(asked.cards).toHaveLength(2)
    expect(asked.sheets).toHaveLength(2)
  })

  it('asks for the plan again once its time has run out', async () => {
    let time = 1000
    const { gate, asked, call } = build({ now: () => time })
    await gate.declare(AGENT, [IPFS_STEP], uses, never)
    time += PLAN_VALID_MS - 1
    await gate.admit(call('IPFS_0_1', 'add', [NOTE]))
    expect(asked.cards).toHaveLength(1)
    time += 1
    await gate.admit(call('IPFS_0_1', 'add', [NOTE]))
    expect(asked.cards).toHaveLength(2)
    expect(asked.cards[1]).toMatchObject({ changed: true })
  })

  it('ends the plan the agent had when it declares another, and when the person stops it', async () => {
    const { gate, asked, call } = build()
    await gate.declare(AGENT, [IPFS_STEP], uses, never)
    await gate.declare(AGENT, [{ code: 'IPFS_0_1', fn: 'pin', why: 'Keep it' }], uses, never)
    await gate.admit(call('IPFS_0_1', 'add', [NOTE]))
    expect(asked.cards.map((card) => card.changed)).toEqual([false, false, true])
    gate.end(AGENT)
    await gate.admit(call('IPFS_0_1', 'pin', ['bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi']))
    expect(asked.cards.map((card) => card.changed)).toEqual([false, false, true, true])
  })

  it('accepts a plan of steps that ask nothing without a card', async () => {
    const { gate, asked } = build()
    await gate.declare(AGENT, [{ code: 'IPFS_0_1', fn: 'get', why: 'Read it' }], uses, never)
    expect(asked.cards).toHaveLength(0)
    expect(gate.plans.accepted(AGENT)).toHaveLength(1)
  })

  it('refuses a plan from a caller that is no agent, and a plan that is malformed', async () => {
    const { gate, asked } = build()
    expect(await refusal(gate.declare(SITE, [IPFS_STEP], uses, never))).toMatchObject({ code: 'denied' })
    expect(await refusal(gate.declare(AGENT, [], uses, never))).toMatchObject({ code: 'invalid' })
    expect(await refusal(gate.declare(AGENT, [IPFS_STEP], () => false, never))).toMatchObject({ code: 'invalid' })
    expect(asked.cards).toHaveLength(0)
  })

  it('refuses a second plan while the first waits for the person', async () => {
    const { gate, asked } = build()
    let answer: (value: PlanAnswer) => void = () => undefined
    asked.plan = async () => await new Promise<PlanAnswer>((resolve) => { answer = resolve })
    const first = gate.declare(AGENT, [IPFS_STEP], uses, never)
    expect(await refusal(gate.declare(AGENT, [IPFS_STEP], uses, never))).toMatchObject({ code: 'limit' })
    answer('go')
    await first
  })
})

describe('no path lets a call that needs the person through without their press', () => {
  const denial = { code: 'denied', message: 'this call is not allowed', platformCode: undefined }

  it('refuses a call when the person says Not now to the plan, with the refusal of a person\'s no', async () => {
    const { gate, asked, call } = build()
    asked.plan = 'not-now'
    expect(await refusal(gate.admit(call('IPFS_0_1', 'add', [NOTE])))).toEqual(denial)
    expect(asked.sheets).toHaveLength(0)
    expect(gate.plans.accepted(AGENT)).toEqual([])
  })

  it('refuses a call when the person rejects it, and when the plan was accepted', async () => {
    const { gate, asked, call } = build()
    asked.confirm = 'reject'
    expect(await refusal(gate.admit(call('IPFS_0_1', 'add', [NOTE])))).toEqual(denial)
    expect(await refusal(gate.admit(call('IPFS_0_1', 'add', [NOTE])))).toEqual(denial)
    expect(asked.sheets).toHaveLength(2)
  })

  it('tells the agent the same thing whichever question was refused, and whichever way a question failed to be asked', async () => {
    const outcomes: unknown[] = []
    for (const setup of [
      (r: Rig) => { r.plan = 'not-now' },
      (r: Rig) => { r.confirm = 'reject' },
      (r: Rig) => { r.plan = async () => { throw new Error('the overlay is gone') } },
      (r: Rig) => { r.confirm = async () => { throw new Error('no window') } }
    ]) {
      const { gate, asked, call } = build()
      setup(asked)
      outcomes.push(await refusal(gate.admit(call('IPFS_0_1', 'add', [NOTE]))))
    }
    expect(outcomes).toEqual([denial, denial, denial, denial])
  })

  it('refuses every confirmable call when no question can be asked', async () => {
    const { gate, call } = build({ seated: false })
    expect(await refusal(gate.admit(call('IPFS_0_1', 'add', [NOTE])))).toEqual(denial)
    expect(await refusal(gate.admit(call('ETH_NET_0_1', 'sendRawTransaction', ['0x00'])))).toEqual(denial)
    expect(await refusal(gate.declare(AGENT, [IPFS_STEP], uses, never))).toEqual(denial)
  })

  it('refuses a call whose confirmation can no longer be asked, though its plan was accepted', async () => {
    const { gate, asked, call, unseat } = build()
    await gate.declare(AGENT, [IPFS_STEP], uses, never)
    unseat()
    expect(await refusal(gate.admit(call('IPFS_0_1', 'add', [NOTE])))).toEqual(denial)
    expect(asked.sheets).toEqual([])
  })

  it('still lets a call that asks nothing through when no question can be asked', async () => {
    const { gate, call } = build({ seated: false })
    await gate.admit(call('IPFS_0_1', 'get', ['x']))
  })

  it('closes the call, and never lets it through, when it is aborted while the person is answering', async () => {
    const { gate, asked, call } = build()
    const abort = new AbortController()
    asked.confirm = async () => {
      abort.abort()
      return 'confirm'
    }
    await gate.declare(AGENT, [IPFS_STEP], uses, never)
    expect(await refusal(gate.admit(call('IPFS_0_1', 'add', [NOTE], AGENT, abort.signal)))).toMatchObject({ code: 'closed' })
  })

  it('closes a call already aborted before it asks anything', async () => {
    const { gate, asked, call } = build()
    const abort = new AbortController()
    abort.abort()
    expect(await refusal(gate.admit(call('IPFS_0_1', 'add', [NOTE], AGENT, abort.signal)))).toMatchObject({ code: 'closed' })
    expect(asked.cards).toHaveLength(0)
  })

  it('closes a call when the question closes under it, and a plan the same', async () => {
    const { gate, asked, call } = build()
    asked.plan = 'closed'
    expect(await refusal(gate.admit(call('IPFS_0_1', 'add', [NOTE])))).toMatchObject({ code: 'closed' })
    expect(await refusal(gate.declare(AGENT, [IPFS_STEP], uses, never))).toMatchObject({ code: 'closed' })
    asked.plan = 'go'
    asked.confirm = 'closed'
    expect(await refusal(gate.admit(call('IPFS_0_1', 'add', [NOTE])))).toMatchObject({ code: 'closed' })
  })

  it('does not let a call through on an answer the person did not give', async () => {
    const { gate, asked, call } = build()
    asked.confirm = (async () => 'yes') as unknown as () => Promise<CallAnswer>
    // Only the one answer the sheet gives for a press lets the call on; anything else is read as a no.
    expect(await refusal(gate.admit(call('IPFS_0_1', 'add', [NOTE])))).toEqual(denial)
  })

  it('does not take a plan the person did not accept for one they did', async () => {
    const { gate, asked, call } = build()
    asked.plan = (async () => 'maybe') as unknown as () => Promise<PlanAnswer>
    expect(await refusal(gate.declare(AGENT, [IPFS_STEP], uses, never))).toMatchObject({ code: 'denied' })
    expect(gate.plans.accepted(AGENT)).toEqual([])
    expect(await refusal(gate.admit(call('IPFS_0_1', 'add', [NOTE])))).toMatchObject({ code: 'denied' })
    expect(asked.sheets).toHaveLength(0)
  })
})

describe('one question at a time', () => {
  it('asks the calls of one agent in turn, never two sheets at once', async () => {
    const { gate, asked, call } = build()
    await gate.declare(AGENT, [IPFS_STEP], uses, never)
    const open: Array<(value: CallAnswer) => void> = []
    asked.confirm = async () => await new Promise<CallAnswer>((resolve) => { open.push(resolve) })
    const first = gate.admit(call('IPFS_0_1', 'add', [NOTE, 'a']))
    const second = gate.admit(call('IPFS_0_1', 'add', [NOTE, 'b']))
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(open).toHaveLength(1)
    open[0]?.('confirm')
    await first
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(open).toHaveLength(2)
    open[1]?.('reject')
    expect(await refusal(second)).toMatchObject({ code: 'denied' })
  })

  it('refuses a call past the number that may wait', async () => {
    const { gate, asked, call } = build()
    await gate.declare(AGENT, [IPFS_STEP], uses, never)
    asked.confirm = async () => await new Promise<CallAnswer>(() => undefined)
    const waiting = Array.from({ length: MAX_WAITING }, () => refusal(gate.admit(call('IPFS_0_1', 'add', [NOTE]))))
    expect(await refusal(gate.admit(call('IPFS_0_1', 'add', [NOTE])))).toMatchObject({ code: 'limit' })
    expect(gate.end(AGENT)).toBe(MAX_WAITING)
    void waiting
  })

  it('does not hold one agent\'s question against another caller', async () => {
    const { gate, asked, call } = build()
    await gate.declare(AGENT, [IPFS_STEP], uses, never)
    asked.confirm = async () => await new Promise<CallAnswer>(() => undefined)
    void gate.admit(call('IPFS_0_1', 'add', [NOTE]))
    await gate.admit(call('IPFS_0_1', 'add', [NOTE], SITE))
    gate.end(AGENT)
  })
})

describe('Stop', () => {
  it('closes the questions open for the agent, ends its plan and refuses the calls waiting as closed', async () => {
    const { gate, asked, call } = build()
    await gate.declare(AGENT, [IPFS_STEP], uses, never)
    asked.confirm = async () => await new Promise<CallAnswer>((resolve) => { asked.signals.at(-1)?.addEventListener('abort', () => { resolve('closed') }) })
    const first = refusal(gate.admit(call('IPFS_0_1', 'add', [NOTE])))
    const second = refusal(gate.admit(call('IPFS_0_1', 'add', [NOTE])))
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(gate.end(AGENT)).toBe(2)
    expect(await first).toMatchObject({ code: 'closed' })
    expect(await second).toMatchObject({ code: 'closed' })
    expect(asked.signals.at(-1)?.aborted).toBe(true)
    expect(gate.plans.accepted(AGENT)).toEqual([])
  })

  it('leaves the agent able to ask again afterwards', async () => {
    const { gate, asked, call } = build()
    gate.end(AGENT)
    await gate.admit(call('IPFS_0_1', 'add', [NOTE]))
    expect(asked.sheets).toHaveLength(1)
  })
})

describe('the counts', () => {
  it('counts plan cards and confirmations by outcome and by section, and nothing else', async () => {
    const { gate, asked, counts, call } = build()
    await gate.admit(call('IPFS_0_1', 'add', [NOTE]))
    asked.confirm = 'reject'
    await refusal(gate.admit(call('IPFS_0_1', 'add', [NOTE])))
    asked.plan = 'not-now'
    gate.end(AGENT)
    await refusal(gate.admit(call('ETH_NET_0_1', 'sendRawTransaction', ['0x00'])))
    const reading = counts.reading()
    expect(reading.plan.accepted).toEqual({ write: 1 })
    expect(reading.plan.declined).toEqual({ write: 1 })
    expect(reading.confirm.accepted).toEqual({ write: 1 })
    expect(reading.confirm.declined).toEqual({ write: 1 })
    expect(JSON.stringify(reading)).not.toMatch(/IPFS|ETH|note|0x00/)
  })
})
