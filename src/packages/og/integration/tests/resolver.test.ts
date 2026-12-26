import { describe, expect, it } from 'vitest'
import { hashOf } from '../hex.js'
import { keyOf } from '../name.js'
import { createOgNames, DEFAULT_BUDGET_MS } from '../resolver.js'
import { TOPICS } from '../pins.js'
import { contextOf, fakeUse } from './use-world.js'
import { censusAt, fakeProvider, FIRST_BLOCK, worldOf } from './world.js'
import type { Faults, World } from './world.js'
import { VECTORS } from './vectors.js'

const vector = (id: string): (typeof VECTORS)[number] => VECTORS.find((one) => one.id === id) as (typeof VECTORS)[number]
const PASSES = vector('unwrapped-passes')
const CHECKPOINT = FIRST_BLOCK - 1_000
const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const ARWEAVE = `ar://${'A'.repeat(43)}`
/** What the resolver's options make of a refusal and of a failure: errors that say which they are, as the browser's two helpers do. */
class Told extends Error {
  readonly kind: 'refusal' | 'unavailable'
  constructor (kind: 'refusal' | 'unavailable', message: string) {
    super(message)
    this.kind = kind
  }
}
const told = async (promise: Promise<unknown>): Promise<Told> => {
  const error = await promise.then(() => undefined, (thrown: unknown) => thrown)
  expect(error).toBeInstanceOf(Told)
  return error as Told
}
const OPTIONS = { refusal: (reason: string): Error => new Told('refusal', reason), unavailable: (words: string): Error => new Told('unavailable', words) }

function namesOver (world: World, options: { faults?: Faults, budgetMs?: number, now?: () => number, proves?: boolean } = {}) {
  // The node a read asked `'with'` reaches answers the older history in windows wider than the proven span's.
  const provider = fakeProvider(world, { maxSpan: 10_000, ...(options.faults === undefined ? {} : { faults: options.faults }) })
  const used = fakeUse(provider, options.proves === undefined ? {} : { proves: options.proves })
  const names = createOgNames({ ...OPTIONS, census: censusAt(CHECKPOINT), ...(options.budgetMs === undefined ? {} : { budgetMs: options.budgetMs }), ...(options.now === undefined ? {} : { now: options.now }) })
  return { resolve: async (host: unknown, signal?: AbortSignal) => await names.resolve(contextOf(used.use, signal), host), provider, used }
}

describe('createOgNames', () => {
  it("answers a name's counted records as typed text records, proven at the block every read was made at", async () => {
    const world = worldOf(PASSES, { spread: 300 })
    const { resolve } = namesOver(world)
    expect(await resolve(`${PASSES.label}.og`)).toEqual({ ownerDefault: null, records: [{ type: 'ipfs', value: `ipfs://${CID}` }], provenance: { by: 'Linagee', proven: true, block: world.head } })
  })

  it('answers no records for a name nobody holds, so the next resolver is asked', async () => {
    const free = vector('free-label')
    const { resolve } = namesOver(worldOf(free, { spread: 300 }))
    expect(await resolve(`${free.label}.og`)).toMatchObject({ ownerDefault: null, records: [] })
  })

  it('answers no records for a held name with none that count', async () => {
    const left = vector('unwrapped-sellers-leftover')
    const { resolve } = namesOver(worldOf(left, { spread: 300 }))
    expect(await resolve(`${left.label}.og`)).toMatchObject({ ownerDefault: null, records: [] })
  })

  it('refuses what is no host, and answers nothing for a host that is no name under .og, before asking the node anything', async () => {
    const { resolve, provider, used } = namesOver(worldOf(PASSES, { spread: 300 }))
    for (const host of ['Alice.og', 'a b.og', '', 42]) expect((await told(resolve(host))).kind, String(host)).toBe('refusal')
    for (const host of ['alice.eth', 'www..alice.og', 'xn--vitlik-6qa.og', `${'a'.repeat(33)}.og`, '.og']) expect(await resolve(host), host).toEqual({ ownerDefault: null, records: [], provenance: { by: 'Linagee', proven: false } })
    expect(provider.asked.blocks).toEqual([])
    expect(used.asked).toEqual([])
  })

  it('answers nothing, proven, for a sub-name of a name that is in no wrapper', async () => {
    const { resolve } = namesOver(worldOf(PASSES, { spread: 300 }))
    expect(await resolve(`www.${PASSES.label}.og`)).toMatchObject({ ownerDefault: null, records: [], provenance: { proven: true } })
  })

  it('lists the IPFS record of a name that also has an Arweave one, then the Arweave record', async () => {
    const world = worldOf(PASSES, { spread: 300 })
    world.names[PASSES.label]!.values['content.arw'] = ARWEAVE
    world.logs.push({ address: world.logs[1]!.address, blockNumber: FIRST_BLOCK + 600, logIndex: 1, topics: [TOPICS.setTextRecord, keyOf(PASSES.label), hashOf('content.arw'), hashOf(ARWEAVE)] })
    const answer = await namesOver(world).resolve(`${PASSES.label}.og`) as { records: unknown[] }
    expect(answer.records).toEqual([{ type: 'ipfs', value: `ipfs://${CID}` }, { type: 'arw', value: ARWEAVE }])
  })

  it('answers a web3:// contract as the name\'s default and no record, from the census bundled beside it when none is given', async () => {
    const live = vector('unwrapped-passes-mainnet')
    const used = fakeUse(fakeProvider(worldOf(live, { head: 26_451_224 + 100 })))
    const answer = await createOgNames(OPTIONS).resolve(contextOf(used.use), `${live.label}.og`)
    expect(answer.ownerDefault).toMatchObject({ type: 'web3', value: expect.stringMatching(/^web3:\/\/0x[0-9a-f]{40}$/) })
    expect(answer.records).toEqual([])
  })

  it('says unavailable with the node\'s own words when a read fails, and when no Ethereum node is set', async () => {
    const world = worldOf(PASSES, { spread: 300 })
    const failing = createOgNames({ ...OPTIONS, census: censusAt(CHECKPOINT) })
    const broken = (async () => { throw Object.assign(new Error('the light client said so'), { code: 'unavailable' }) }) as never
    const error = await told(failing.resolve(contextOf(broken), `${PASSES.label}.og`))
    expect(error.kind).toBe('unavailable')
    expect(error.message).toMatch(/the light client said so/)
    const none = (async () => null) as never
    expect((await told(failing.resolve(contextOf(none), `${PASSES.label}.og`))).message).toMatch(/no Ethereum node/)
    expect(world.head).toBeGreaterThan(0)
  })

  it('says unavailable when the node cannot be asked, whatever it threw', async () => {
    const { resolve } = namesOver(worldOf(PASSES, { spread: 300 }), { faults: { logs: () => { throw new Error('connection reset') } } })
    const error = await told(resolve(`${PASSES.label}.og`))
    expect(error.kind).toBe('unavailable')
    expect(error.message).toMatch(/connection reset/)
  })

  it('refuses when the resolver contract runs other code, as unavailable and in words', async () => {
    const world = worldOf(PASSES, { spread: 300 })
    world.implementation = `0x${'cd'.repeat(20)}`
    const error = await told(namesOver(world).resolve(`${PASSES.label}.og`))
    expect(error.kind).toBe('unavailable')
    expect(error.message).toMatch(/Update the \.og resolver/)
  })

  it('stops with unavailable when the asker leaves', async () => {
    const controller = new AbortController()
    controller.abort(new Error('left'))
    expect((await told(namesOver(worldOf(PASSES, { spread: 300 })).resolve(`${PASSES.label}.og`, controller.signal))).kind).toBe('unavailable')
  })
})

