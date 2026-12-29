import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fail } from '../../../broker/errors.js'
import type { ToIntegration } from '../../../integrations/host-protocol.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import type { ChannelAgentDoor } from '../channel-agent.js'
import { REPORT_BUCKET, REQUEST_BUCKET } from '../channel.js'
import { createChannelHub } from '../channel-hub.js'
import type { ChannelHub, ChannelHubDeps } from '../channel-hub.js'
import type { HostProcessAdapter } from '../host-process.js'
import { NET, NODE, OTHER_NODE, answersOf, rig } from './channel-fakes.js'
import type { Rig } from './channel-fakes.js'

// `ChannelHub.openGui`: the calling half of a package's page, made over the same dependencies as the channel of the declaration's own host.

beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }) })
afterEach(() => { vi.useRealTimers() })

const settle = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(0) }

const view = createStandardRegistry([moduleJson() as StandardModule]).asView()

interface World {
  readonly r: Rig
  readonly hub: ChannelHub
  /** What the browser said to the page, and what the page's strike heard. */
  readonly page: { readonly sent: ToIntegration[], readonly strikes: string[] }
  /** The strikes the browser counted against a declaration. */
  readonly counted: Array<{ readonly principal: string, readonly reason: string }>
  readonly state: { on: boolean }
  /** The report facts the hub passed on. */
  readonly reports: unknown[]
  /** Opens the page's channel for `principal`. */
  readonly open: (principal?: string) => NonNullable<ReturnType<ChannelHub['openGui']>>
}

function world (extra: Partial<ChannelHubDeps> = {}): World {
  const r = rig()
  const state = { on: true }
  const counted: World['counted'] = []
  const page: World['page'] = { sent: [], strikes: [] }
  const reports: unknown[] = []
  const hub = createChannelHub({
    start: async () => ({ ok: false, reason: 'unknown' }),
    principalOfPort: () => undefined,
    routeOfPort: () => undefined,
    broker: () => r.use,
    router: () => r.router.forBroker,
    declared: () => ({ provides: [NET], uses: [NET] }),
    registry: view,
    mayRun: () => state.on,
    strike: (principal, reason) => { counted.push({ principal, reason }) },
    report: (_principal, facts) => { reports.push(facts) },
    ...extra
  })
  const open = (principal: string = NODE): NonNullable<ReturnType<ChannelHub['openGui']>> => {
    const channel = hub.openGui(principal, { send: (message) => { page.sent.push(message) }, strike: (reason) => { page.strikes.push(reason) } })
    if (channel === undefined) throw new Error('the hub opened no channel')
    return channel
  }
  return { r, hub, page, counted, state, reports, open }
}

const callCode = (message: Record<string, unknown> = {}): Record<string, unknown> => ({ type: 'call-code', id: 1, code: NET, fn: 'getBlockHeight', args: [], ...message })

type Admit = Parameters<ChannelAgentDoor['admit']>[0]

/** The floors of an AI agent as the registry gives them, which a test makes answer yes or no and which keep what they were asked and what the agent was shown. */
function floors (): { readonly door: ChannelAgentDoor, readonly admitted: Admit[], readonly asked: string[], readonly heard: string[], readonly put: { answer: 'yes' | 'no' } } {
  const admitted: Admit[] = []
  const asked: string[] = []
  const heard: string[] = []
  const put: { answer: 'yes' | 'no' } = { answer: 'yes' }
  return {
    admitted,
    asked,
    heard,
    put,
    door: {
      mode: () => 'manual',
      declare: async () => {},
      admit: async (call) => {
        admitted.push(call)
        if (put.answer === 'no') throw fail('denied', 'this call is not allowed')
      },
      asked: (call) => { asked.push(`${call.code}.${call.fn}`) },
      heard: (call, value) => { heard.push(`${call.code}.${call.fn}`); return value }
    }
  }
}

