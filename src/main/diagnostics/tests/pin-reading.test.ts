// What a report says of the pins of the installed apps: two counts by the word the content address gives a pin, and never an origin, an address, a content id or a version.
import { describe, expect, it } from 'vitest'
import { identityOfCid } from '../../../broker/policy/pin.js'
import type { ContentAddress } from '../../../broker/policy/pin.js'
import { pinCountsOf, pinCountsStated, readPinCounts } from '../pin-reading.js'

const content = (followed: boolean, cid = 'bafyexample'): ContentAddress => ({ identity: identityOfCid(cid), type: 'ipfs', via: 'content', pointersVerified: true, ...(followed ? { followed: true as const } : {}) })

describe('the pins of the installed apps, counted for a report', () => {
  it('counts a followed pin and a fixed pin apart, and a pin with no content address as neither', () => {
    expect(pinCountsOf([{ content: content(true) }, { content: content(true, 'bafyother') }, { content: content(false) }, {}, null, undefined])).toEqual({ followed: 2, fixed: 1 })
    expect(pinCountsOf([])).toEqual({ followed: 0, fixed: 0 })
  })

  it('reads each installed app\'s pin through the loader\'s reader, and leaves out one that cannot be read', async () => {
    const pins: Record<string, { content?: ContentAddress } | null> = { 'https://a.example': { content: content(true) }, 'https://b.example': { content: content(false) }, 'https://c.example': null }
    const counts = await readPinCounts(() => ['https://a.example', 'https://b.example', 'https://c.example', 'https://broken.example'], async (origin) => {
      if (origin === 'https://broken.example') throw new Error('a pin that cannot be read')
      return pins[origin] ?? null
    })
    expect(counts).toEqual({ followed: 1, fixed: 1 })
  })

  it('is nothing when the loader is not there or the origins cannot be listed, never an error', async () => {
    expect(await readPinCounts(() => ['https://a.example'], undefined)).toEqual({ followed: 0, fixed: 0 })
    expect(await readPinCounts(() => { throw new Error('the broker is not up') }, async () => null)).toEqual({ followed: 0, fixed: 0 })
  })

  it('states two whole counts and nothing a wider reading holds: no origin, address or content id', async () => {
    const counts = await readPinCounts(() => ['https://private.example'], async () => ({ content: content(true, 'bafyprivatecontent') }))
    expect(JSON.stringify(counts)).not.toMatch(/private|bafy/)
    expect(Object.keys(counts)).toEqual(['followed', 'fixed'])
    const stated = pinCountsStated({ ...counts, origin: 'https://private.example', fixed: Number.NaN } as never)
    expect(stated).toEqual({ followed: 1, fixed: 0 })
    expect(Object.keys(stated)).toEqual(['followed', 'fixed'])
    expect(pinCountsStated(undefined)).toEqual({ followed: 0, fixed: 0 })
  })
})