describe('what the answer is proven by', () => {
  it('asks no log of a node that must prove, lists the logs of the newest blocks of any node, and holds each to a receipt a node that proves gave', async () => {
    const { resolve, used, provider } = namesOver(worldOf(PASSES, { spread: 300 }))
    expect(await resolve(`${PASSES.label}.og`)).toMatchObject({ provenance: { proven: true } })
    expect(used.asked.filter((ask) => ask.fn === 'getLogs').map((ask) => ask.proof)).not.toContain('only')
    expect(used.asked.some((ask) => ask.fn === 'getLogs' && ask.proof === 'with')).toBe(true)
    expect(provider.asked.receipts.length).toBeGreaterThan(0)
    expect(used.asked.filter((ask) => ask.fn === 'getTransactionReceipt').every((ask) => ask.proof === 'only')).toBe(true)
    expect(used.asked.filter((ask) => ['getBlock', 'call', 'getStorageAt'].includes(ask.fn)).every((ask) => ask.proof === 'only')).toBe(true)
  })

  it('answers nothing when no node proves, never a word that was not proven', async () => {
    const { resolve } = namesOver(worldOf(PASSES, { spread: 300 }), { proves: false })
    expect((await told(resolve(`${PASSES.label}.og`))).kind).toBe('unavailable')
  })

  it('fails on a log no proven receipt holds, whether the receipt is missing, at another block or without the log', async () => {
    for (const receipt of [() => null, () => ({ blockNumber: '0x1', logs: [] }), () => ({ blockNumber: `0x${(FIRST_BLOCK + 1).toString(16)}`, logs: [] })]) {
      const { resolve } = namesOver(worldOf(PASSES, { spread: 300 }), { faults: { receipt } })
      const error = await told(resolve(`${PASSES.label}.og`))
      expect(error.kind).toBe('unavailable')
    }
  })
})

describe('the time a resolution may take', () => {
  it('has a default that leaves most of the 45 seconds a mount waits for the content', () => {
    expect(DEFAULT_BUDGET_MS).toBeLessThan(45_000 / 1.25)
  })

  it('refuses in words as unavailable when the recent history cannot be read in time, and a reload continues from the windows already read', async () => {
    let t = 1_000_000
    const world = worldOf(PASSES, { spread: 300, head: FIRST_BLOCK + 150_000 })
    const { resolve, provider } = namesOver(world, { faults: { logs: () => { t += 1_000; return undefined } }, budgetMs: 30_000, now: () => t })
    let refusals = 0
    let answer: { records: unknown[] } | undefined
    while (answer === undefined && refusals < 80) {
      try {
        answer = await resolve(`${PASSES.label}.og`) as { records: unknown[] }
      } catch (error) {
        expect(error).toBeInstanceOf(Told)
        expect((error as Told).kind).toBe('unavailable')
        expect((error as Told).message).toMatch(/Still checking .* of \d+ stretches of the chain are left.*try again shortly/)
        refusals++
      }
    }
    expect(refusals).toBeGreaterThan(0)
    expect(answer?.records).toEqual([{ type: 'ipfs', value: `ipfs://${CID}` }])
    // A window is read once: the repeats are the few windows within 64 blocks of the head, which may still change.
    const asks = provider.asked.logs.map((filter) => JSON.stringify([filter.address, filter.topics, filter.fromBlock, filter.toBlock]))
    expect(asks.length - new Set(asks).size).toBeLessThanOrEqual(2 * refusals + 4)
  })
})
