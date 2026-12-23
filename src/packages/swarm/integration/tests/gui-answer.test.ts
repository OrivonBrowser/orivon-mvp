import { describe, expect, it, vi } from 'vitest'
import type { Mock } from 'vitest'
import { GUI_CHANGED } from '../../gui-channel.js'
import type { GuiAnswer } from '../../gui-channel.js'
import type { OwnNodeReply, OwnNodeView } from '../../publisher/own-node/view.js'
import type { JobView } from '../../publisher/uploads.js'
import type { Stamp } from '../../node-protocol/storage-plan.js'
import type { NodeApi } from '../../publisher/node-api.js'
import type { OwnNodeHandle } from '../../publisher/ports.js'
import { LEAD_KEY, NODE_ASLEEP_WORDS, answerGui, batchOf, createNodeFacts, leadOfReport, leadState, sendLeadReport, stampsOf, tracked, whyOf } from '../gui-answer.js'

const EMPTY: OwnNodeView = { chosen: 'builtin', named: false, url: undefined, shown: undefined, road: undefined, tokenKept: false, tokenLasts: false, checking: false, words: 'No node of yours is named.' }
const KEPT: OwnNodeView = { ...EMPTY, named: true, url: 'http://192.168.1.20:1633', shown: 'http://192.168.1.20:1633', road: 'local', tokenKept: true, tokenLasts: true, words: 'Your node answered as a Swarm node.' }
const TOKEN = 'tok-9f2c7a1e5b3d'

const stamp = (over: Partial<Stamp> = {}): Stamp => ({ batchId: 'b'.repeat(64), usable: true, propagating: true, exists: true, depth: 20, bucketDepth: 16, utilization: 0, ttlSeconds: 86_400 * 30, ...over })

const flush = async (): Promise<void> => { await new Promise((resolve) => { setTimeout(resolve, 0) }) }

function rig (over: { listed?: () => Promise<readonly Stamp[] | undefined>, uploads?: readonly JobView[] } = {}): {
  ask: (message: unknown) => Promise<void>
  posted: GuiAnswer[]
  keeper: { view: ReturnType<typeof vi.fn>, check: ReturnType<typeof vi.fn>, choose: ReturnType<typeof vi.fn>, forget: ReturnType<typeof vi.fn> }
  told: ReturnType<typeof vi.fn>
  lead: ReturnType<typeof vi.fn>
  list: ReturnType<typeof vi.fn>
  node: { state: 'off' | 'ready' }
  held: { view: OwnNodeView }
  gui: ReturnType<typeof answerGui>
} {
  const posted: GuiAnswer[] = []
  let listener: ((event: { data: unknown }) => void) | undefined
  const reply = (view: OwnNodeView, ok = true): OwnNodeReply => ({ ok, words: view.words, view })
  const held = { view: EMPTY }
  const keeper = {
    view: vi.fn(async () => held.view),
    check: vi.fn(async () => reply(KEPT)),
    choose: vi.fn(async () => reply({ ...KEPT, chosen: 'own' })),
    forget: vi.fn(async () => reply(EMPTY))
  }
  const told = vi.fn(async () => {})
  const lead = vi.fn()
  const list = vi.fn(over.listed ?? (async () => [stamp()]))
  const node: { state: 'off' | 'ready' } = { state: 'ready' }
  const gui = answerGui({
    channel: { postMessage: (message) => { posted.push(message) }, addEventListener: (_type, run) => { listener = run } },
    keeper, node: () => ({ state: node.state }), uploads: () => over.uploads ?? [], list, told, lead, readMs: 30
  })
  return { ask: async (message) => { listener?.({ data: message }); await flush(); await flush() }, posted, keeper, told, lead, list, node, held, gui }
}

