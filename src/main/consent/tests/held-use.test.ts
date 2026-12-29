import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createUseCapability } from '../../../broker/capabilities/use.js'
import { CodeGrantLedger } from '../../../broker/grants/code-grant-ledger.js'
import { handleControlRequest } from '../../../broker/transport/ipc.js'
import { APP, envelope, fakePortPair, fakeTransport, frameFor, stubBroker } from '../../../broker/transport/tests/ipc.test-helpers.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { LoadChoicesStore } from '../../verifier/load-choices.js'
import { heldCodeGrants } from '../../verifier/held-code-grants.js'
import type { DialogCaller } from '../request-grant.js'
import type { UncheckedSourceAnswer, UncheckedSourceFacts } from '../unchecked-source-prompt.js'

// A site is given a broad group of a code while its files are checked. A page of the same site that came over plain HTTP then asks for the code: the
// question the load of a server's files asks is put before it gets a handle, a no takes the group back, and a yes keeps it as given under plain HTTP.
const askAbout = vi.fn<(caller: DialogCaller | undefined, facts: UncheckedSourceFacts, signal?: AbortSignal) => Promise<UncheckedSourceAnswer>>()
vi.mock('../unchecked-source-prompt.js', () => ({ askAboutUncheckedSource: askAbout }))

const { createUncheckedSource } = await import('../../verifier/unchecked-source.js')
const { createHeldUse } = await import('../held-use.js')

const NET = 'BTC_NET_0_1'
const KEY = `use:${NET}:broadcast`
const TAB = 7
const providers = { hasProvider: () => true, call: async () => 1 }
const tick = async (): Promise<void> => { await new Promise((resolve) => { setTimeout(resolve, 0) }) }

function rig (options: { plain?: boolean, off?: Set<string> } = {}) {
  const module = moduleJson()
  module.groups.broadcast.risk = 9
  const registry = createStandardRegistry([module as StandardModule])
  const ledger = new CodeGrantLedger({ now: () => 5 })
  const off = options.off ?? new Set<string>()
  const real = createUseCapability({ ledger, standards: registry, standardSwitch: { isOn: (moduleCode) => !off.has(moduleCode) }, now: Date.now, canonical: (origin) => origin })
  const broker = stubBroker([], { use: real })
  const transport = fakeTransport(fakePortPair().pair)
  const choices = new LoadChoicesStore(null)
  const revoked: Array<[string, string, string]> = []
  const source = createUncheckedSource({
    broker: { app: { grants: async () => [], persistedAppsSync: () => [] }, onGrantsChanged: () => () => {}, revokePersisted: async () => true },
    choices,
    tabsOn: () => [],
    callerFor: () => ({}) as DialogCaller,
    heldKinds: [heldCodeGrants({ use: real, view: registry, iconOf: () => 'code-network', onRevoked: (origin, code, group) => { revoked.push([origin, code, group]) } })]
  })
  const plain = { on: options.plain ?? true }
  const heldUse = createHeldUse({ inTab: (_origin, caller) => caller as DialogCaller, onPlainHttp: (_origin, tab) => plain.on && tab === TAB, source: () => source, off: (code) => off.has(registry.lookup(code)?.code ?? '') })
  const ctx = { requestGrant: undefined, heldUse, standards: { useRouter: providers } }
  const give = (under?: 'checked' | 'unchecked-https' | 'unchecked-http', groups = ['read', 'broadcast']): void => {
    real.grant(APP, real.plan(APP, [NET]), { decision: 'remembered', groups: [{ code: NET, groups }] }, under === undefined ? {} : { givenUnder: under })
  }
  const page = () => {
    const event = frameFor(APP)
    return { ...event, sender: { ...event.sender, id: TAB } }
  }
  const request = async (event = page(), groups?: string[]): Promise<unknown> =>
    await handleControlRequest(broker, event, envelope('use.request', { codes: [NET], ...(groups === undefined ? {} : { groups }) }), transport, undefined, ctx)
  const row = () => real.granted(APP).find((grant) => grant.group === 'broadcast')
  return { real, choices, revoked, plain, source, give, page, request, row, off }
}

const answer = (load: boolean, dropped: string[] = []): UncheckedSourceAnswer => ({ load, kept: load && !dropped.includes(KEY) ? [KEY] : [], dropped: load ? dropped : [] })
const handle = { code: NET, functions: ['getBlockHeight', 'getUTXOs', 'broadcastTransaction'] }

