// A name under a namespace whose name resolver the browser is still adding waits for that install, within the deadline of the load or call that asked, and is then
// answered as any name is. Only an install under way waits: a refused or given up one refuses at once, with its own words. Nothing is looked up meanwhile.

import { describe, expect, it } from 'vitest'
import { defineProtocol, describeProtocol } from '../../protocol.js'
import { ProtocolRegistry } from '../../registry.js'
import { LoadProgress } from '../../resolution/progress.js'
import type { NameResolver } from '../../resolution/providers.js'
import { createIntegrationNames } from '../integration-names.js'
import { createNameChains } from '../name-chains.js'
import type { NameChainEntry, NameEngineEntry, NameResolverEntry } from '../protocol.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const ETH = describeProtocol({ id: 'eth-installing', schemes: [], topLevelDomains: ['eth'] })
const FOUND = { ownerDefault: { type: 'ipfs', value: `ipfs://${CID}` }, records: [] }

/** The engine row of `.eth` while its resolver is being added, as main sends it. */
const ADDING: NameEngineEntry = { namespace: '.eth', kind: 'engine', state: 'off', closed: 'it is being added now', waits: true }
/** The same row once the install was refused: closed with its reason, and nothing to wait for. */
const REFUSED: NameEngineEntry = { namespace: '.eth', kind: 'engine', state: 'off', closed: 'its install was refused: node-not-started' }
const RESOLVER: NameResolverEntry = { namespace: '.eth', handle: 'r1', name: 'Names r1', reaches: false }
/** What a resolver of another namespace being added does to the list: a change that opens nothing under `.eth`. */
const OTHER: NameEngineEntry = { namespace: '.og', kind: 'engine', state: 'off', closed: 'it is being added now', waits: true }

const tick = async (ms = 15): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, ms)) }

function over (entries: readonly NameChainEntry[], budgetMs = 5000) {
  const asked: string[] = []
  const lines: string[] = []
  const asker = { ask: async (call: { readonly provider: string }) => { asked.push(call.provider); return FOUND } }
  const names = createIntegrationNames(entries, asker as never)
  const never: NameResolver = { id: 'built-in', namespaces: ['.eth'], resolve: async () => { throw new Error('never called') } }
  const chains = createNameChains([defineProtocol(ETH, { resolvers: [never] })], names, { allowLoopback: false, budgetMs: () => budgetMs, log: (line) => { lines.push(line) } })
  return { names, chains, asked, lines, registry: new ProtocolRegistry(chains.protocols) }
}

/** Whether `promise` settled by now, without waiting for it. */
function watch<T> (promise: Promise<T>): { readonly settled: () => boolean } {
  let done = false
  promise.then(() => { done = true }, () => { done = true })
  return { settled: () => done }
}

describe('a load that reads a name whose resolver is being added', () => {
  it('waits for the install and is answered by the resolver once it is added, with no refusal', async () => {
    const { names, registry, asked } = over([ADDING])
    const reading = registry.resolve('bisq.eth', new AbortController().signal)
    const state = watch(reading)
    await tick()
    expect(state.settled(), 'it waits while the resolver is not there').toBe(false)
    expect(asked).toEqual([])
    names.set([RESOLVER, ADDING])
    const found = await reading
    expect(found.records.length).toBeGreaterThan(0)
    expect(asked).toEqual(['r1'])
  })

  it('stays waiting through a change of the list that opens nothing under its namespace', async () => {
    const { names, registry } = over([ADDING])
    const reading = registry.resolve('bisq.eth', new AbortController().signal)
    const state = watch(reading)
    await tick()
    names.set([ADDING, OTHER])
    await tick()
    expect(state.settled()).toBe(false)
    names.set([RESOLVER, ADDING, OTHER])
    expect((await reading).records.length).toBeGreaterThan(0)
  })

  it('is refused in the words of the being-added reason when its deadline is shorter than the install', async () => {
    const { registry, asked } = over([ADDING])
    await expect(registry.resolve('bisq.eth', AbortSignal.timeout(40))).rejects.toMatchObject({ failure: 'unavailable', said: expect.stringContaining('for .eth names is not added (it is being added now)') })
    expect(asked, 'nothing is looked up anywhere meanwhile').toEqual([])
  })

  it('is refused with the new reason when the install ends refused, and at once for one that already was', async () => {
    const { names, registry } = over([ADDING])
    const reading = registry.resolve('bisq.eth', new AbortController().signal)
    const state = watch(reading)
    await tick()
    expect(state.settled()).toBe(false)
    names.set([REFUSED])
    await expect(reading).rejects.toMatchObject({ failure: 'unavailable', said: expect.stringContaining('(its install was refused: node-not-started)') })
    const again = over([REFUSED])
    await expect(again.registry.resolve('bisq.eth', new AbortController().signal)).rejects.toMatchObject({ failure: 'unavailable', said: expect.stringContaining('(its install was refused: node-not-started)') })
  })

  it('does not wait when the call names no deadline to be held to', async () => {
    const { registry } = over([ADDING])
    await expect(registry.resolve('bisq.eth')).rejects.toMatchObject({ failure: 'unavailable', said: expect.stringContaining('(it is being added now)') })
  })

  it('lists the wait as a step of the load, so a report names a load that waited and for how long', async () => {
    const { names, registry } = over([ADDING])
    const progress = new LoadProgress(Date.now)
    const reading = registry.resolve('bisq.eth', new AbortController().signal, progress)
    await tick(40)
    names.set([RESOLVER, ADDING])
    await reading
    const [step] = progress.snapshot().steps.filter((one) => one.stage === 'name')
    expect(step).toMatchObject({ state: 'done' })
    expect(step?.label).toContain('resolver')
    expect(step?.endedMs ?? 0).toBeGreaterThanOrEqual(30)
  })

  it('lists a wait that ended in a refusal as a failed step', async () => {
    const { registry } = over([ADDING])
    const progress = new LoadProgress(Date.now)
    await registry.resolve('bisq.eth', AbortSignal.timeout(30), progress).catch(() => {})
    expect(progress.snapshot().steps.filter((one) => one.stage === 'name')).toMatchObject([{ state: 'failed' }])
  })
})

describe('the question a front asks of a name whose resolver is being added', () => {
  it('waits for the install, then is answered by the rows as any question is', async () => {
    const { names, chains, asked } = over([ADDING])
    const question = chains.outcome('bisq.eth')
    const state = watch(question)
    await tick()
    expect(state.settled()).toBe(false)
    expect(asked).toEqual([])
    names.set([RESOLVER, ADDING])
    expect(await question).toEqual({ kind: 'content' })
    expect(asked).toEqual(['r1'])
  })

  it('stops, as a closed namespace does, when the walk\'s own budget runs out first', async () => {
    const { chains, lines, asked } = over([ADDING], 40)
    expect(await chains.outcome('bisq.eth')).toEqual({ kind: 'stop', reason: 'unavailable' })
    expect(asked).toEqual([])
    expect(lines.some((line) => line.includes('.eth') && /waited \d+ ms/.test(line)), 'the host log names the wait and its length').toBe(true)
    expect(lines.join('\n')).not.toContain('bisq')
  })

  it('stops at the question\'s own signal, and at once for a resolver that was refused', async () => {
    const { chains } = over([ADDING])
    const stopped = new AbortController()
    const question = chains.outcome('bisq.eth', stopped.signal)
    await tick()
    stopped.abort()
    await expect(question).rejects.toBeDefined()
    expect(await over([REFUSED]).chains.outcome('bisq.eth')).toEqual({ kind: 'stop', reason: 'unavailable' })
  })
})
