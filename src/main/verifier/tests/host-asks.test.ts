import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FromHost, ToHost } from '../../../protocols/verifier-host/protocol.js'
import { partitionOnRoute, partitionStoreKey } from '../../../protocols/verifier-host/partition-key.js'
import type { StandardsService } from '../../standards/standards-service.js'
import { installed, resolverDeclaration, seeded } from '../../integrations/tests/support.js'
import { createHostAsks } from '../host-asks.js'
import { retiredSpaces } from '../retired-spaces.js'
import { askNameOutcome, pendingNameAsks, setNameOutcomeAsker } from '../name-outcome-asker.js'
import { useReaderWordRule } from '../reader-word.js'
import type { NameRouterSource } from '../name-router-feed.js'

type GatherCall = Extract<FromHost, { type: 'gather-call' }>

const ROW = 'https://arweave.example#arw-source'
const PRINCIPAL = 'integration:https://arweave.example#arw-source'

const mount = (id: number): GatherCall => ({
  type: 'gather-call', id, row: ROW, onBehalfOf: 'load of bisq.eth', partition: 'space-a', deadlineMs: 1000,
  call: { fn: 'mount', recordType: 'arw', value: 'A'.repeat(43), partition: 'space-a' }
})

/** A standards service that answers every call after `settle` is called, so a test can replace the host in between. */
function pending (): { service: StandardsService, settle: () => void, calls: number } {
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => { release = resolve })
  const state = { calls: 0 }
  const service = {
    router: { callInternal: async () => { state.calls++; await gate; return { mountId: 'm1' } } }
  } as unknown as StandardsService
  return { service, settle: release, get calls () { return state.calls } }
}

function setup (): { asks: ReturnType<typeof createHostAsks>, replies: ToHost[], pending: ReturnType<typeof pending> } {
  const asks = createHostAsks()
  const standards = pending()
  asks.standardsFrom(() => standards.service)
  asks.sourcesFrom((row) => row === ROW ? { provider: PRINCIPAL, record: 'arw', state: 'on' } : undefined)
  return { asks, replies: [], pending: standards }
}

// A mount hands its space to the sender before the source is asked, and waits for the browser's store of handed spaces to have a listener: there is one, as there is once the standards are installed.
beforeEach(() => { retiredSpaces.listenHanded(() => {}) })
afterEach(() => {
  vi.restoreAllMocks()
  retiredSpaces.listenHanded(undefined)
})

describe('what the verifier host asks of main in the middle of a request', () => {
  it('sends the reply to a call to a source when the host that asked is still the one running', async () => {
    const { asks, replies, pending: standards } = setup()
    asks.hostStarting()
    asks.events((reply) => { replies.push(reply) }).gatherCall(mount(7))
    standards.settle()
    await vi.waitFor(() => { expect(replies).toHaveLength(1) })
    expect(replies[0]).toEqual({ type: 'gather-reply', id: 7, ok: true, value: { mountId: 'm1' } })
  })

  it('drops the reply to a host that has been replaced meanwhile, so a later host is never answered for the earlier one', async () => {
    const { asks, replies, pending: standards } = setup()
    asks.hostStarting()
    asks.events((reply) => { replies.push(reply) }).gatherCall(mount(7))
    await vi.waitFor(() => { expect(standards.calls).toBe(1) })
    asks.hostStarting()
    standards.settle()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(replies).toEqual([])
  })

  it('refuses a call while the standards have not started, and answers the host with a failure', async () => {
    const asks = createHostAsks()
    asks.sourcesFrom(() => ({ provider: PRINCIPAL, record: 'arw', state: 'on' }))
    const replies: ToHost[] = []
    asks.hostStarting()
    asks.events((reply) => { replies.push(reply) }).gatherCall(mount(3))
    await vi.waitFor(() => { expect(replies).toHaveLength(1) })
    expect(replies[0]).toMatchObject({ type: 'gather-reply', id: 3, ok: false })
  })

  it('catches a failure to send the reply, so one dead host cannot become an unhandled rejection', async () => {
    const { asks, pending: standards } = setup()
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    asks.hostStarting()
    asks.events(() => { throw new Error('the host is gone') }).gatherCall(mount(9))
    standards.settle()
    await vi.waitFor(() => { expect(logged).toHaveBeenCalled() })
  })
})

