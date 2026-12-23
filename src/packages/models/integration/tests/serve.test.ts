import { describe, expect, it, vi } from 'vitest'
import { reportCondition } from '../condition.js'
import { factsOf } from '../report.js'
import { MOVED_NAME } from '../move-notes.js'
import { answerAsk } from '../serve.js'
import { modelsState } from '../view.js'
import { fakePlan, rig } from './support.js'

const stateOf = (r: ReturnType<typeof rig>) => async () => await modelsState(r.shared, r.service, r.service.signInState())
const ask = async (r: ReturnType<typeof rig>, message: object) => await answerAsk(r.service, stateOf(r), { id: '1', ...message })

describe('the page\'s asks', () => {
  it('answers each with the state, and refuses in its own words what is wrong', async () => {
    const r = rig()
    expect(await ask(r, { type: 'add', kind: 'openai', name: 'x', key: 'sk-one' })).toMatchObject({ id: '1', ok: true, state: { rows: [expect.objectContaining({ kind: 'openai', on: true })] } })
    const [row] = r.store.list()
    expect(await ask(r, { type: 'change', connection: row?.id, on: false })).toMatchObject({ ok: true })
    expect(await ask(r, { type: 'paid', on: true })).toMatchObject({ state: { paid: true } })
    r.kept.set(MOVED_NAME, JSON.stringify({ off: [] }))
    expect(await ask(r, { type: 'movedSeen' })).toMatchObject({ ok: true, state: { moved: { off: [], tied: [] } } })
    expect(r.kept.get(MOVED_NAME)).toBeNull()
    expect(await ask(r, { type: 'remove', connection: 'model-ffffffffffff' })).toMatchObject({ ok: false, reason: 'unknown-connection' })
  })

  it('checks every field again, and answers nothing that carries no id or is its own push', async () => {
    const r = rig()
    for (const bad of [{ type: 'add', kind: 'openai', name: 'x'.repeat(81) }, { type: 'add', kind: 'openai', name: 'x', key: 5 }, { type: 'order', connection: 'a', direction: 'left' }, { type: 'choose', connection: 'a' }, { type: 'choose', connection: 'a', effort: 'turbo' }, { type: 'paid', on: 'yes' }, { type: 'change', connection: 'a' }, { type: 'nope' }]) {
      expect(await ask(r, bad), JSON.stringify(bad)).toMatchObject({ ok: false, reason: 'invalid-request' })
    }
    for (const none of [null, {}, { id: '', type: 'state' }, { type: 'state' }]) expect(await answerAsk(r.service, stateOf(r), none)).toBeUndefined()
    expect(r.engine.listed).toEqual([])
  })
})

describe('what the page is told', () => {
  it('holds no key, address or token in any field', async () => {
    const r = rig({ plan: fakePlan() })
    await r.add()
    await r.local()
    await r.plan()
    const state = await stateOf(r)()
    expect(JSON.stringify(state.rows)).not.toMatch(/sk-|api\.|127\.0\.0\.1|https?:|refresh|access/)
    expect(state.kinds.map((kind) => kind.kind)).not.toContain('chatgpt-plan')
  })

  it('holds no account, client or token of a plan, in the page\'s state or in a report', async () => {
    const r = rig({ plan: fakePlan({ clientIdOf: async () => 'oaiapp_private', subjectOf: async () => 'user-private', accessFor: async () => 'access-private' }) })
    await r.plan()
    const told = JSON.stringify([(await stateOf(r)()).rows, factsOf({ ...r.shared, connections: r.store.list() }, true)])
    expect(told).not.toMatch(/oaiapp_|user-private|access-private|openai\.com/)
  })

  it('says a connection whose key is gone needs a sign-in, and counts today', async () => {
    const r = rig()
    const id = await r.add()
    r.keys.remove(id)
    r.usage.record(id, 'end', { inputTokens: 3, outputTokens: 2 })
    expect((await stateOf(r)()).rows[0]).toMatchObject({ state: 'needs-sign-in', reason: 'auth', calls: 1, inputTokens: 3, outputTokens: 2 })
  })
})

describe('what is told to the browser', () => {
  it('raises one standing report for the connections that cannot answer, and clears it', async () => {
    const r = rig()
    const first = await r.add()
    const second = await r.add()
    const condition = vi.fn()
    const report = () => { reportCondition({ ...r.shared, connections: r.store.list() }, condition) }
    r.health.failed(first, 'auth')
    report()
    expect(condition).toHaveBeenLastCalledWith('connections', expect.stringContaining('sign-in or the key'), { standing: true })
    r.health.failed(second, 'connection')
    report()
    expect(condition).toHaveBeenLastCalledWith('connections', '2 model connections cannot answer', { standing: true })
    r.health.answered(first)
    r.health.answered(second)
    report()
    expect(condition).toHaveBeenLastCalledWith('connections')
  })

  it('states facts of the report\'s shape that name no connection, address, key or model, however many connections there are', async () => {
    const r = rig()
    for (let index = 0; index < 16; index++) {
      const id = await r.add({ name: 'My secret name' })
      r.store.setChoice(id, { model: 'large' })
      r.usage.record(id, 'usage-limit', { inputTokens: 100000, outputTokens: 100000 })
    }
    r.engine.thinkingHeld = () => ({ conversations: 2, turns: 3, bytes: 10 })
    const facts = factsOf({ ...r.shared, connections: r.store.list() }, true)
    expect(Object.keys(facts).length).toBeLessThanOrEqual(128)
    for (const [key, value] of Object.entries(facts)) {
      expect(key).toMatch(/^[a-z][a-z0-9.-]{0,47}$/)
      if (typeof value === 'string') expect(value).toMatch(/^[A-Za-z0-9._-]{1,48}$/)
    }
    expect(JSON.stringify(facts)).not.toMatch(/secret|sk-|example|small|large/)
  })
})