describe('the channel of a package page, opened by the hub', () => {
  it('is answered for a code the declaration uses and holds, and has no channel for a declaration that is not installed', async () => {
    const w = world({ declared: (principal) => principal === NODE ? { provides: [NET], uses: [NET] } : undefined })
    const channel = w.open()
    channel.receive(callCode())
    await settle()
    expect(answersOf(w.page.sent)).toEqual([{ type: 'answer', id: 1, ok: true, value: 7 }])
    expect(w.hub.openGui(OTHER_NODE, { send: () => {}, strike: () => {} })).toBeUndefined()
  })

  it('provides nothing: a ready for a code the declaration provides is a strike, and no call is ever routed to it', async () => {
    const w = world()
    const channel = w.open()
    channel.receive({ type: 'ready', provides: [NET] })
    expect(w.page.strikes).toEqual(['it provides a code its declaration does not name'])
    expect(channel.provided()).toEqual([])
  })

  it('counts a strike against the declaration as well as ending the page, so the declaration\'s strikes are one count', async () => {
    const w = world()
    const channel = w.open()
    channel.receive({ type: 'ready', provides: [NET] })
    expect(w.counted).toEqual([{ principal: NODE, reason: 'it provides a code its declaration does not name' }])
    expect(w.page.strikes).toHaveLength(1)
  })

  it('answers denied, and reaches no provider, while the row of the declaration is off, and answers again when it is on', async () => {
    const w = world()
    const channel = w.open()
    w.state.on = false
    channel.receive({ type: 'use', id: 1, codes: [NET] })
    channel.receive(callCode({ id: 2 }))
    await settle()
    expect(answersOf(w.page.sent).map((answer) => [answer.id, answer.ok, answer.ok ? undefined : answer.code])).toEqual([[1, false, 'denied'], [2, false, 'denied']])
    expect(w.r.seen).toEqual([])
    w.state.on = true
    channel.receive(callCode({ id: 3 }))
    await settle()
    expect(answersOf(w.page.sent).find((answer) => answer.id === 3)).toMatchObject({ ok: true, value: 7 })
  })

  it('binds the doors to the declaration it was opened for: a declaration the person granted nothing is refused, whatever it declares', async () => {
    const w = world()
    const granted = w.open(NODE)
    const ungranted = w.open(OTHER_NODE)
    granted.receive(callCode({ id: 1 }))
    ungranted.receive(callCode({ id: 2 }))
    await settle()
    const answers = answersOf(w.page.sent)
    expect(answers.find((answer) => answer.id === 1)).toMatchObject({ ok: true })
    expect(answers.find((answer) => answer.id === 2)).toMatchObject({ ok: false, code: 'denied' })
    expect(w.r.seen).toHaveLength(1)
  })

  it('refuses a code whose grant the person withdrew after the page opened, and the call never reaches a provider', async () => {
    const w = world()
    const channel = w.open()
    channel.receive(callCode({ id: 1 }))
    await settle()
    expect(w.r.seen).toHaveLength(1)
    w.r.ledger.revoke(NODE, NET, 'read')
    channel.receive(callCode({ id: 2 }))
    await settle()
    expect(answersOf(w.page.sent).find((answer) => answer.id === 2)).toMatchObject({ ok: false, code: 'denied' })
    expect(w.r.seen).toHaveLength(1)
  })

  it('puts the route of the nodes setting on a call the page makes, as it is put on the host\'s own', async () => {
    let setting: 'nym' | undefined = 'nym'
    const w = world({ nodeRoute: () => setting })
    const channel = w.open()
    channel.receive(callCode({ id: 1 }))
    await settle()
    setting = undefined
    channel.receive(callCode({ id: 2 }))
    await settle()
    expect(w.r.seen.map((seen) => seen.parties)).toEqual([{ caller: NODE, tunnel: 'nym' }, { caller: NODE }])
  })
})