describe('what the verifier host asks of an Ethereum node main reaches', () => {
  const NODE_ID = 'https://nodes.example#node'
  const codeCall = (id: number, provider: string): Extract<FromHost, { type: 'code-call' }> => ({
    type: 'code-call', id, code: 'ETH_NET_0_1_READONLY', fn: 'getBlock', args: ['latest'], deadlineMs: 20_000, onBehalfOf: 'load of vitalik.eth', provider
  })
  /** A standards service whose only node besides the light client is `NODE_ID`, answering every call with a block. */
  function withNode (): { service: StandardsService, calls: unknown[][] } {
    const calls: unknown[][] = []
    const providers = { providersFor: () => [{ id: NODE_ID, name: 'Third node', codes: ['ETH_NET_0_1'] }] }
    const service = {
      providers,
      view: { groupsFor: () => ['ETH_NET_0_1_READONLY'] },
      router: { callInternal: async (...args: unknown[]) => { calls.push(args); return { number: 5 } } }
    } as unknown as StandardsService
    return { service, calls }
  }

  it('answers a call to the node the host was told of, and only to that one', async () => {
    const sent: ToHost[] = []
    const asks = createHostAsks({ send: (message) => { sent.push(message) } })
    const { service, calls } = withNode()
    asks.standardsFrom(() => service)
    const list = asks.ethereumNodes.entries()
    const handle = list?.find((entry) => entry.kind === 'node')?.handle as string
    expect(handle).toBeDefined()
    const events = asks.events(() => undefined)
    events.codeCall(codeCall(1, handle))
    events.codeCall(codeCall(2, 'nunknown'))
    await vi.waitFor(() => { expect(sent).toHaveLength(2) })
    expect(sent).toContainEqual({ type: 'code-reply', id: 1, ok: true, value: { number: 5 } })
    expect(sent).toContainEqual({ type: 'code-reply', id: 2, ok: false, code: 'invalid' })
    expect(calls).toHaveLength(1)
  })

  it('tells the running host the new list when the registry moves a node, and says what state a node is in', () => {
    const sent: ToHost[] = []
    const asks = createHostAsks({ send: (message) => { sent.push(message) } })
    const { service } = withNode()
    asks.standardsFrom(() => service)
    asks.ethereumNodes.entries()
    asks.ethereumNodes.changed()
    expect(sent).toEqual([])
    asks.nodeStateFrom(() => 'syncing')
    asks.ethereumNodes.changed()
    expect(sent).toMatchObject([{ type: 'eth-providers', providers: [{ kind: 'node', name: 'Third node', state: 'syncing' }] }])
  })

  it('stops the calls still waiting when the host is gone, and sends nothing for them', async () => {
    const sent: ToHost[] = []
    const asks = createHostAsks({ send: (message) => { sent.push(message) } })
    const { service } = withNode()
    let aborted = false
    ;(service.router as unknown as { callInternal: unknown }).callInternal = async (...args: unknown[]) => await new Promise((_resolve, reject) => {
      (args[4] as { signal: AbortSignal }).signal.addEventListener('abort', () => { aborted = true; reject(new Error('stopped')) })
    })
    asks.standardsFrom(() => service)
    const handle = asks.ethereumNodes.entries()?.find((entry) => entry.kind === 'node')?.handle as string
    asks.events(() => undefined).codeCall(codeCall(1, handle))
    asks.hostGone()
    await vi.waitFor(() => { expect(aborted).toBe(true) })
    expect(sent).toEqual([])
  })
})

