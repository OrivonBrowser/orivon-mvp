import { describe, expect, it } from 'vitest'
import { censusEntryOf, mergedLogs, readCensus, CENSUS_FORMAT } from '../census.js'
import type { NameEntry } from '../census.js'
import { addressTopic, evaluateFreshness, idTopic, nameLogsOf } from '../freshness.js'
import type { LogLike, NameLogs, NameReads } from '../freshness.js'
import { ZERO_ADDRESS, ZERO_WORD, hashOf } from '../hex.js'
import { resolveOg } from '../lookup.js'
import { keyOf } from '../name.js'
import { IMPLEMENTATION, LAUNCHERS, PROXY, TOPICS, UPGRADES, WRAPPER } from '../pins.js'
import { createSession } from '../tail.js'
import { fakeChain } from './world.js'
import type { World, WorldLog } from './world.js'

// A name registered through a launcher: the launcher writes the record and hands the wrapped name to its caller in one transaction, so
// the write is before the holder's transfer. Each refusal below is the accepted case with one condition of the rule taken away.

const HOLDER = '0xA1A1a1a1A1A1A1A1A1a1a1a1a1a1A1A1a1A1a1a1'
const OTHER = '0xB2B2b2b2B2B2B2B2B2b2b2b2b2b2B2B2b2B2b2b2'
const LAUNCHER = LAUNCHERS[0] as string
const VALUE = 'ipns://k51qzi5uqu5dgtwmsgn9hnlo4oj2zkg6dealewvsaq9h9gwd454si59i0vpl0s'
const KEY = keyOf('launchedname')
const TX = `0x${'ab'.repeat(32)}`
const OTHER_TX = `0x${'cd'.repeat(32)}`
const BLOCK = 26_499_000

const reads: NameReads = { registryOwner: WRAPPER, nameToId: 7n, idToName: KEY, ownerOf: HOLDER, controller: ZERO_ADDRESS, registryContent: ZERO_WORD, values: { 'content.ipfs': VALUE } }

const written = (overrides: Partial<LogLike> = {}): LogLike => ({ blockNumber: BLOCK, logIndex: 1, transactionHash: TX, topics: [TOPICS.setTextRecord, KEY, hashOf('content.ipfs'), hashOf(VALUE)], ...overrides })
const moved = (from: string, to: string, overrides: Partial<LogLike> = {}): LogLike => ({ blockNumber: BLOCK, logIndex: 5, transactionHash: TX, topics: [TOPICS.transfer, addressTopic(from), addressTopic(to), idTopic(7n)], ...overrides })
const launch = moved(LAUNCHER, HOLDER)

const verdictOf = (found: LogLike[], transfers: LogLike[], now: NameReads = reads): ReturnType<typeof evaluateFreshness>['keys'][string] | undefined =>
  evaluateFreshness(KEY, now, nameLogsOf(found, transfers)).keys['content.ipfs']
const REFUSED = { counts: false, reason: 'set-before-the-last-holder-change' }

describe('a record a launcher wrote while registering the name for its holder', () => {
  it('counts, though it was written before the transfer to the holder', () => {
    expect(verdictOf([written()], [moved(ZERO_ADDRESS, LAUNCHER, { logIndex: 3 }), launch])).toMatchObject({ counts: true, reason: 'passes', value: VALUE })
  })

  it('counts whatever the case the node spells the transaction hash in', () => {
    expect(verdictOf([written({ transactionHash: `0x${'AB'.repeat(32)}` })], [launch])).toMatchObject({ counts: true })
  })

  it('is refused when the transfer is from an account or contract that is not a launcher', () => {
    expect(verdictOf([written()], [moved(OTHER, HOLDER)])).toMatchObject(REFUSED)
  })

  it('is refused when it was written in another transaction of the same block', () => {
    expect(verdictOf([written({ transactionHash: OTHER_TX })], [launch])).toMatchObject(REFUSED)
  })

  it('is refused for a key the launcher does not write, left there by another call of the same transaction', () => {
    const swarm = 'ab'.repeat(32)
    const now = { ...reads, values: { ...reads.values, 'content.bzz': swarm } }
    const other = written({ logIndex: 0, topics: [TOPICS.setTextRecord, KEY, hashOf('content.bzz'), hashOf(swarm)] })
    const found = nameLogsOf([other, written()], [launch])
    expect(evaluateFreshness(KEY, now, found)).toMatchObject({ records: ['content.ipfs'], keys: { 'content.bzz': REFUSED } })
    expect(censusEntryOf(KEY, now, found)?.launch?.keys).toEqual(['content.ipfs'])
  })

  it('is refused when the two logs name one transaction but two blocks', () => {
    expect(verdictOf([written({ blockNumber: BLOCK - 1 })], [launch])).toMatchObject(REFUSED)
  })

  it.each([['no', undefined], ['an empty', ''], ['the word of a missing', 'undefined']])('is refused when both logs have %s transaction hash', (_what, transactionHash) => {
    const without = (log: LogLike): LogLike => {
      const { transactionHash: _hash, ...rest } = log
      return transactionHash === undefined ? rest : { ...rest, transactionHash }
    }
    expect(verdictOf([without(written())], [without(launch)])).toMatchObject(REFUSED)
  })

  it('is refused once the holder passes the name on, whoever holds it then', () => {
    const later = moved(HOLDER, OTHER, { blockNumber: BLOCK + 10, transactionHash: OTHER_TX })
    expect(verdictOf([written()], [launch, later], { ...reads, ownerOf: OTHER })).toMatchObject(REFUSED)
    // The name comes back: the latest transfer to the holder is no launcher's.
    const back = moved(OTHER, HOLDER, { blockNumber: BLOCK + 20, transactionHash: OTHER_TX })
    expect(verdictOf([written()], [launch, later, back])).toMatchObject(REFUSED)
  })

  it('is refused when a later transfer went to somebody else, though the contracts still name the holder', () => {
    expect(verdictOf([written()], [launch, moved(HOLDER, OTHER, { blockNumber: BLOCK + 10, transactionHash: OTHER_TX })])).toMatchObject(REFUSED)
  })

  it('is refused when the latest write of the key is another one, made outside the launch', () => {
    const earlier = written({ blockNumber: BLOCK - 100, transactionHash: OTHER_TX })
    expect(verdictOf([earlier], [launch])).toMatchObject(REFUSED)
    expect(verdictOf([written({ topics: [TOPICS.setTextRecord, KEY, hashOf('content.ipfs'), hashOf('ipfs://another')] })], [launch])).toMatchObject({ reason: 'latest-log-carries-another-value' })
  })

  it('counts when the launch cleared an earlier controller first, in its own transaction', () => {
    const cleared: LogLike = { blockNumber: BLOCK, logIndex: 0, transactionHash: TX, topics: [TOPICS.newController, KEY, ZERO_WORD] }
    expect(verdictOf([cleared, written()], [launch])).toMatchObject({ counts: true })
  })

  it('is refused under a controller that is not the holder, or one named after the write', () => {
    expect(verdictOf([written()], [launch], { ...reads, controller: OTHER })).toMatchObject({ reason: 'controller-is-not-the-holder' })
    const controlled: LogLike = { blockNumber: BLOCK, logIndex: 2, topics: [TOPICS.newController, KEY, ZERO_WORD] }
    expect(verdictOf([written(), controlled], [launch])).toMatchObject({ reason: 'set-before-the-last-NewController' })
  })
})