describe('the node\'s page answering the package page', () => {
  it('answers a look from what it holds, and starts nothing', async () => {
    const { ask, posted, list } = rig({ uploads: [{ phase: 'sending', words: 'Uploading.', site: 'https://site.example', bytes: 10, files: 1 }] })
    await ask({ id: 'a', type: 'view' })
    expect(list).not.toHaveBeenCalled()
    expect(posted[0]).toEqual({ id: 'a', ok: true, view: { node: { state: 'ready' }, batches: [], uploads: [{ phase: 'sending', words: 'Uploading.', bytes: 10, files: 1 }], own: EMPTY } })
    expect(JSON.stringify(posted)).not.toContain('site.example')
  })

  it('reads the batches the node lists when asked, words them as the page shows them and tells the lead batch\'s state', async () => {
    const { ask, posted, lead, list } = rig({ listed: async () => [stamp({ utilization: 0 }), stamp({ ttlSeconds: 0, utilization: 0 })] })
    await ask({ id: 'a', type: 'read' })
    expect(list).toHaveBeenCalledTimes(1)
    const answer = posted[0] as Extract<GuiAnswer, { ok: true }>
    expect(answer.view.batches).toHaveLength(2)
    expect(answer.view.batches[0]).toEqual(batchOf(stamp()))
    expect(lead).toHaveBeenCalledWith('usable')
    // A look after it holds the list.
    await ask({ id: 'b', type: 'view' })
    expect((posted[1] as Extract<GuiAnswer, { ok: true }>).view.batches).toHaveLength(2)
  })

  it('keeps the list it held when the node cannot be asked or does not answer in time, and the node\'s state says why', async () => {
    let first = true
    const { ask, posted, lead, node } = rig({ listed: async () => { if (first) { first = false; return [stamp()] } return await new Promise<undefined>(() => {}) } })
    await ask({ id: 'a', type: 'read' })
    node.state = 'off'
    const before = lead.mock.calls.length
    await ask({ id: 'b', type: 'read' })
    await new Promise((resolve) => { setTimeout(resolve, 60) })
    await flush()
    const answered = posted.filter((answer) => answer.id === 'b')[0] as Extract<GuiAnswer, { ok: true }>
    expect(answered.view.batches).toHaveLength(1)
    expect(answered.view.node.state).toBe('off')
    expect(lead.mock.calls.length).toBe(before)
  })

  it('asks for the batches of the node the person chose, and answers with the list only while that node is the one chosen', async () => {
    const { ask, posted, list, held } = rig()
    await ask({ id: 'a', type: 'read' })
    expect(list).toHaveBeenLastCalledWith(expect.any(AbortSignal), 'builtin')
    expect((posted[0] as Extract<GuiAnswer, { ok: true }>).view.batches).toHaveLength(1)
    // The person chooses their own node: the browser's own node's list is not theirs.
    held.view = { ...KEPT, chosen: 'own' }
    await ask({ id: 'b', type: 'view' })
    expect((posted[1] as Extract<GuiAnswer, { ok: true }>).view.batches).toEqual([])
    await ask({ id: 'c', type: 'read' })
    expect(list).toHaveBeenLastCalledWith(expect.any(AbortSignal), 'own')
    expect((posted[2] as Extract<GuiAnswer, { ok: true }>).view.batches).toHaveLength(1)
    // Another address is another node.
    held.view = { ...KEPT, chosen: 'own', url: 'http://192.168.1.21:1633', shown: 'http://192.168.1.21:1633' }
    await ask({ id: 'd', type: 'view' })
    expect((posted[3] as Extract<GuiAnswer, { ok: true }>).view.batches).toEqual([])
  })

  it('drops a list that was asked of a node when the person has chosen another since', async () => {
    let answer: (stamps: readonly Stamp[]) => void = () => {}
    const { ask, posted, held, lead } = rig({ listed: async () => await new Promise<readonly Stamp[]>((resolve) => { answer = resolve }) })
    const reading = ask({ id: 'a', type: 'read' })
    await flush()
    held.view = { ...KEPT, chosen: 'own' }
    answer([stamp()])
    await reading
    await flush()
    expect((posted.find((each) => each.id === 'a') as Extract<GuiAnswer, { ok: true }> | undefined)?.view.batches).toEqual([])
    expect(lead).not.toHaveBeenCalled()
  })

  it('keeps the list it held when reading it throws', async () => {
    const { ask, posted } = rig({ listed: async () => { throw new Error('closed') } })
    await ask({ id: 'a', type: 'read' })
    expect((posted[0] as Extract<GuiAnswer, { ok: true }>).view.batches).toEqual([])
  })

  it('hands a check to the keeper with the address and token typed, tells the browser before it answers, and says what the keeper said', async () => {
    const { ask, posted, keeper, told } = rig()
    await ask({ id: 'a', type: 'check', url: 'http://192.168.1.20:1633', token: TOKEN })
    expect(keeper.check).toHaveBeenCalledWith({ url: 'http://192.168.1.20:1633', token: TOKEN })
    expect(told).toHaveBeenCalledTimes(1)
    expect(posted[0]).toMatchObject({ id: 'a', ok: true, said: { ok: true, words: KEPT.words } })
    expect((posted[0] as Extract<GuiAnswer, { ok: true }>).view.own).toEqual(KEPT)
  })

  it('never sends the token back: not in the answer, not in the view every page is told after it', async () => {
    const { ask, posted } = rig()
    await ask({ id: 'a', type: 'check', url: 'http://192.168.1.20:1633', token: TOKEN })
    expect(posted.length).toBeGreaterThanOrEqual(2)
    expect(JSON.stringify(posted)).not.toContain(TOKEN)
  })

  it('chooses and forgets through the keeper, and tells every page the view that follows', async () => {
    const { ask, posted, keeper, told } = rig()
    await ask({ id: 'a', type: 'choose', node: 'own' })
    await ask({ id: 'b', type: 'forget' })
    expect(keeper.choose).toHaveBeenCalledWith('own')
    expect(keeper.forget).toHaveBeenCalledTimes(1)
    expect(told).toHaveBeenCalledTimes(2)
    expect(posted.filter((answer) => answer.id === GUI_CHANGED)).toHaveLength(2)
    expect(posted.filter((answer) => answer.id === 'a' || answer.id === 'b')).toHaveLength(2)
  })

  it('answers a failure of the keeper with a refusal, and keeps answering', async () => {
    const { ask, posted, keeper } = rig()
    keeper.check.mockRejectedValueOnce(new Error('boom'))
    await ask({ id: 'a', type: 'check', url: 'http://192.168.1.20:1633', token: TOKEN })
    expect(posted[0]).toEqual({ id: 'a', ok: false, reason: expect.stringContaining('could not answer') as string })
    expect(JSON.stringify(posted)).not.toContain(TOKEN)
    await ask({ id: 'b', type: 'view' })
    expect(posted.some((answer) => answer.id === 'b' && answer.ok)).toBe(true)
  })

  it('ignores a message that is no ask', async () => {
    const { ask, posted, keeper } = rig()
    for (const bad of [null, 'view', { id: 'a', type: 'sign' }, { type: 'view' }, { id: 'a', type: 'check', url: 5, token: '' }]) await ask(bad)
    expect(posted).toEqual([])
    expect(keeper.view).not.toHaveBeenCalled()
  })

  it('tells every page the view when something it shows changed', async () => {
    const { gui, posted } = rig()
    gui.changed()
    await flush()
    expect(posted).toEqual([{ id: GUI_CHANGED, ok: true, view: expect.objectContaining({ node: { state: 'ready' } }) as unknown }])
  })
})