describe('what the verifier host asks of an installed name resolver main reaches', () => {
  const RESOLVER_ID = 'integration:https://names.example#names'
  const named = (id: number, provider: string, name = 'site.fixturens'): Extract<FromHost, { type: 'code-call' }> => ({
    type: 'code-call', id, code: 'NAMES_0_1', fn: 'resolve', args: [name], deadlineMs: 5_000, onBehalfOf: `load of ${name}`, provider
  })
  /** The registry holds an installed resolver of `.fixturens` while `rows` lists it, and a standards service that answers every call with a table. */
  function withResolver (rows: { listed: boolean }): { service: StandardsService, source: NameRouterSource, calls: unknown[][] } {
    const calls: unknown[][] = []
    const entries = seeded(installed({ ...resolverDeclaration('names', ['.fixturens']), name: 'Fixture names' }, '.fixturens', 'https://names.example'))
    const source: NameRouterSource = { entries: () => rows.listed ? entries : [], revocationOf: () => undefined, grants: { stopped: () => new Set() }, onChange: () => () => {} }
    const service = {
      providers: { providersFor: () => [] },
      view: { groupsFor: () => [] },
      router: { callInternal: async (...args: unknown[]) => { calls.push(args); return { ownerDefault: null, records: [] } } }
    } as unknown as StandardsService
    return { service, source, calls }
  }

  it('answers a call to the resolver the host was told of, through the call to a node, and only to that one', async () => {
    const sent: ToHost[] = []
    const asks = createHostAsks({ send: (message) => { sent.push(message) } })
    const { service, source, calls } = withResolver({ listed: true })
    asks.standardsFrom(() => service)
    asks.integrationsFrom(() => source)
    const [entry] = asks.nameResolvers.entries()
    expect(entry).toMatchObject({ namespace: '.fixturens', name: 'Fixture names', reaches: false, state: 'on', code: 'NAMES_0_1' })
    const events = asks.events(() => undefined)
    events.codeCall(named(1, (entry as { handle: string }).handle))
    events.codeCall(named(2, 'runknown'))
    await vi.waitFor(() => { expect(sent).toHaveLength(2) })
    expect(sent).toContainEqual({ type: 'code-reply', id: 1, ok: true, value: { ownerDefault: null, records: [] } })
    expect(sent).toContainEqual({ type: 'code-reply', id: 2, ok: false, code: 'invalid' })
    expect(calls).toHaveLength(1)
    expect(calls[0]?.slice(0, 4)).toEqual(['internal:verifier', 'NAMES_0_1', 'resolve', ['site.fixturens']])
  })

  it('tells the running host the new list only when the registry changes it, and names the resolvers a record may be credited to', () => {
    const sent: ToHost[] = []
    const asks = createHostAsks({ send: (message) => { sent.push(message) } })
    const rows = { listed: false }
    const held = withResolver(rows)
    asks.standardsFrom(() => held.service)
    asks.integrationsFrom(() => held.source)
    expect(asks.nameResolvers.entries()).toEqual([])
    asks.nameResolvers.changed()
    expect(sent).toEqual([])
    rows.listed = true
    asks.nameResolvers.changed()
    expect(sent).toMatchObject([{ type: 'name-resolvers', resolvers: [{ namespace: '.fixturens', name: 'Fixture names' }, { namespace: '.fixturens', kind: 'engine', state: 'on' }] }])
    expect(asks.events(() => undefined).integrationNames()).toEqual(new Set(['Fixture names']))
  })

  it('tells the host a namespace the router keeps closed for a resolver not added, with the reason, whether or not another resolver is listed for it', () => {
    const waiting = [{ namespace: '.fixturens', origin: 'https://closed.example', state: 'refused' as const, reason: 'its install was refused: node-not-started' }]
    const alone = createHostAsks({ pending: () => waiting })
    alone.integrationsFrom(() => ({ entries: () => [], revocationOf: () => undefined, grants: { stopped: () => new Set() }, onChange: () => () => {} }))
    expect(alone.nameResolvers.entries()).toEqual([{ namespace: '.fixturens', kind: 'engine', state: 'off', closed: 'its install was refused: node-not-started' }])
    const second = createHostAsks({ pending: () => waiting })
    second.integrationsFrom(() => withResolver({ listed: true }).source)
    const entries = second.nameResolvers.entries() ?? []
    expect(entries.filter((entry) => 'kind' in entry && entry.kind === 'engine')).toEqual([{ namespace: '.fixturens', kind: 'engine', state: 'off', closed: 'its install was refused: node-not-started' }])
    expect(entries.some((entry) => 'name' in entry && entry.name === 'Fixture names'), 'the second resolver is still asked, in its place').toBe(true)
  })

  it('starts the walks of the fronts afresh when it tells the host a new list, so a question after the change never joins a walk begun on the old one', async () => {
    const asks = createHostAsks({ send: () => undefined })
    const rows = { listed: false }
    const held = withResolver(rows)
    asks.standardsFrom(() => held.service)
    asks.integrationsFrom(() => held.source)
    const walks: string[] = []
    setNameOutcomeAsker(async (host) => await new Promise(() => { walks.push(host) }))
    const ask = (): void => { askNameOutcome('a.fixturens', undefined, new AbortController().signal).catch(() => undefined) }
    try {
      ask()
      asks.nameResolvers.changed()
      ask()
      expect(walks).toEqual(['a.fixturens'])
      rows.listed = true
      asks.nameResolvers.changed()
      ask()
      expect(walks).toEqual(['a.fixturens', 'a.fixturens'])
      expect(pendingNameAsks()).toBe(2)
    } finally {
      setNameOutcomeAsker(undefined)
    }
  })

  it('stops the calls still waiting when the host is gone, and sends nothing for them', async () => {
    const sent: ToHost[] = []
    const asks = createHostAsks({ send: (message) => { sent.push(message) } })
    const { service, source } = withResolver({ listed: true })
    let aborted = false
    ;(service.router as unknown as { callInternal: unknown }).callInternal = async (...args: unknown[]) => await new Promise((_resolve, reject) => {
      (args[4] as { signal: AbortSignal }).signal.addEventListener('abort', () => { aborted = true; reject(new Error('stopped')) })
    })
    asks.standardsFrom(() => service)
    asks.integrationsFrom(() => source)
    asks.events(() => undefined).codeCall(named(1, (asks.nameResolvers.entries()[0] as { handle: string }).handle))
    asks.hostGone()
    await vi.waitFor(() => { expect(aborted).toBe(true) })
    expect(sent).toEqual([])
  })
})

