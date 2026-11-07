import { describe, expect, it } from 'vitest'
import { decodeSwarmPublish, feedUpdatePayload, uploadPayload } from '../decoders/swarm-publish.js'

const BATCH = 'ab'.repeat(32)
const REFERENCE = 'cd'.repeat(32)
const OWNER = '19e7e376e7c213b7e7e7e46cc70a5dd086daff2a'
const DAY = 86_400
const text = (value: string): Uint8Array => new TextEncoder().encode(value)

describe('the swarm-publish decoder', () => {
  it('says what an upload sends, under which batch, how much room it takes and how long the batch lasts', () => {
    const facts = decodeSwarmPublish(uploadPayload({ batchId: BATCH, bytes: 1_200_000, roomBytes: 40_000_000, secondsLeft: 41 * DAY }))
    expect(facts).toBe('Upload 1.2 MB to Swarm under batch abababab...abab, which has 40.0 MB of room and 41 days left')
  })

  it('says a batch that never runs out has no end, and one with under a day left so', () => {
    expect(decodeSwarmPublish(uploadPayload({ batchId: BATCH, bytes: 5, roomBytes: 5, secondsLeft: -1 }))).toContain('no end in sight')
    expect(decodeSwarmPublish(uploadPayload({ batchId: BATCH, bytes: 5, roomBytes: 5, secondsLeft: 3600 }))).toContain('less than a day left')
    expect(decodeSwarmPublish(uploadPayload({ batchId: BATCH, bytes: 5, roomBytes: 5, secondsLeft: DAY }))).toContain('1 day left')
  })

  it('says which address a feed update points at which reference', () => {
    expect(decodeSwarmPublish(feedUpdatePayload(OWNER, REFERENCE))).toBe('Point the feed of 0x19e7e3...daff2a at cdcdcdcd...cdcd on Swarm')
  })

  it('says a feed is made under the label a site chose', () => {
    expect(decodeSwarmPublish(Uint8Array.from([3, ...text('site')]))).toBe('Make a feed named "site" for this site on Swarm')
  })

  it('refuses a payload it does not understand, a label it cannot show and anything of the wrong length', () => {
    expect(decodeSwarmPublish(Uint8Array.from([9]))).toBeNull()
    expect(decodeSwarmPublish(new Uint8Array())).toBeNull()
    expect(decodeSwarmPublish(uploadPayload({ batchId: BATCH, bytes: 5, roomBytes: 5, secondsLeft: 1 }).subarray(0, 40))).toBeNull()
    expect(decodeSwarmPublish(feedUpdatePayload(OWNER, REFERENCE).subarray(0, 52))).toBeNull()
    expect(decodeSwarmPublish(Uint8Array.from([3]))).toBeNull()
    expect(decodeSwarmPublish(Uint8Array.from([3, ...text('bad\nlabel')]))).toBeNull()
    expect(decodeSwarmPublish(Uint8Array.from([3, ...text('x'.repeat(65))]))).toBeNull()
  })

  it('refuses a batch id or reference that is not hex when it builds the payload', () => {
    expect(() => uploadPayload({ batchId: 'zz'.repeat(32), bytes: 1, roomBytes: 1, secondsLeft: 1 })).toThrow(RangeError)
    expect(() => feedUpdatePayload(OWNER, 'cd'.repeat(31))).toThrow(RangeError)
  })
})
