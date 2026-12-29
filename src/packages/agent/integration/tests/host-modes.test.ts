import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, describe, expect, it } from 'vitest'
import { AGENT_MODES } from '../../../../contracts/index.js'
import type { AgentMode, AgentPlanStep, CodeHandle } from '../../../../contracts/index.js'
import type { StoredTask } from '../bounds.js'
import { createCodeAccess } from '../codes/access.js'
import { idbCountStorage, openCodeCounter } from '../codes/counts.js'
import type { CodeCounter } from '../codes/counts.js'
import { createAgentHost } from '../host-core.js'
import type { AgentHost } from '../host-core.js'
import { lastTaskOf } from '../last-task.js'
import { MODE_INSTRUCTIONS, toolWords } from '../modes.js'
import type { HostMessage } from '../protocol.js'
import { openConversationStore } from '../store.js'
import type { ConversationStore } from '../store.js'
import { openModel, settled } from './fake-model.js'
import type { FakeModel } from './fake-model.js'

const usage = { inputTokens: 10, outputTokens: 5 }
const STEP: AgentPlanStep = { code: 'IPFS_0_2', fn: 'add', why: 'Keep the note.' }
const denied = (): Error => Object.assign(new Error('x'), { code: 'denied' })

/** The agent's page with an IPFS handle that keeps (a gate call that stays here), pins (a gate call that leaves) and reads (free), and a mode the test changes. */
describe('the hidden page of the built-in agent, told the mode the person put it in', () => {
  let store: ConversationStore
  let model: FakeModel
  let host: AgentHost
  let counter: CodeCounter
  let mode: AgentMode
  let reads: number
  let plans: AgentPlanStep[][]
  /** What the person's press on the plan does; it may change `mode`, as the browser does when it ends Plan mode. */
  let planAnswer: () => Promise<void>
  let kept: () => unknown
  let clock: number
  let ids: number

  const handle = (): CodeHandle => Object.freeze({
    code: 'IPFS_0_2',
    add: async () => await Promise.resolve(kept()),
    pin: async () => await Promise.resolve({ cid: 'bafy', bytes: 1 }),
    get: async () => await Promise.resolve(new Uint8Array([1]))
  }) as unknown as CodeHandle

  async function begin (options: { told?: boolean } = {}): Promise<void> {
    const access = createCodeAccess({
      use: async (codes) => codes.map((code) => code === 'IPFS_0_2' ? handle() : null),
      plan: async (steps) => { plans.push([...steps]); await planAnswer() },
      ...(options.told === false ? {} : { mode: async () => { reads += 1; return mode } })
    }, counter)
    host = createAgentHost({
      store, model: async () => model.handle, post: (_message: HostMessage) => {}, now: () => ++clock, newId: () => `id${String(++ids)}`, codes: access,
      ...(options.told === false ? {} : { mode: async () => mode })
    })
  }

  const toolStep = async (id: string, name: string, args: Record<string, unknown>): Promise<void> => {
    model.push({ type: 'toolCall', id, name, arguments: JSON.stringify(args) })
    model.finish({ stopReason: 'tool', usage })
    await settled()
  }
  const lastToolText = (): string => {
    const part = model.requests.at(-1)?.input.at(-1)?.parts[0]
    return part?.type === 'text' ? part.text : ''
  }
  const describes = (request: number, name: string): string => model.requests[request]?.tools?.find((tool) => tool.name === name)?.description ?? ''
  const taskOf = async (): Promise<StoredTask | undefined> => (await store.get('id1'))?.tasks?.at(-1)

  beforeEach(async () => {
    store = await openConversationStore(new IDBFactory())
    model = openModel()
    counter = await openCodeCounter(idbCountStorage(new IDBFactory()))
    mode = 'manual'
    reads = 0
    plans = []
    planAnswer = async () => {}
    kept = () => ({ cid: 'bafy' })
    clock = 1000
    ids = 0
  })

  it.each(AGENT_MODES)('says the mode %s in the instructions of the request, and the plan words of that mode only', async (told) => {
    mode = told
    await begin()
    const sending = host.handle({ type: 'send', id: null, text: 'keep a note' })
    await settled()
    const words = model.requests[0]?.instructions ?? ''
    expect(words).toContain(MODE_INSTRUCTIONS[told])
    for (const other of AGENT_MODES.filter((each) => each !== told)) expect(words, other).not.toContain(MODE_INSTRUCTIONS[other])
    model.finish({ stopReason: 'end', usage })
    await sending
  })

  it('reads the mode at the start of each request, so a change between two is told in the second and the tools stay the same', async () => {
    await begin()
    const sending = host.handle({ type: 'send', id: null, text: 'keep a note' })
    await settled()
    mode = 'plan'
    await toolStep('c1', 'IPFS_0_2__get', { cid: 'bafy' })
    mode = 'edits'
    await toolStep('c2', 'IPFS_0_2__get', { cid: 'bafy' })
    model.finish({ stopReason: 'end', usage })
    await sending
    expect(model.requests.map((request) => request.instructions.includes(MODE_INSTRUCTIONS.manual))).toEqual([true, false, false])
    expect(model.requests[1]?.instructions).toContain(MODE_INSTRUCTIONS.plan)
    expect(model.requests[2]?.instructions).toContain(MODE_INSTRUCTIONS.edits)
    const names = model.requests.map((request) => request.tools?.map((tool) => tool.name))
    expect(names[1]).toEqual(names[0])
    expect(names[2]).toEqual(names[0])
    expect(names[0]).toContain('plan')
  })

  it('words the line of each tool that asks by the mode of the request: the call that stays here is asked in Manual only and refused in Plan, the one that leaves is asked in Edit automatically too', async () => {
    await begin()
    const sending = host.handle({ type: 'send', id: null, text: 'keep a note' })
    await settled()
    for (const next of ['plan', 'edits', 'auto'] as const) {
      mode = next
      await toolStep(`c-${next}`, 'IPFS_0_2__get', { cid: 'bafy' })
    }
    model.finish({ stopReason: 'end', usage })
    await sending
    const asked = 'The person confirms each call of it, and you declare it with the plan tool first.'
    expect(describes(0, 'IPFS_0_2__add')).toContain(asked)
    expect(describes(1, 'IPFS_0_2__add')).toContain('in Plan mode a call of it is refused with no question')
    expect(describes(2, 'IPFS_0_2__add')).not.toContain('confirms')
    expect(describes(2, 'IPFS_0_2__pin')).toContain(asked)
    expect(describes(3, 'IPFS_0_2__add')).not.toContain('confirms')
    expect(describes(3, 'IPFS_0_2__pin')).not.toContain('confirms')
    expect(describes(0, 'IPFS_0_2__get')).toBe(describes(3, 'IPFS_0_2__get'))
    expect(describes(0, 'IPFS_0_2__add')).toBe(toolWords('manual', { floor: 'gate', effect: 'local', base: describes(2, 'IPFS_0_2__add') }))
  })

  it('tells the model, in Plan mode, that a call the browser refused is the mode\'s and not the person\'s no, and does not count it as a no', async () => {
    mode = 'plan'
    await begin()
    kept = () => { throw denied() }
    const sending = host.handle({ type: 'send', id: null, text: 'keep a note' })
    await settled()
    await toolStep('c1', 'IPFS_0_2__add', { bytes: 'AQID' })
    expect(lastToolText()).toContain('Plan mode')
    expect(lastToolText()).toContain('the person was not asked')
    expect(lastToolText()).not.toContain('the person did not allow it')
    model.finish({ stopReason: 'end', usage })
    await sending
    const calls = (await taskOf())?.steps.flatMap((step) => step.kind === 'model' ? step.calls : []) ?? []
    expect(calls).toMatchObject([{ name: 'IPFS_0_2__add', outcome: 'error', summary: 'refused: Plan mode' }])
    expect(counter.usage().calls['IPFS_0_2']).toMatchObject({ denied: 1, declined: 0 })
  })

  it('tells the same refusal as the person\'s no in Manual, which is what it is there', async () => {
    await begin()
    kept = () => { throw denied() }
    const sending = host.handle({ type: 'send', id: null, text: 'keep a note' })
    await settled()
    await toolStep('c1', 'IPFS_0_2__add', { bytes: 'AQID' })
    expect(lastToolText()).toContain('the person did not allow it')
    model.finish({ stopReason: 'end', usage })
    await sending
    expect(counter.usage().calls['IPFS_0_2']).toMatchObject({ denied: 1, declined: 0 })
  })

  describe('the plan that ends Plan mode', () => {
    it('is told to the model as approved with the mode it is in now, read after the press, so the same task goes on and the next request says that mode', async () => {
      mode = 'plan'
      await begin()
      planAnswer = async () => { mode = 'edits' }
      const sending = host.handle({ type: 'send', id: null, text: 'keep a note' })
      await settled()
      await toolStep('p1', 'plan', { steps: [{ code: STEP.code, function: STEP.fn, why: STEP.why }] })
      expect(plans).toEqual([[STEP]])
      expect(lastToolText()).toContain('The person approved the plan')
      expect(lastToolText()).toContain('the mode is now Edit automatically')
      expect(lastToolText()).toContain('Carry the plan out now, in this same task')
      expect(model.requests[1]?.instructions).toContain(MODE_INSTRUCTIONS.edits)
      await toolStep('c1', 'IPFS_0_2__add', { bytes: 'AQID' })
      expect(lastToolText()).toContain('cid')
      model.push({ type: 'text', text: 'Kept.' })
      model.finish({ stopReason: 'end', usage })
      await sending
      const task = await taskOf()
      expect(task?.state).toBe('done')
      expect(task?.modes).toEqual({ plan: 1, edits: 2 })
    })

    it('is told Keep planning as a wish to plan more with the mode still Plan, and the task goes on in Plan', async () => {
      mode = 'plan'
      await begin()
      planAnswer = async () => { throw denied() }
      const sending = host.handle({ type: 'send', id: null, text: 'keep a note' })
      await settled()
      await toolStep('p1', 'plan', { steps: [{ code: STEP.code, function: STEP.fn, why: STEP.why }] })
      expect(lastToolText()).toContain('The person wants more planning')
      expect(lastToolText()).toContain('The mode is still Plan')
      expect(model.requests[1]?.instructions).toContain(MODE_INSTRUCTIONS.plan)
      model.finish({ stopReason: 'end', usage })
      await sending
      expect(counter.usage().plans).toEqual({ allowed: 0, declined: 1, failed: 0 })
      expect((await taskOf())?.modes).toEqual({ plan: 2 })
    })
  })

  it('keeps counts per mode of the requests of a task, and nothing of what was asked or answered, and the report\'s last task states them', async () => {
    await begin()
    const sending = host.handle({ type: 'send', id: null, text: 'a private thing to keep' })
    await settled()
    mode = 'plan'
    await toolStep('c1', 'IPFS_0_2__get', { cid: 'bafy' })
    await toolStep('c2', 'IPFS_0_2__get', { cid: 'bafy' })
    mode = 'auto'
    await toolStep('c3', 'IPFS_0_2__get', { cid: 'bafy' })
    model.push({ type: 'text', text: 'A private answer.' })
    model.finish({ stopReason: 'end', usage })
    await sending
    const task = await taskOf()
    expect(task?.modes).toEqual({ manual: 1, plan: 2, auto: 1 })
    const conversation = await store.get('id1')
    const last = lastTaskOf(conversation === undefined ? [] : [conversation])
    expect(last?.modes).toEqual({ manual: 1, plan: 2, auto: 1 })
    expect(JSON.stringify(task?.modes)).not.toMatch(/private/)
  })

  describe('the mode said to the panel', () => {
    let posted: HostMessage[]
    const upon = async (options: { told?: boolean } = {}): Promise<void> => {
      await begin(options)
      posted = []
      host = createAgentHost({
        store, model: async () => model.handle, post: (message: HostMessage) => { posted.push(message) }, now: () => ++clock, newId: () => `id${String(++ids)}`,
        ...(options.told === false ? {} : { mode: async () => { reads += 1; return mode } })
      })
    }
    const saidModes = (): string[] => posted.flatMap((message) => message.type === 'mode' ? [message.mode] : [])

    it.each(AGENT_MODES)('says %s when the panel says hello and again when it asks, as the page reads it each time', async (told) => {
      mode = told
      await upon()
      await host.handle({ type: 'hello' })
      expect(posted.map((message) => message.type).slice(0, 3)).toEqual(['ready', 'mode', 'list'])
      expect(saidModes()).toEqual([told])
      mode = told === 'plan' ? 'auto' : 'plan'
      await host.handle({ type: 'mode' })
      expect(saidModes()).toEqual([told, mode])
    })

    it('says Manual when the page has no mode member, when it cannot read the mode, and when what it reads is none of the four', async () => {
      await upon({ told: false })
      await host.handle({ type: 'mode' })
      expect(saidModes()).toEqual(['manual'])
      await upon()
      mode = 'x' as unknown as AgentMode
      await host.handle({ type: 'mode' })
      expect(saidModes()).toEqual(['manual'])
      posted = []
      host = createAgentHost({ store, model: async () => model.handle, post: (message: HostMessage) => { posted.push(message) }, now: () => ++clock, newId: () => `id${String(++ids)}`, mode: async () => { throw denied() } })
      await host.handle({ type: 'mode' })
      expect(saidModes()).toEqual(['manual'])
    })
  })

  it('tells Manual when the page has no mode member, as the plan words always said, and keeps no count', async () => {
    await begin({ told: false })
    const sending = host.handle({ type: 'send', id: null, text: 'keep a note' })
    await settled()
    expect(model.requests[0]?.instructions).toContain(MODE_INSTRUCTIONS.manual)
    expect(describes(0, 'IPFS_0_2__add')).toContain('The person confirms each call of it')
    model.finish({ stopReason: 'end', usage })
    await sending
    expect((await taskOf())?.modes).toBeUndefined()
    expect(reads).toBe(0)
  })
})
