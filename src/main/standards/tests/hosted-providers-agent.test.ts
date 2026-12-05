// The channel of an AI agent's host, the mode the person chose for it, and the document that leaves a whole group out of a code it provides.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Principal } from '../../../broker/policy/principal.js'
import { ORIGIN, installed, nodeDeclaration } from '../../integrations/tests/support.js'
import { createAgentModeStore } from '../../agent-floor/mode-store.js'
import { modeOf, seatAgentAsks, seatAgentModes } from '../../agent-floor/seat.js'
import type { AgentAsks } from '../../agent-floor/gate.js'
import { agentSwitchChanged, seatAgentSwitch } from '../../integrations/agent-switch.js'
import { withNet, READ, PRINCIPAL, document, setup } from './hosted-providers-rig.js'

describe('the channel of an AI agent\'s host', () => {
  const agent = { type: 'ai-agent', id: 'helper', name: 'Helper', entry: 'agent.html', panel: 'panel.html', uses: [{ code: 'IPFS_0_1', why: 'Keeps a note.' }] } as const
  const AGENT = integrationPrincipal(ORIGIN, 'helper') ?? ''
  const PLAN = [{ code: 'IPFS_0_1', fn: 'add', why: 'Keep the note' }]
  const answersOf = (sent: readonly unknown[]): unknown[] => sent.filter((message) => (message as { type?: unknown }).type === 'answer')

  afterEach(() => {
    seatAgentAsks(undefined)
    seatAgentSwitch({ get: () => false, set: () => {} })
    agentSwitchChanged()
  })

  function agentRig (answer: 'go' | 'not-now') {
    const cards: unknown[] = []
    const asks: AgentAsks = { planCard: async (card) => { cards.push(card); return answer }, confirm: async () => 'confirm' }
    seatAgentAsks(asks)
    seatAgentSwitch({ get: () => true, set: () => {} })
    const made = setup({ ownerOfPort: AGENT as Principal })
    expect(made.service.install(installed(agent, 'ai-agent')).ok).toBe(true)
    made.observers[0]?.(AGENT as Principal, made.doc.adapter)
    return { ...made, cards }
  }

  it('draws the plan card for a plan the agent declares, from the registry\'s record of what it is, and answers when the person goes ahead', async () => {
    const { doc, cards } = agentRig('go')
    doc.deliver({ type: 'plan', id: 1, steps: PLAN })
    await vi.waitFor(() => { expect(answersOf(doc.sent)).toHaveLength(1) })
    expect(answersOf(doc.sent)).toEqual([{ type: 'answer', id: 1, ok: true, value: undefined }])
    expect(cards).toHaveLength(1)
    expect(cards[0]).toMatchObject({ agent: 'Helper', changed: false })
  })

  it('answers denied to a plan the person does not accept', async () => {
    const { doc } = agentRig('not-now')
    doc.deliver({ type: 'plan', id: 1, steps: PLAN })
    await vi.waitFor(() => { expect(answersOf(doc.sent)).toHaveLength(1) })
    expect(answersOf(doc.sent)).toEqual([{ type: 'answer', id: 1, ok: false, code: 'denied' }])
  })

  describe('in the mode the person chose for it', () => {
    afterEach(() => { seatAgentModes(undefined) })

    const seated = (mode: 'plan' | 'auto'): void => {
      const store = createAgentModeStore({ path: join(mkdtempSync(join(tmpdir(), 'orivon-hosted-modes-')), 'agent-modes.json'), isAgent: (principal) => principal === AGENT })
      seatAgentModes(store)
      expect(store.setMode(AGENT, mode).ok).toBe(true)
    }

    it('reads the mode at the plan: in Plan the card has the three presses, and the third moves the agent to Edit automatically in the seated store', async () => {
      const cards: Array<{ mode?: string }> = []
      seatAgentAsks({ planCard: async (card) => { cards.push(card); return 'go-edits' }, confirm: async () => 'confirm' })
      seatAgentSwitch({ get: () => true, set: () => {} })
      const made = setup({ ownerOfPort: AGENT as Principal })
      expect(made.service.install(installed(agent, 'ai-agent')).ok).toBe(true)
      made.observers[0]?.(AGENT as Principal, made.doc.adapter)
      seated('plan')
      made.doc.deliver({ type: 'plan', id: 1, steps: [{ code: 'IPFS_0_1', fn: 'get', why: 'Read' }] })
      await vi.waitFor(() => { expect(answersOf(made.doc.sent)).toHaveLength(1) })
      expect(answersOf(made.doc.sent)).toEqual([{ type: 'answer', id: 1, ok: true, value: undefined }])
      expect(cards).toHaveLength(1)
      expect(cards[0]?.mode).toBe('plan')
      expect(modeOf(AGENT)).toBe('edits')
    })

    it('answers a plan in Auto with no card, and leaves the mode as it was', async () => {
      const cards: unknown[] = []
      seatAgentAsks({ planCard: async (card) => { cards.push(card); return 'go' }, confirm: async () => 'confirm' })
      seatAgentSwitch({ get: () => true, set: () => {} })
      const made = setup({ ownerOfPort: AGENT as Principal })
      expect(made.service.install(installed(agent, 'ai-agent')).ok).toBe(true)
      made.observers[0]?.(AGENT as Principal, made.doc.adapter)
      seated('auto')
      made.doc.deliver({ type: 'plan', id: 1, steps: PLAN })
      await vi.waitFor(() => { expect(answersOf(made.doc.sent)).toHaveLength(1) })
      expect(answersOf(made.doc.sent)).toEqual([{ type: 'answer', id: 1, ok: true, value: undefined }])
      expect(cards).toEqual([])
      expect(modeOf(AGENT)).toBe('auto')
    })
  })

  describe('agent.mode', () => {
    afterEach(() => { seatAgentModes(undefined) })

    function modeRig () {
      const store = createAgentModeStore({ path: join(mkdtempSync(join(tmpdir(), 'orivon-hosted-modes-')), 'agent-modes.json'), isAgent: (principal) => principal === AGENT })
      seatAgentModes(store)
      seatAgentSwitch({ get: () => true, set: () => {} })
      const made = setup({ ownerOfPort: AGENT as Principal })
      expect(made.service.install(installed(agent, 'ai-agent')).ok).toBe(true)
      made.observers[0]?.(AGENT as Principal, made.doc.adapter)
      return { ...made, store }
    }
    const valuesOf = (sent: readonly unknown[]): unknown[] => answersOf(sent).map((answer) => (answer as { value?: unknown }).value)

    it('answers the mode the seat holds for this agent, read at each request, and sets nothing', async () => {
      const { doc, store } = modeRig()
      doc.deliver({ type: 'mode', id: 1 })
      await vi.waitFor(() => { expect(answersOf(doc.sent)).toHaveLength(1) })
      expect(store.setMode(AGENT, 'plan').ok).toBe(true)
      doc.deliver({ type: 'mode', id: 2 })
      await vi.waitFor(() => { expect(answersOf(doc.sent)).toHaveLength(2) })
      expect(store.setMode(AGENT, 'edits').ok).toBe(true)
      doc.deliver({ type: 'mode', id: 3 })
      await vi.waitFor(() => { expect(answersOf(doc.sent)).toHaveLength(3) })
      expect(valuesOf(doc.sent)).toEqual(['manual', 'plan', 'edits'])
      expect(modeOf(AGENT)).toBe('edits')
    })

    it('answers Manual while the seat holds no store, as the gate treats the agent', async () => {
      const { doc } = modeRig()
      seatAgentModes(undefined)
      doc.deliver({ type: 'mode', id: 1 })
      await vi.waitFor(() => { expect(answersOf(doc.sent)).toHaveLength(1) })
      expect(valuesOf(doc.sent)).toEqual(['manual'])
    })

    it('refuses a host whose row is no agent\'s with denied and a line in the log, and answers it no mode', async () => {
      seatAgentModes(createAgentModeStore({ path: join(mkdtempSync(join(tmpdir(), 'orivon-hosted-modes-')), 'agent-modes.json'), isAgent: () => true }))
      const { doc, observers, log } = setup()
      observers[0]?.(PRINCIPAL, doc.adapter)
      doc.deliver({ type: 'mode', id: 1 })
      await vi.waitFor(() => { expect(answersOf(doc.sent)).toHaveLength(1) })
      expect(answersOf(doc.sent)).toEqual([{ type: 'answer', id: 1, ok: false, code: 'denied' }])
      expect(log.some((line) => line.includes('not an AI agent'))).toBe(true)
    })
  })

  it('refuses a plan from a host whose row is no agent\'s, whatever it says of itself, and asks the person nothing', async () => {
    const cards: unknown[] = []
    seatAgentAsks({ planCard: async (card) => { cards.push(card); return 'go' }, confirm: async () => 'confirm' })
    const { doc, observers, log } = setup()
    observers[0]?.(PRINCIPAL, doc.adapter)
    doc.deliver({ type: 'plan', id: 1, steps: [{ code: READ, fn: 'chainId', why: 'x' }] })
    await vi.waitFor(() => { expect(answersOf(doc.sent)).toHaveLength(1) })
    expect(answersOf(doc.sent)).toEqual([{ type: 'answer', id: 1, ok: false, code: 'denied' }])
    expect(cards).toEqual([])
    expect(log.some((line) => line.includes('not an AI agent'))).toBe(true)
  })
})