describe('a test network\'s light client asking for a checkpoint', () => {
  const ROOT = `0x${'77'.repeat(32)}`
  const wanted = (id: number, network: 'sepolia' | 'hoodi' = 'sepolia'): Extract<FromHost, { type: 'checkpoint-wanted' }> => ({ type: 'checkpoint-wanted', id, network })

  it('answers with the root main has for that network, to the host that asked', async () => {
    const fresh = vi.fn(async () => ROOT)
    const asks = createHostAsks({ checkpoints: { fresh } })
    const replies: ToHost[] = []
    asks.hostStarting()
    asks.events((reply) => { replies.push(reply) }).checkpointWanted(wanted(4, 'hoodi'))
    await vi.waitFor(() => { expect(replies).toHaveLength(1) })
    expect(fresh).toHaveBeenCalledWith('hoodi')
    expect(replies[0]).toEqual({ type: 'checkpoint-given', id: 4, root: ROOT })
  })

  it('answers with no root when main has none to give, so the client keeps the checkpoint it was configured with', async () => {
    const asks = createHostAsks({ checkpoints: { fresh: async () => undefined } })
    const replies: ToHost[] = []
    asks.hostStarting()
    asks.events((reply) => { replies.push(reply) }).checkpointWanted(wanted(5))
    await vi.waitFor(() => { expect(replies).toHaveLength(1) })
    expect(replies[0]).toEqual({ type: 'checkpoint-given', id: 5 })
  })

  it('gives no root when no source of checkpoints was handed in', async () => {
    const asks = createHostAsks()
    const replies: ToHost[] = []
    asks.hostStarting()
    asks.events((reply) => { replies.push(reply) }).checkpointWanted(wanted(6))
    await vi.waitFor(() => { expect(replies).toHaveLength(1) })
    expect(replies[0]).toEqual({ type: 'checkpoint-given', id: 6 })
  })

  it('drops the answer to a host that has been replaced meanwhile, so an id of the new host is never answered with the old one\'s root', async () => {
    let release: (root: string) => void = () => {}
    const asks = createHostAsks({ checkpoints: { fresh: async () => await new Promise<string>((resolve) => { release = resolve }) } })
    const replies: ToHost[] = []
    asks.hostStarting()
    asks.events((reply) => { replies.push(reply) }).checkpointWanted(wanted(1))
    asks.hostStarting()
    release(ROOT)
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(replies).toEqual([])
  })

  it('catches a failure to send the answer, so one dead host cannot become an unhandled rejection', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const asks = createHostAsks({ checkpoints: { fresh: async () => ROOT } })
    asks.hostStarting()
    asks.events(() => { throw new Error('the host is gone') }).checkpointWanted(wanted(2))
    await vi.waitFor(() => { expect(logged).toHaveBeenCalled() })
  })
})