describe('the batches the page lists, from the node the person chose', () => {
  const nodeOf = (stamps: readonly Stamp[] | 'refused' = [stamp()]): NodeApi & { stamps: ReturnType<typeof vi.fn> } => ({ stamps: vi.fn(async () => stamps === 'refused' ? { ok: false } : { ok: true, stamps }) }) as unknown as NodeApi & { stamps: ReturnType<typeof vi.fn> }
  const lifecycleOf = (running: boolean): { running: () => boolean, touch: Mock<() => void> } => ({ running: () => running, touch: vi.fn<() => void>() })
  const keeperOf = (own?: NodeApi): { handle: () => OwnNodeHandle | undefined } => ({ handle: () => own === undefined ? undefined : { node: own, ready: async () => undefined, shown: 'http://192.168.1.20:1633' } })
  const signal = new AbortController().signal

  it('asks the browser\'s own node only while it runs, and keeps it awake while it does', async () => {
    const builtin = nodeOf()
    const running = lifecycleOf(true)
    expect(await stampsOf({ keeper: keeperOf(), node: builtin, lifecycle: running })(signal, 'builtin')).toEqual([stamp()])
    expect(running.touch).toHaveBeenCalledTimes(1)
  })

  it('asks nothing of a browser\'s own node that is not running, so a page that only reads starts nothing', async () => {
    const builtin = nodeOf()
    const asleep = lifecycleOf(false)
    expect(await stampsOf({ keeper: keeperOf(), node: builtin, lifecycle: asleep })(signal, 'builtin')).toBeUndefined()
    expect(builtin.stamps).not.toHaveBeenCalled()
    expect(asleep.touch).not.toHaveBeenCalled()
  })

  it('lists the node of the person\'s own while they chose it, and never asks the browser\'s own node, running or not', async () => {
    const builtin = nodeOf([stamp({ depth: 18 })])
    const own = nodeOf([stamp({ depth: 22 })])
    const running = lifecycleOf(true)
    expect(await stampsOf({ keeper: keeperOf(own), node: builtin, lifecycle: running })(signal, 'own')).toEqual([stamp({ depth: 22 })])
    expect(builtin.stamps).not.toHaveBeenCalled()
    expect(running.touch).not.toHaveBeenCalled()
  })

  it('lists nothing while the person chose their own node and named none, and never asks the browser\'s own node instead', async () => {
    const builtin = nodeOf()
    expect(await stampsOf({ keeper: keeperOf(), node: builtin, lifecycle: lifecycleOf(true) })(signal, 'own')).toBeUndefined()
    expect(builtin.stamps).not.toHaveBeenCalled()
  })

  it('lists nothing from a node that refuses to list', async () => {
    expect(await stampsOf({ keeper: keeperOf(nodeOf('refused')), node: nodeOf(), lifecycle: lifecycleOf(true) })(signal, 'own')).toBeUndefined()
    expect(await stampsOf({ keeper: keeperOf(), node: nodeOf('refused'), lifecycle: lifecycleOf(true) })(signal, 'builtin')).toBeUndefined()
  })

  it('answers a read of a sleeping node with no list and starts nothing, as the page does on opening', async () => {
    const builtin = nodeOf()
    const posted: GuiAnswer[] = []
    let listener: ((event: { data: unknown }) => void) | undefined
    answerGui({
      channel: { postMessage: (message) => { posted.push(message) }, addEventListener: (_type, run) => { listener = run } },
      keeper: { view: async () => EMPTY, check: vi.fn(), choose: vi.fn(), forget: vi.fn() },
      node: () => ({ state: 'off', why: NODE_ASLEEP_WORDS }), uploads: () => [], told: async () => {},
      list: stampsOf({ keeper: keeperOf(), node: builtin, lifecycle: lifecycleOf(false) })
    })
    listener?.({ data: { id: 'a', type: 'read' } })
    await flush()
    await flush()
    expect(builtin.stamps).not.toHaveBeenCalled()
    expect(posted[0]).toMatchObject({ id: 'a', ok: true, view: { batches: [], node: { state: 'off', why: NODE_ASLEEP_WORDS } } })
  })
})

