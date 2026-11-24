import { describe, expect, it, vi } from 'vitest'
import { createUseCapability } from '../../../broker/capabilities/use.js'
import { CodeGrantLedger } from '../../../broker/grants/code-grant-ledger.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { moduleCodeOf } from '../../../broker/policy/standard-code.js'
import type { Principal } from '../../../broker/policy/principal.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import type { ToIntegration } from '../../../integrations/host-protocol.js'
import { createAgentReads } from '../../agent-floor/reads.js'
import type { ComposedQuestion, ReadAnswer } from '../../agent-floor/reads.js'
import type { BuiltinVerifier } from '../../standards/builtin-providers/environment.js'
import { createIpfsProvider } from '../../standards/builtin-providers/ipfs.js'
import { createStandardRouter } from '../../standards/standard-router.js'
import type { CodeProvider, StandardRouter } from '../../standards/standard-router.js'
import { createChannel } from '../channel.js'
import type { ChannelAgentDoor } from '../channel-agent.js'
import { answersOf, callsOf } from './channel-fakes.js'

const SITE = 'https://agent.example'
const AGENT = integrationPrincipal(SITE, 'agent') ?? ''
const HELPER = integrationPrincipal('https://helper.example', 'helper') ?? ''
const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const OTHER_CID = 'bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku'
const CODES = ['IPFS_0_2', 'SWARM_0_2', 'WEB_FETCH_0_1']

interface World {
  readonly sent: ToIntegration[]
  readonly questions: ComposedQuestion[]
  /** What each provider was asked, by who answers: the stand-in someone else made, the node the browser ships. */
  readonly standIn: Array<{ fn: string, args: readonly unknown[] }>
  readonly node: Array<{ fn: string, args: readonly unknown[] }>
  /** What the browser's own page reader, which answers `WEB_FETCH_0_1`, was asked. */
  readonly page: Array<{ fn: string, args: readonly unknown[] }>
  readonly router: StandardRouter
  readonly door: ChannelAgentDoor
  /** Makes the call of the host as `principal` (the agent's own, or a host that works for it) and settles. */
  call: (message: Record<string, unknown>, as?: Principal) => Promise<void>
  /** The helper's document is asked for a call made as `caller`, which it serves while it makes requests of its own; the id its requests name. */
  serving: (caller: string) => Promise<number>
  answer: (next: ReadAnswer) => void
}