describe('a reader\'s word the host asks for', () => {
  const READER_ROW = 'https://reader.example#ipfs@ipfs'

  it('answers the host that asked, naming the row it answers for', async () => {
    useReaderWordRule(async () => true)
    const asks = createHostAsks()
    const replies: ToHost[] = []
    asks.hostStarting()
    asks.events((reply) => { replies.push(reply) }).readerWord(1, READER_ROW)
    await vi.waitFor(() => { expect(replies).toHaveLength(1) })
    expect(replies[0]).toEqual({ type: 'reader-word-answer', id: 1, row: READER_ROW, counts: true })
  })

  it('drops the answer to a host that has been replaced meanwhile, so an ask of the new host (its ids start from 1 again) is never answered with the old one\'s word', async () => {
    let rating: () => void = () => undefined
    const waiting = new Promise<void>((resolve) => { rating = resolve })
    useReaderWordRule(async () => { await waiting; return true })
    const asks = createHostAsks()
    const replies: ToHost[] = []
    asks.hostStarting()
    asks.events((reply) => { replies.push(reply) }).readerWord(1, READER_ROW)
    asks.hostStarting()
    rating()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(replies).toEqual([])
  })
})

describe('the addresses of a name the host asks for', () => {
  it('answers the host that asked, naming the name it answers for', async () => {
    const asks = createHostAsks({ relayLookup: () => async () => ['93.184.216.40'] })
    const replies: ToHost[] = []
    asks.hostStarting()
    asks.events((reply) => { replies.push(reply) }).addressLookup(1, 'gateway.example')
    await vi.waitFor(() => { expect(replies).toHaveLength(1) })
    expect(replies[0]).toEqual({ type: 'address-answer', id: 1, host: 'gateway.example', kind: 'addresses', addresses: ['93.184.216.40'] })
  })

  it('drops the answer to a host that has been replaced meanwhile, so a lookup of the new host (its ids start from 1 again) never gets the addresses of the old one\'s name', async () => {
    let found: () => void = () => undefined
    const waiting = new Promise<void>((resolve) => { found = resolve })
    const asks = createHostAsks({ relayLookup: () => async () => { await waiting; return ['93.184.216.40'] } })
    const replies: ToHost[] = []
    asks.hostStarting()
    asks.events((reply) => { replies.push(reply) }).addressLookup(1, 'old-name.example')
    asks.hostStarting()
    found()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(replies).toEqual([])
  })

  it('says there is no relay while none runs', async () => {
    const asks = createHostAsks()
    const replies: ToHost[] = []
    asks.hostStarting()
    asks.events((reply) => { replies.push(reply) }).addressLookup(2, 'gateway.example')
    await vi.waitFor(() => { expect(replies).toHaveLength(1) })
    expect(replies[0]).toEqual({ type: 'address-answer', id: 2, host: 'gateway.example', kind: 'none' })
  })
})