describe('a package page drawn by the declaration of an AI agent', () => {
  it('meets the floors of the agent: the door is asked before the call goes on, and a refusal reaches no provider', async () => {
    const f = floors()
    const w = world({ agent: (principal) => principal === NODE ? f.door : undefined })
    const channel = w.open()
    channel.receive(callCode({ id: 1 }))
    await settle()
    expect(f.admitted.map(({ code, fn }) => `${code}.${fn}`)).toEqual([`${NET}.getBlockHeight`])
    expect(f.asked).toEqual([`${NET}.getBlockHeight`])
    expect(f.heard).toEqual([`${NET}.getBlockHeight`])
    expect(answersOf(w.page.sent).find((answer) => answer.id === 1)).toMatchObject({ ok: true, value: 7 })

    f.put.answer = 'no'
    channel.receive(callCode({ id: 2 }))
    await settle()
    expect(f.admitted).toHaveLength(2)
    expect(answersOf(w.page.sent).find((answer) => answer.id === 2)).toMatchObject({ ok: false, code: 'denied' })
    expect(w.r.seen).toHaveLength(1)
  })

  it('is refused while the agent is switched off, as the agent\'s own page is', async () => {
    const f = floors()
    const w = world({ agent: () => f.door })
    const channel = w.open()
    w.state.on = false
    channel.receive(callCode({ id: 1 }))
    await settle()
    expect(answersOf(w.page.sent)[0]).toMatchObject({ ok: false, code: 'denied' })
    expect(f.admitted).toEqual([])
    expect(w.r.seen).toEqual([])
  })

  it('leaves the calls of a declaration that is no agent unasked', async () => {
    const f = floors()
    const w = world({ agent: (principal) => principal === OTHER_NODE ? f.door : undefined })
    w.open(NODE).receive(callCode({ id: 1 }))
    await settle()
    expect(f.admitted).toEqual([])
    expect(answersOf(w.page.sent)[0]).toMatchObject({ ok: true })
  })
})

describe('the requests a declaration may make, as one rate for the host and the package page', () => {
  /** The adapter of a host document that listens and posts to nothing. */
  function documentOf (): { readonly adapter: HostProcessAdapter, readonly sent: ToIntegration[], readonly arrive: (message: unknown) => void } {
    const sent: ToIntegration[] = []
    let listener: ((data: unknown) => void) | undefined
    const adapter = {
      postMessage: (message: ToIntegration) => { sent.push(message) },
      on: (event: string, listen: (data: unknown) => void) => { if (event === 'message') listener = listen; return adapter },
      opened: Promise.resolve({ ok: true }),
      port: undefined,
      exited: false
    }
    return { adapter: adapter as unknown as HostProcessAdapter, sent, arrive: (message) => { listener?.(message) } }
  }

  it('refuses the host a request once the page used the bucket, and the page once the host did', async () => {
    const w = world()
    const host = documentOf()
    w.hub.attach(NODE, host.adapter, undefined, 'installed')
    const channel = w.open()
    for (let id = 1; id <= REQUEST_BUCKET.capacity; id += 1) channel.receive({ type: 'use', id, codes: [NET] })
    await settle()
    channel.receive({ type: 'use', id: 9_000, codes: [NET] })
    host.arrive({ type: 'use', id: 1, codes: [NET] })
    await settle()
    expect(answersOf(w.page.sent).find((answer) => answer.id === 9_000)).toMatchObject({ ok: false, code: 'limit' })
    expect(answersOf(host.sent).find((answer) => answer.id === 1)).toMatchObject({ ok: false, code: 'limit' })
  })

  it('gives the report facts of a page and of its host one bucket between them, apart from their requests', async () => {
    const w = world()
    const host = documentOf()
    w.hub.attach(NODE, host.adapter, undefined, 'installed')
    const channel = w.open()
    for (let id = 1; id <= REQUEST_BUCKET.capacity; id += 1) channel.receive({ type: 'use', id, codes: [NET] })
    for (let message = 0; message < REPORT_BUCKET.capacity; message += 1) host.arrive({ type: 'report', facts: { 'calls.ok': 1 } })
    channel.receive({ type: 'report', facts: { 'calls.ok': 2 } })
    await settle()
    expect(w.reports).toHaveLength(REPORT_BUCKET.capacity)
  })

  it('gives another declaration its own bucket', async () => {
    const w = world()
    const channel = w.open(NODE)
    for (let id = 1; id <= REQUEST_BUCKET.capacity; id += 1) channel.receive({ type: 'use', id, codes: [NET] })
    const other = w.open(OTHER_NODE)
    other.receive({ type: 'use', id: 1, codes: [NET] })
    await settle()
    expect(answersOf(w.page.sent).filter((answer) => !answer.ok && answer.code === 'limit')).toEqual([])
  })
})
