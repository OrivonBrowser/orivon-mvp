import { describe, expect, it } from 'vitest'
import { bytesToHex, hexToBytes } from 'viem'
import { legacyUpdate, ownerOf, signFeedUpdate as encoderSign } from '../../../../../test/apps/swarm-gateway/encode.mjs'
import { feedUpdateAddress } from '../chunk.js'
import { followKept } from '../feed.js'
import type { FeedId, FeedIndexStore, KeptFeedUpdates, KeptUpdate } from '../feed.js'
import { feedOwnerOf, newFeedKey, nextUpdateIndex, signFeedUpdate, updateChunk, UPDATE_PAYLOAD_BYTES } from '../feed-update.js'

const KEY = hexToBytes(`0x${'11'.repeat(32)}`)
const TOPIC = 'ab'.repeat(32)
const REFERENCE = 'cd'.repeat(32)
const STAMP = 1_700_000_000
const OWNER = '19e7e376e7c213b7e7e7e46cc70a5dd086daff2a'

/** Update chunks pinned by hand: any change to the id, the payload or the signature's bytes is a new feed format. */
const VECTORS: ReadonlyArray<{ index: bigint, address: string, chunk: string }> = [
  {
    index: 0n,
    address: '0c1fedde895f6c33b22f88529d1f372f3ee15ef13a74d670a0aab8ed404493b1',
    chunk: '9adfcb2397e7c9c2f9c758b349a6d08c75bc64ba55a021b5cd109b16683b309a0d777f1c0faad5e6ffbb66305dda67111d7bad947d8e79c0b13d4fed1206fd61017d38fbd8c243bda67e80decfd526e9c06e6a53848af3d4da915986efef9d681c2800000000000000000000006553f100cdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd'
  },
  {
    index: 1n,
    address: '05025c7e09a044bee344c6ab7e6dd49166982bbb48787b3f95350090eb51ca97',
    chunk: '7985490d89531c56b1425a462083e9faa29d9363c114002b704c4009d745ce12315e128f060234267b42c5dd2a863ecd0285214bbaeed9f493c77a2402afd7ae5217b98528303e1e23c2e58a076406d4a0a6001c0534eacc8c107f293563f62c1b2800000000000000000000006553f100cdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd'
  },
  {
    index: 300n,
    address: '1f07454a36aa48e76698291cacfbe6a6b76d0f450005782ca760cfca69cf0d87',
    chunk: '7308f8a07f6d46f03eb0febc33e439fda5de69ea068e9093545680afff13bfea6a81250141f83320be10d81f97ea0f46c264c6a89f8fc39b2c8439d65f38597608833a7371ac175dcca41739321b7c833617f17dbabd09af960d1e87f6d711c31b2800000000000000000000006553f100cdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd'
  }
]

const FEED: FeedId = { owner: OWNER, topic: TOPIC }

function memoryStore (): FeedIndexStore {
  const saved = new Map<string, bigint>()
  return {
    highest: (owner, topic) => saved.get(`${owner}/${topic}`),
    record: (owner, topic, index) => { saved.set(`${owner}/${topic}`, index) }
  }
}

/** The kept-update store `feed.ts` reads, holding exactly one chunk. */
function keeping (index: bigint, chunk: Uint8Array): KeptFeedUpdates & { forgotten: number } {
  const kept: KeptUpdate = { index, chunk }
  const store = {
    forgotten: 0,
    recallUpdate: async () => kept,
    rememberUpdate: () => {},
    forgetUpdate: () => { store.forgotten += 1 }
  }
  return store
}

/** What the reader makes of `chunk` as update `index` of the feed: the reference it points at, or undefined when it refuses the chunk. */
async function readAs (chunk: Uint8Array, index: bigint): Promise<string | undefined> {
  return (await followKept(FEED, 'partition', keeping(index, chunk), memoryStore()))?.root
}