describe('how the node stands, as the page itself saw it', () => {
  it('starts asleep with the words that say it starts when something needs it', () => {
    expect(createNodeFacts().now()).toEqual({ state: 'off', why: NODE_ASLEEP_WORDS })
    expect(NODE_ASLEEP_WORDS).toBe('It starts when a Swarm address or a publish needs it.')
  })

  it('goes from starting to running, to failed with why, and back to asleep when it stops, telling each change once', () => {
    const changed = vi.fn()
    const facts = createNodeFacts(changed)
    facts.starting()
    expect(facts.now()).toEqual({ state: 'starting' })
    facts.starting()
    facts.running()
    expect(facts.now()).toEqual({ state: 'ready' })
    facts.failed('the node stopped with exit code 1')
    expect(facts.now()).toEqual({ state: 'failed', why: 'the node stopped with exit code 1' })
    facts.stopped()
    expect(facts.now()).toEqual({ state: 'off', why: NODE_ASLEEP_WORDS })
    expect(changed).toHaveBeenCalledTimes(4)
  })

  it('says what keeps a running node from serving, until it no longer does', () => {
    const changed = vi.fn()
    const facts = createNodeFacts(changed)
    facts.starting()
    facts.running()
    facts.running('None of its peers answered.')
    expect(facts.now()).toEqual({ state: 'ready', why: 'None of its peers answered.' })
    facts.running()
    expect(facts.now()).toEqual({ state: 'ready' })
    expect(changed).toHaveBeenCalledTimes(4)
  })

  it('records a start as starting while it runs and running once it has, and hands on what it made', async () => {
    const facts = createNodeFacts()
    let release: () => void = () => {}
    const started = tracked(facts, async () => { await new Promise<void>((resolve) => { release = resolve }); return 'the node' })()
    expect(facts.now()).toEqual({ state: 'starting' })
    release()
    expect(await started).toBe('the node')
    expect(facts.now()).toEqual({ state: 'ready' })
  })

  it('records a start that threw as failed with the words of what it threw, and keeps the words the node told of its own failure', async () => {
    const facts = createNodeFacts()
    await expect(tracked(facts, async () => { throw new Error('the key could not be opened') })()).rejects.toThrow('the key could not be opened')
    expect(facts.now()).toEqual({ state: 'failed', why: 'the key could not be opened' })
    const told = createNodeFacts()
    await expect(tracked(told, async () => { told.failed('the node could not be set up: no wallet'); throw new Error('no wallet') })()).rejects.toThrow('no wallet')
    expect(told.now()).toEqual({ state: 'failed', why: 'the node could not be set up: no wallet' })
  })

  it('words why a start failed from what it threw, and cuts a long reason', () => {
    expect(whyOf(new Error('the key could not be opened'))).toBe('the key could not be opened')
    expect(whyOf({ message: 'the chain is not available' })).toBe('the chain is not available')
    expect(whyOf(undefined)).toBe('The node could not start.')
    const facts = createNodeFacts()
    facts.failed('x'.repeat(500))
    expect(facts.now().why?.length).toBe(200)
  })
})