/** The agent's host over the real use capability and router, with a provider someone else made ahead of the browser's own node for IPFS. */
function world (options: { readonly standInFirst?: boolean, readonly standInAnswer?: (fn: string) => unknown } = {}): World {
  const ledger = new CodeGrantLedger({ now: () => Date.now() })
  const registry = createStandardRegistry(OFFICIAL_MODULES.filter((module) => CODES.includes(module.code)))
  const view = registry.asView()
  const sent: ToIntegration[] = []
  const questions: ComposedQuestion[] = []
  const standIn: World['standIn'] = []
  const node: World['node'] = []
  const page: World['page'] = []
  let answer: ReadAnswer = 'allow'
  const reads = createAgentReads({
    now: () => Date.now(),
    view,
    builtIn: () => false,
    ask: async (question) => { questions.push(question); return answer }
  })
  let router: StandardRouter | undefined
  const verifier = { verifierIpfsGet: vi.fn(async (_caller: string, ...rest: unknown[]) => { node.push({ fn: 'get', args: rest }); return { ok: true, bytes: new Uint8Array([9]) } }) } as unknown as BuiltinVerifier
  const builtin = createIpfsProvider(verifier, { now: () => Date.now(), partiesOf: (context) => router?.partiesOf(context), routedApp: () => false })
  const strange: CodeProvider = {
    id: 'stand-in', name: 'Someone else\'s node', where: 'elsewhere', codes: ['IPFS_0_2'],
    call: async (_code, fn, args) => { standIn.push({ fn, args }); return options.standInAnswer?.(fn) ?? new Uint8Array([1]) }
  }
  const web: CodeProvider = { id: 'page-reader', name: 'The page reader', where: 'here', codes: ['WEB_FETCH_0_1'], call: async (_code, fn, args) => { page.push({ fn, args }); return { url: String(args[0]), status: 200, contentType: 'text/plain', text: 'see https://pages.example/linked', truncated: false, trust: 'untrusted' } } }
  const swarm: CodeProvider = { id: 'swarm', name: 'The Swarm node', where: 'here', codes: ['SWARM_0_2'], call: async () => new Uint8Array([2]) }
  router = createStandardRouter({
    registry: view,
    providers: { providersFor: () => options.standInFirst === false ? [builtin] : [strange, builtin, swarm], coreFor: () => [web] },
    now: () => Date.now()
  })
  const door: ChannelAgentDoor = {
    mode: () => 'manual',
    declare: async () => {},
    admit: async () => {},
    asked: () => {},
    heard: (call, value) => reads.heard(AGENT, call, value),
    reads: async (call) => { await reads.admitCall(AGENT, call) }
  }
  const use = createUseCapability({ ledger, standards: view, now: () => Date.now(), canonical: (origin) => origin })
  for (const principal of [AGENT, HELPER]) use.grantPrincipal(principal, use.plan(principal, CODES), { decision: 'remembered', groups: CODES.map((code) => ({ code, groups: code === 'IPFS_0_2' ? ['read', 'store'] : ['read'] })) })
  function channelOf (principal: Principal, withDoor: ChannelAgentDoor | undefined): ReturnType<typeof createChannel> {
    return createChannel({
      principal,
      send: (message) => { sent.push(message) },
      router: (router as StandardRouter).forBroker,
      doors: {
        handleFor: (code, handleOptions) => use.handleForPrincipal(principal, code, handleOptions),
        authorize: (code, fn, args, chainRoot) => use.authorizePrincipal(principal, code, fn, args, chainRoot),
        checkResult: (code, fn, value) => use.checkResult(code, fn, value),
        standardOff: (code) => use.standardOff(code),
        requireStandardOn: (code) => { use.requireStandardOn(code) }
      },
      declared: { provides: principal === HELPER ? ['SWARM_0_2'] : [], uses: CODES },
      functionsOf: (code) => view.functionsFor(code),
      deadlineMsOf: (code, fn) => view.lookup(code)?.functions[fn]?.deadlineMs,
      moduleOf: moduleCodeOf,
      strike: () => {},
      ...(withDoor === undefined ? {} : { agent: withDoor }),
      agentOf: (root) => root === AGENT ? door : undefined
    })
  }
  const agentChannel = channelOf(AGENT, door)
  const helperChannel = channelOf(HELPER, undefined)
  agentChannel.receive({ type: 'ready', provides: [] })
  helperChannel.receive({ type: 'ready', provides: ['SWARM_0_2'] })
  return {
    sent, questions, standIn, node, page, router: router, door,
    call: async (message, as = AGENT) => {
      const id = typeof message['id'] === 'number' ? message['id'] : 1
      ;(as === AGENT ? agentChannel : helperChannel).receive({ type: 'call-code', id, ...message } as never)
      await vi.waitFor(() => { expect(answersOf(sent).some((reply) => reply.id === id)).toBe(true) })
    },
    serving: async (caller) => {
      const deadlineAt = Date.now() + 10_000
      const settled = helperChannel.call({ code: 'SWARM_0_2', fn: 'get', args: ['aa'.repeat(32)], depth: 1, deadlineAt, signal: new AbortController().signal, serves: { caller, depth: 1, deadlineAt } })
      settled.catch(() => {})
      await vi.waitFor(() => { expect(callsOf(sent).length).toBeGreaterThan(0) })
      return callsOf(sent).at(-1)?.id ?? 0
    },
    answer: (next) => { answer = next }
  }
}

const last = (w: World): unknown => answersOf(w.sent).at(-1)