const tailOf = (found: LogLike[] = [], transfers: LogLike[] = []): NameLogs => nameLogsOf(found, transfers)
const entry = (): NameEntry => censusEntryOf(KEY, reads, nameLogsOf([written()], [launch])) as NameEntry
const fromCensus = (of: NameEntry, tail: NameLogs = tailOf(), now: NameReads = reads): ReturnType<typeof evaluateFreshness> =>
  evaluateFreshness(KEY, now, mergedLogs({ key: KEY, reads: now, entry: of, checkpoint: BLOCK + 1_000, tail }))

describe('a launched name in the census', () => {
  it('keeps the launch in its entry, and counts from the entry alone once the census has been through JSON', () => {
    const cut = entry()
    expect(cut.launch).toEqual({ from: LAUNCHER.toLowerCase(), transactionHash: TX, keys: ['content.ipfs'] })
    expect(cut.keys['content.ipfs']).toMatchObject({ counts: true })
    const census = readCensus(JSON.parse(JSON.stringify({ format: CENSUS_FORMAT, block: BLOCK + 1_000, blockHash: ZERO_WORD, implementation: IMPLEMENTATION, upgrades: UPGRADES, names: { launchedname: cut }, wrapped: {}, children: {} })))
    expect(fromCensus(census.names['launchedname'] as NameEntry).records).toEqual(['content.ipfs'])
  })

  it('reads an entry with no launch as before: its write before the transfer does not count', () => {
    const { launch: _launch, ...older } = entry()
    expect(fromCensus(older).records).toEqual([])
  })

  it('keeps no launch for a name whose writes were made outside it, or whose transfer is no launcher', () => {
    expect(censusEntryOf(KEY, reads, nameLogsOf([written({ transactionHash: OTHER_TX })], [launch]))).not.toHaveProperty('launch')
    expect(censusEntryOf(KEY, reads, nameLogsOf([written()], [moved(OTHER, HOLDER)]))).not.toHaveProperty('launch')
  })

  it('checks the entry against the pinned launchers again', () => {
    const cut = entry()
    expect(fromCensus({ ...cut, launch: { ...(cut.launch as NonNullable<NameEntry['launch']>), from: OTHER } }).records).toEqual([])
  })

  it('drops the record when the tail shows the name passing on and coming back', () => {
    const later = { blockNumber: BLOCK + 2_000, transactionHash: OTHER_TX }
    expect(fromCensus(entry(), tailOf([], [moved(HOLDER, OTHER, later), moved(OTHER, HOLDER, { ...later, logIndex: 6 })])).records).toEqual([])
  })
})

describe('a name launched after the census', () => {
  it('opens from the logs the node returns', async () => {
    const log = (address: string, one: LogLike): WorldLog => ({ address, blockNumber: one.blockNumber, logIndex: one.logIndex, topics: [...one.topics], transactionHash: one.transactionHash ?? '' })
    const world: World = {
      head: BLOCK + 500,
      names: { launchedname: { registryOwner: WRAPPER, nameToId: '7', idToName: KEY, ownerOf: HOLDER, controller: ZERO_ADDRESS, values: { 'content.ipfs': VALUE } } },
      logs: [log(PROXY, written()), log(WRAPPER, launch)],
      implementation: IMPLEMENTATION
    }
    const census = { format: CENSUS_FORMAT, block: BLOCK - 1_000, blockHash: ZERO_WORD, implementation: IMPLEMENTATION, upgrades: [...UPGRADES], names: {}, wrapped: {}, children: {} }
    expect(await resolveOg(fakeChain(world).chain, 'launchedname', { session: createSession(), census })).toHaveLength(1)
  })
})