describe('the batches as the page shows them', () => {
  it('words a batch by its state, what it holds, how full its fullest part is and how long it lasts', () => {
    expect(batchOf(stamp())).toMatchObject({ state: 'usable', fill: 0, secondsLeft: 86_400 * 30 })
    expect(batchOf(stamp()).holds).toBeGreaterThan(0)
    expect(batchOf(stamp({ ttlSeconds: -1 })).secondsLeft).toBe(-1)
  })

  it('names the best batch as the lead one: a usable batch before a full one, none for none', () => {
    expect(leadState([])).toBe('none')
    expect(leadState([stamp({ ttlSeconds: 0 }), stamp()])).toBe('usable')
  })

  it('tells the browser the lead state by the report door, and reads it back only when it is one of the states', async () => {
    const post = vi.fn(async () => new Response(null, { status: 204 }))
    await sendLeadReport('usable', post as unknown as typeof fetch)
    const [url, init] = post.mock.calls[0] as unknown as [string, { body: string }]
    expect(url).toBe('/.orivon-offer/report')
    expect(JSON.parse(init.body)).toEqual({ report: { [LEAD_KEY]: 'usable' } })
    expect(leadOfReport({ [LEAD_KEY]: 'full' })).toBe('full')
    expect(leadOfReport({ [LEAD_KEY]: 'rich' })).toBeUndefined()
    expect(leadOfReport({ uploads: 1 })).toBeUndefined()
  })
})