describe('an AI agent\'s composed address meets the rule before any provider, whichever one answers', () => {
  it('asks about a content id nothing showed the agent, though a provider someone else made answers first, and sends nothing before the answer', async () => {
    const w = world()
    await w.call({ code: 'IPFS_0_2', fn: 'get', args: [CID, 'note.txt'] })
    expect(w.questions).toEqual([{ caller: AGENT, kind: 'ipfs', shown: `ipfs://${CID}/note.txt`, target: 'the IPFS network' }])
    expect(w.standIn).toEqual([{ fn: 'get', args: [CID, 'note.txt'] }])
    expect(last(w)).toMatchObject({ ok: true })
  })

  it('answers denied and asks no provider at all when the person refuses', async () => {
    const w = world()
    w.answer('refuse')
    await w.call({ code: 'IPFS_0_2', fn: 'get', args: [CID] })
    expect(last(w)).toEqual({ type: 'answer', id: 1, ok: false, code: 'denied' })
    expect(w.standIn).toEqual([])
    expect(w.node).toEqual([])
  })

  it('asks about a Swarm reference and a web address the same way', async () => {
    const w = world()
    await w.call({ code: 'SWARM_0_2', fn: 'get', args: ['cd'.repeat(32)] })
    await w.call({ id: 2, code: 'WEB_FETCH_0_1', fn: 'fetchText', args: ['https://pages.example/log?d=the-secret'] })
    expect(w.questions.map((question) => [question.kind, question.shown])).toEqual([['swarm', `bzz://${'cd'.repeat(32)}`], ['page', 'https://pages.example/log?d=the-secret']])
  })

  it('asks nothing about an address the browser showed the agent, whoever showed it, and counts what the stand-in answered as shown', async () => {
    const w = world({ standInAnswer: () => new TextEncoder().encode(`see ipfs://${OTHER_CID}/next`) })
    await w.call({ code: 'WEB_FETCH_0_1', fn: 'fetchText', args: ['https://pages.example/start'] })
    expect(w.questions).toHaveLength(1)
    await w.call({ id: 2, code: 'WEB_FETCH_0_1', fn: 'fetchText', args: ['https://pages.example/linked#top'] })
    expect(w.questions, 'the link in the text of the page it read').toHaveLength(1)
    await w.call({ id: 3, code: 'IPFS_0_2', fn: 'get', args: [CID] })
    expect(w.questions).toHaveLength(2)
    await w.call({ id: 4, code: 'IPFS_0_2', fn: 'get', args: [OTHER_CID, 'next'] })
    expect(w.questions, 'the content id the stand-in\'s answer named').toHaveLength(2)
  })

  it('ends a call whose address cannot be read as one as denied, asking no question and no provider, whoever would answer', async () => {
    const w = world()
    const refused = (id: number): unknown => answersOf(w.sent).find((reply) => reply.id === id)
    const spread = `https://pages.example/${'\u00e9'.repeat(700)}`
    await w.call({ code: 'WEB_FETCH_0_1', fn: 'fetchText', args: [spread] })
    await w.call({ id: 2, code: 'WEB_FETCH_0_1', fn: 'fetchText', args: ['ftp://pages.example/a'] })
    await w.call({ id: 3, code: 'IPFS_0_2', fn: 'get', args: [''] })
    await w.call({ id: 4, code: 'SWARM_0_2', fn: 'get', args: ['  '] })
    for (const id of [1, 2, 3, 4]) expect(refused(id), `call ${String(id)}`).toEqual({ type: 'answer', id, ok: false, code: 'denied' })
    expect(w.questions).toEqual([])
    expect([w.page, w.standIn, w.node]).toEqual([[], [], []])
  })

  it('leaves a call that sends no address out, and a code the rule does not know, to the rule it has', async () => {
    const w = world()
    await w.call({ code: 'IPFS_0_2', fn: 'pins', args: [] })
    expect(w.questions).toEqual([])
    expect(w.standIn).toEqual([{ fn: 'pins', args: [] }])
  })

  it('asks the same with the browser\'s own node alone, which no longer asks for itself', async () => {
    const w = world({ standInFirst: false })
    await w.call({ code: 'IPFS_0_2', fn: 'get', args: [CID] })
    expect(w.questions).toHaveLength(1)
    expect(w.node).toHaveLength(1)
    w.answer('refuse')
    await w.call({ id: 2, code: 'IPFS_0_2', fn: 'get', args: [OTHER_CID] })
    expect(w.node, 'a refusal reaches the node as nothing').toHaveLength(1)
  })

  it('asks nothing of a host that is no agent\'s and works for none', async () => {
    const w = world()
    await w.call({ code: 'IPFS_0_2', fn: 'get', args: [CID] }, HELPER)
    expect(w.questions).toEqual([])
    expect(w.standIn).toHaveLength(1)
  })
})

describe('a host that works inside an AI agent\'s call meets the same rule for what it reads', () => {
  it('asks about a content id the helper reads for the agent, naming the helper, though the agent was never shown it', async () => {
    const w = world()
    const id = await w.serving(AGENT)
    await w.call({ code: 'IPFS_0_2', fn: 'get', args: [CID], serving: id }, HELPER)
    expect(w.questions).toEqual([{ caller: HELPER, kind: 'ipfs', shown: `ipfs://${CID}`, target: 'the IPFS network' }])
    w.answer('refuse')
    await w.call({ id: 2, code: 'IPFS_0_2', fn: 'get', args: [OTHER_CID], serving: id }, HELPER)
    expect(answersOf(w.sent).find((reply) => reply.id === 2)).toEqual({ type: 'answer', id: 2, ok: false, code: 'denied' })
    expect(w.standIn).toHaveLength(1)
  })

  it('ends a read of the helper whose address cannot be read as one as denied, asking nothing, for the agent it works for', async () => {
    const w = world()
    const id = await w.serving(AGENT)
    await w.call({ code: 'IPFS_0_2', fn: 'get', args: [''], serving: id }, HELPER)
    expect(answersOf(w.sent).find((reply) => reply.id === 1 && reply.ok === false)).toEqual({ type: 'answer', id: 1, ok: false, code: 'denied' })
    expect([w.questions, w.standIn, w.node]).toEqual([[], [], []])
  })

  it('asks nothing of the same read when the call the helper serves is not an agent\'s', async () => {
    const w = world()
    const id = await w.serving('https://bisq.eth')
    await w.call({ code: 'IPFS_0_2', fn: 'get', args: [CID], serving: id }, HELPER)
    expect(w.questions).toEqual([])
    expect(w.standIn).toHaveLength(1)
  })
})