describe('the page a protocol row is asked to mount', () => {
  const SALT = 'cd'.repeat(32)
  const PAGE = 'https://hash.bzz.orivon'
  const HANDLE = 'p0123456789ab'
  const ROW_PRINCIPAL = 'integration:https://reader.example#reader'
  type ProtocolCall = Extract<FromHost, { type: 'protocol-call' }>
  const call = (partition: string, origin: string): ProtocolCall => ({
    type: 'protocol-call', id: 5, row: HANDLE, scheme: 'fixproto', onBehalfOf: 'load of fixproto://hello', partition, deadlineMs: 1000,
    call: { fn: 'mount', name: 'hello', partition }, origin
  })

  function asking (partitionSalt: (() => string) | undefined) {
    const stamped: string[] = []
    const given: unknown[][] = []
    const asks = createHostAsks({ mountSpace: (origin) => { stamped.push(origin); return `stamp(${origin})` }, inFlight: () => true, ...(partitionSalt === undefined ? {} : { partitionSalt }) })
    asks.standardsFrom(() => ({ router: { callInternal: async (_principal: string, _code: string, _fn: string, args: readonly unknown[]) => { given.push([...args]); return { mountId: 'm1' } } } }) as unknown as StandardsService)
    asks.protocolRowsFrom((handle, scheme) => handle === HANDLE && scheme === 'fixproto' ? ROW_PRINCIPAL : undefined)
    asks.hostStarting()
    const replies: ToHost[] = []
    const events = asks.events((reply) => { replies.push(reply) })
    return { events, replies, stamped, given }
  }

  it('is stamped when the key of the call is the one the host\'s salt makes of the origin, and denied, stamping nothing, when it is another\'s', async () => {
    const { events, replies, stamped } = asking(() => SALT)
    events.protocolCall(call(partitionStoreKey(SALT, partitionOnRoute('direct', PAGE)), PAGE))
    await vi.waitFor(() => { expect(replies).toHaveLength(1) })
    expect(replies[0]).toMatchObject({ type: 'protocol-reply', id: 5, ok: true })
    expect(stamped).toEqual([PAGE])
    events.protocolCall({ ...call(partitionStoreKey(SALT, partitionOnRoute('direct', PAGE)), 'https://victim.example'), id: 6 })
    await vi.waitFor(() => { expect(replies).toHaveLength(2) })
    expect(replies[1]).toEqual({ type: 'protocol-reply', id: 6, ok: false, code: 'denied' })
    expect(stamped).toEqual([PAGE])
  })

  it('is never stamped when main has no salt to make the key with: the row is handed a key main made for the load, never the host\'s own', async () => {
    const { events, replies, stamped, given } = asking(undefined)
    const hostKey = partitionStoreKey(SALT, partitionOnRoute('direct', PAGE))
    events.protocolCall(call(hostKey, PAGE))
    await vi.waitFor(() => { expect(replies).toHaveLength(1) })
    expect(replies[0]).toMatchObject({ type: 'protocol-reply', id: 5, ok: true })
    expect(stamped).toEqual([])
    expect(given).toHaveLength(1)
    expect(given[0]?.[2]).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(given[0]?.[2]).not.toBe(hostKey)
  })
})