describe('a document that leaves a whole group out of a code it provides', () => {
  const WIDE = integrationPrincipal(ORIGIN, 'wide') ?? ''
  const ETH = 'ETH_NET_0_1'
  const never = new AbortController().signal

  /** A node declared for both groups of the code, its host ready, and its page said what it lacks. */
  function readyNode (lacking: readonly string[]) {
    const made = setup({ ownerOfPort: WIDE })
    expect(made.service.install(installed(withNet(nodeDeclaration('wide', [ETH])), ETH)).ok).toBe(true)
    const provider = made.hosted.providerFor(made.row('wide') ?? (() => { throw new Error('no row') })())
    if (provider === undefined) throw new Error('no provider')
    made.standards.providers.add(provider)
    made.observers[0]?.(WIDE, made.doc.adapter)
    if (lacking.length > 0) made.doc.deliver({ type: 'lacks', code: ETH, missing: lacking })
    made.doc.deliver({ type: 'ready', provides: [ETH] })
    return made
  }

  /** The walk over that provider and a second one that answers anything. */
  async function walkOf (lacking: readonly string[], fn: string, args: readonly unknown[]) {
    const made = readyNode(lacking)
    const next: string[] = []
    made.standards.providers.add({ id: 'next', name: 'next', where: 'here', codes: [ETH], servesTunnel: true, call: async (_code, called) => { next.push(called); return called === 'chainId' ? 1 : 'sent' } })
    const walk = made.standards.router.forBroker.call({ caller: 'https://shop.example', depth: 1, deadlineAt: Date.now() + 5_000, code: ETH, fn, args: [...args] }, never)
    const outcome = walk.then((value) => ({ value }), (error: { code?: string }) => ({ code: error.code ?? 'failed' }))
    await new Promise((resolve) => setTimeout(resolve, 20))
    const sent = made.doc.sent.filter((message): message is { type: 'call', id: number } => (message as { type?: string }).type === 'call')
    if (sent.length > 0) made.doc.deliver({ type: 'reply', id: sent[0]?.id ?? 0, ok: true, value: 7 })
    return { reached: sent.length, next, outcome: await outcome, lacks: made.lacks }
  }

  it('is asked for the groups it gave, and leaves a write of the group it left out to the next provider as a read is left', async () => {
    const read = await walkOf(['sendRawTransaction'], 'chainId', [])
    expect(read).toMatchObject({ reached: 1, next: [], outcome: { value: 7 } })
    const write = await walkOf(['sendRawTransaction'], 'sendRawTransaction', [new Uint8Array(4)])
    expect(write).toMatchObject({ reached: 0, next: ['sendRawTransaction'], outcome: { value: 'sent' } })
    expect(write.lacks).toEqual([{ principal: WIDE, code: ETH, missing: [] }])
  })

  it('provides nothing of the code when it gave part of a group, and the lifetime is told', async () => {
    const made = readyNode(['getProof'])
    expect((await made.hosted.hub.channelFor(WIDE)).provided()).toEqual([])
    expect(made.lacks).toEqual([{ principal: WIDE, code: ETH, missing: ['getProof'] }])
  })
})