beforeEach(() => { askAbout.mockReset() })

describe('a page that came over plain HTTP uses a broad group given while the files were checked', () => {
  it('is asked the question the load asks, about that group alone, before it gets the handle', async () => {
    const w = rig()
    w.give('checked')
    askAbout.mockResolvedValue(answer(true))
    const response = await w.request()

    expect(askAbout).toHaveBeenCalledTimes(1)
    const facts = askAbout.mock.calls[0]?.[1]
    expect(facts).toMatchObject({ origin: APP, scheme: 'http', grants: [], others: [{ key: KEY, detail: NET, risk: 9 }] })
    expect(facts?.others).toHaveLength(1)
    expect(response).toEqual({ id: 'req-1', ok: true, result: [handle] })
  })

  it('keeps the group as given under plain HTTP on a yes, so the same page is not asked again, nor a load over plain HTTP', async () => {
    const w = rig()
    w.give('checked')
    askAbout.mockResolvedValue(answer(true))
    await w.request()
    expect(w.row()).toMatchObject({ code: NET, group: 'broadcast', givenUnder: 'unchecked-http', duration: 'remembered' })

    expect(await w.request()).toEqual({ id: 'req-1', ok: true, result: [handle] })
    expect(askAbout).toHaveBeenCalledTimes(1)
  })

  it('takes the group back on a no, answers denied as a Not now does, leaves a mark for the code\'s other keepers, and answers the code null afterwards without a question', async () => {
    const w = rig()
    w.give('checked')
    askAbout.mockResolvedValue(answer(false))
    const response = await w.request()

    expect(response).toEqual({ id: 'req-1', ok: false, code: 'denied', message: expect.any(String) })
    expect(w.row(), 'the broad group is gone').toBeUndefined()
    expect(w.real.granted(APP).map((grant) => grant.group), 'the narrow one was not asked about and stays').toEqual(['read'])
    expect(w.revoked).toEqual([[APP, NET, 'broadcast']])
    expect(w.real.plan(APP, [NET]).codes[0]?.declined).toBe(true)
    expect(await w.request()).toMatchObject({ ok: true, result: [{ code: NET, functions: ['getBlockHeight', 'getUTXOs'] }] })
    expect(askAbout).toHaveBeenCalledTimes(1)
  })

  it('takes back what a switch left off and keeps the rest as given under plain HTTP', async () => {
    const w = rig()
    w.give('checked')
    askAbout.mockResolvedValue(answer(true, [KEY]))
    const response = await w.request()

    expect(response).toMatchObject({ ok: true, result: [{ code: NET, functions: ['getBlockHeight', 'getUTXOs'] }] })
    expect(w.row()).toBeUndefined()
    expect(w.real.plan(APP, [NET]).codes[0]?.declined, 'the code keeps a group, so it is asked about as it was').toBe(false)
  })

  it('is asked nothing about a code whose standard the person switched off, gets no handle, and is asked as before once it is on', async () => {
    const w = rig()
    w.give('checked')
    w.off.add(NET)
    askAbout.mockResolvedValue(answer(true))
    expect(await w.request()).toEqual({ id: 'req-1', ok: true, result: [null] })
    expect(askAbout, 'the switch is the answer: no question for a grant that serves nothing').not.toHaveBeenCalled()
    expect(w.row(), 'the grant is left as it was').toMatchObject({ givenUnder: 'checked' })

    w.off.delete(NET)
    expect(await w.request()).toEqual({ id: 'req-1', ok: true, result: [handle] })
    expect(askAbout).toHaveBeenCalledTimes(1)
  })

  it('is not asked about a group given under plain HTTP, but is about one given under https or with no record', async () => {
    for (const [under, asks] of [['unchecked-http', 0], ['unchecked-https', 1], [undefined, 1]] as const) {
      const w = rig()
      askAbout.mockReset()
      askAbout.mockResolvedValue(answer(true))
      w.give(under)
      expect(await w.request(), String(under)).toMatchObject({ ok: true })
      expect(askAbout, String(under)).toHaveBeenCalledTimes(asks)
    }
  })

  it('is not asked about a group below the broad risk, nor about one it did not ask for, nor when the document did not come over plain HTTP', async () => {
    const narrowed = rig()
    narrowed.give('checked')
    expect(await narrowed.request(undefined, ['read'])).toMatchObject({ ok: true, result: [{ code: NET, functions: ['getBlockHeight', 'getUTXOs'] }] })
    const narrow = rig()
    narrow.give('checked', ['read'])
    expect(await narrow.request(undefined, ['read'])).toMatchObject({ ok: true })
    const checked = rig({ plain: false })
    checked.give('checked')
    expect(await checked.request()).toMatchObject({ ok: true })
    expect(askAbout).not.toHaveBeenCalled()
  })

  it('is not asked again about what the person confirmed when the site loaded over plain HTTP', async () => {
    const w = rig()
    w.give('checked')
    w.choices.confirmGrants(APP, [KEY], 'http')
    expect(await w.request()).toMatchObject({ ok: true })
    expect(askAbout).not.toHaveBeenCalled()
  })

  it('asks once for two pages that use it at the same time, and the page that waited finds it settled', async () => {
    const w = rig()
    w.give('checked')
    let settle!: (value: UncheckedSourceAnswer) => void
    askAbout.mockImplementation(async () => await new Promise<UncheckedSourceAnswer>((resolve) => { settle = resolve }))
    const first = w.request()
    await tick()
    const second = w.request()
    await tick()
    expect(askAbout).toHaveBeenCalledTimes(1)
    settle(answer(true))

    expect(await first).toMatchObject({ ok: true })
    expect(await second).toMatchObject({ ok: true })
    expect(askAbout).toHaveBeenCalledTimes(1)
  })

  it('answers closed and takes nothing back when the page left while the question was open', async () => {
    const w = rig()
    w.give('checked')
    const event = w.page()
    const frame = event.senderFrame as { origin: string, url: string }
    askAbout.mockImplementation(async () => { frame.origin = 'https://other.example'; frame.url = 'https://other.example/'; return answer(false) })
    const response = await w.request(event)

    expect(response).toMatchObject({ ok: false, code: 'closed' })
    expect(w.row(), 'a page that left was not the one that said no').toMatchObject({ givenUnder: 'checked' })
    expect(w.real.plan(APP, [NET]).codes[0]?.declined).toBe(false)
  })

  it('does not ask at once about what the same request\'s own question allowed in a checked tab, and asks about it at a later use by a plain HTTP tab', async () => {
    const w = rig()
    askAbout.mockResolvedValue(answer(true))
    const broker = stubBroker([], { use: w.real })
    const ctx = {
      requestGrant: undefined,
      heldUse: createHeldUse({ inTab: (_origin, caller) => caller as DialogCaller, onPlainHttp: () => true, source: () => w.source }),
      askCodeGrant: async () => ({ decision: 'remembered' as const, groups: [{ code: NET, groups: ['read', 'broadcast'] }], givenUnder: 'checked' as const }),
      standards: { useRouter: providers }
    }
    const send = async (): Promise<unknown> => await handleControlRequest(broker, w.page(), envelope('use.request', { codes: [NET] }), fakeTransport(fakePortPair().pair), undefined, ctx)

    expect(await send()).toMatchObject({ ok: true })
    expect(askAbout, 'the person saw it in this tab a moment ago').not.toHaveBeenCalled()
    expect(w.row()).toMatchObject({ givenUnder: 'checked' })

    expect(await send()).toMatchObject({ ok: true })
    expect(askAbout, 'a later use by a page that came over plain HTTP is asked').toHaveBeenCalledTimes(1)
    expect(w.row()).toMatchObject({ givenUnder: 'unchecked-http' })
  })

  it('asks nothing in a browser whose hold has not started', async () => {
    const w = rig()
    w.give('checked')
    const ctx = { requestGrant: undefined, heldUse: createHeldUse({ inTab: (_origin, caller) => caller as DialogCaller, onPlainHttp: () => true, source: () => undefined }), standards: { useRouter: providers } }
    const broker = stubBroker([], { use: w.real })
    const response = await handleControlRequest(broker, w.page(), envelope('use.request', { codes: [NET] }), fakeTransport(fakePortPair().pair), undefined, ctx)
    expect(response).toMatchObject({ ok: true })
    expect(askAbout).not.toHaveBeenCalled()
  })
})