describe('a feed update the host signs', () => {
  it('is the chunk pinned for each vector, at the address the reader looks for it', () => {
    for (const vector of VECTORS) {
      const update = signFeedUpdate(KEY, TOPIC, vector.index, STAMP, REFERENCE)
      expect(update.owner).toBe(OWNER)
      expect(update.address).toBe(vector.address)
      expect(bytesToHex(update.chunk).slice(2)).toBe(vector.chunk)
      expect(update.address).toBe(feedUpdateAddress(OWNER, TOPIC, vector.index))
    }
  })

  it('is the chunk an independent encoder makes for other keys, indexes and references', async () => {
    for (const [seed, index, ref] of [[7, 0, 'a0'], [42, 5, '00'], [200, 4096, 'ff']] as const) {
      const privateKey = new Uint8Array(32).fill(seed)
      const reference = ref.repeat(32)
      const independent = await encoderSign({ privateKey: bytesToHex(privateKey), topic: TOPIC, index, wrapped: legacyUpdate(reference, BigInt(STAMP)) })
      const ours = signFeedUpdate(privateKey, TOPIC, BigInt(index), STAMP, reference)
      expect(ours.owner).toBe(ownerOf(bytesToHex(privateKey)))
      expect(bytesToHex(ours.chunk)).toBe(bytesToHex(independent.chunk))
    }
  })

  it('passes the reader\'s own check and names the reference it was given', async () => {
    for (const vector of VECTORS) {
      const update = signFeedUpdate(KEY, TOPIC, vector.index, STAMP, REFERENCE)
      expect(await readAs(update.chunk, vector.index)).toBe(REFERENCE)
    }
  })

  it('fails the reader\'s check when any one byte of the id, the payload or the signature changes', async () => {
    const update = signFeedUpdate(KEY, TOPIC, 0n, STAMP, REFERENCE)
    // Every region of the chunk: the id (0-31), the signature (32-96), the span (97-104), the timestamp (105-112) and the reference (113-144).
    for (const at of [0, 31, 32, 64, 95, 96, 97, 104, 105, 112, 113, 144]) {
      const changed = update.chunk.slice()
      changed[at] = (changed[at] as number) ^ 1
      expect(await readAs(changed, 0n), `byte ${String(at)}`).toBeUndefined()
    }
    expect(await readAs(update.chunk.subarray(0, update.chunk.length - 1), 0n)).toBeUndefined()
  })

  it('is refused by the reader at any other index than the one it was signed for', async () => {
    const update = signFeedUpdate(KEY, TOPIC, 3n, STAMP, REFERENCE)
    expect(await readAs(update.chunk, 3n)).toBe(REFERENCE)
    for (const other of [0n, 2n, 4n]) expect(await readAs(update.chunk, other)).toBeUndefined()
  })

  it('is refused by the reader when another key signed it under the owner\'s address', async () => {
    const stranger = signFeedUpdate(new Uint8Array(32).fill(9), TOPIC, 0n, STAMP, REFERENCE)
    expect(await readAs(stranger.chunk, 0n)).toBeUndefined()
  })

  it('refuses a malformed topic, reference, timestamp or index before it signs anything', () => {
    expect(() => signFeedUpdate(KEY, 'AB'.repeat(32), 0n, STAMP, REFERENCE)).toThrow(RangeError)
    expect(() => signFeedUpdate(KEY, TOPIC, 0n, STAMP, 'CD'.repeat(32))).toThrow(RangeError)
    expect(() => signFeedUpdate(KEY, TOPIC, 0n, STAMP, 'cd'.repeat(31))).toThrow(RangeError)
    expect(() => signFeedUpdate(KEY, TOPIC, -1n, STAMP, REFERENCE)).toThrow(RangeError)
    expect(() => signFeedUpdate(KEY, TOPIC, 2n ** 64n, STAMP, REFERENCE)).toThrow(RangeError)
    expect(() => signFeedUpdate(KEY, TOPIC, 0n, -1, REFERENCE)).toThrow(RangeError)
    expect(() => signFeedUpdate(KEY, TOPIC, 0n, 1.5, REFERENCE)).toThrow(RangeError)
  })

  it('carries a payload chunk of exactly the legacy update\'s shape', () => {
    const wrapped = updateChunk(STAMP, REFERENCE)
    expect(wrapped.length).toBe(8 + UPDATE_PAYLOAD_BYTES)
    expect(bytesToHex(wrapped.subarray(0, 8))).toBe('0x2800000000000000')
  })
})

describe('a feed key', () => {
  it('is 32 random bytes whose owner address is the one the vectors name', () => {
    const first = newFeedKey()
    expect(first).toHaveLength(32)
    expect(bytesToHex(newFeedKey())).not.toBe(bytesToHex(first))
    expect(feedOwnerOf(KEY)).toBe(OWNER)
  })
})

/** A feed with updates 0 to last-1 held by the network. */
const holding = (count: number): { exists: (index: bigint) => Promise<boolean>, asked: bigint[] } => {
  const asked: bigint[] = []
  return { asked, exists: async (index) => { asked.push(index); return index < BigInt(count) } }
}

describe('the index of the next update', () => {
  it('is 0 for a feed with no update, whatever the hint says it is not', async () => {
    expect(await nextUpdateIndex(holding(0).exists)).toBe(0n)
  })

  it('is found by probing when nothing is remembered', async () => {
    for (const count of [1, 2, 3, 7, 8, 9, 100, 1025]) expect(await nextUpdateIndex(holding(count).exists), String(count)).toBe(BigInt(count))
  })

  it('takes a hint only when the update before it is there and it is not', async () => {
    const network = holding(5)
    expect(await nextUpdateIndex(network.exists, 5n)).toBe(5n)
    expect(network.asked).toEqual([4n, 5n])
    expect(await nextUpdateIndex(holding(5).exists, 9n)).toBe(5n)
    expect(await nextUpdateIndex(holding(5).exists, 3n)).toBe(5n)
    expect(await nextUpdateIndex(holding(0).exists, 0n)).toBe(0n)
  })

  it('never writes past the end of a feed because a node said so', async () => {
    // Update 8 is out there but 3 to 7 are not: the hint of 9 follows a missing update, and the probe finds the end the reader would find.
    const gap = { exists: async (index: bigint): Promise<boolean> => index < 3n || index === 9n }
    expect(await nextUpdateIndex(gap.exists, 10n)).toBe(10n)
    expect(await nextUpdateIndex(gap.exists, 9n)).toBe(3n)
  })

  it('gives up with the failure when the network cannot say, and does not guess', async () => {
    const down = async (): Promise<boolean> => { throw new Error('the node did not answer') }
    await expect(nextUpdateIndex(down)).rejects.toThrow('the node did not answer')
    await expect(nextUpdateIndex(down, 4n)).rejects.toThrow('the node did not answer')
  })
})
