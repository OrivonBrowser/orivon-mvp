// What a report says of the pins of the installed apps: two counts by the word the content address gives a pin and how many apps it left unread, and never an origin, an address, a content id or a version.
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { fromBundleTree, identityOfCid, parsePinRecord } from '../../../broker/policy/pin.js'
import type { ContentAddress } from '../../../broker/policy/pin.js'
import { nodeLoaderStorage } from '../../../loader/cache/node-storage.js'
import { MAX_PINS_READ, pinCountsOf, pinCountsStated, readInstalledPinCounts, readPinCounts } from '../pin-reading.js'

const content = (followed: boolean, cid = 'bafyexample'): ContentAddress => ({ identity: identityOfCid(cid), type: 'ipfs', via: 'content', pointersVerified: true, ...(followed ? { followed: true as const } : {}) })

describe('the pins of the installed apps, counted for a report', () => {
  it('counts a followed pin and a fixed pin apart, and a pin with no content address as neither', () => {
    expect(pinCountsOf([{ content: content(true) }, { content: content(true, 'bafyother') }, { content: content(false) }, {}, null, undefined])).toEqual({ followed: 2, fixed: 1, unread: 0 })
    expect(pinCountsOf([])).toEqual({ followed: 0, fixed: 0, unread: 0 })
  })

  it('reads each installed app\'s pin through the loader\'s reader, and leaves out one that cannot be read', async () => {
    const pins: Record<string, { content?: ContentAddress } | null> = { 'https://a.example': { content: content(true) }, 'https://b.example': { content: content(false) }, 'https://c.example': null }
    const counts = await readPinCounts(async () => ['https://a.example', 'https://b.example', 'https://c.example', 'https://broken.example'], async (origin) => {
      if (origin === 'https://broken.example') throw new Error('a pin that cannot be read')
      return pins[origin] ?? null
    })
    expect(counts).toEqual({ followed: 1, fixed: 1, unread: 0 })
  })

  it('is nothing when the loader is not there or the origins cannot be listed, never an error', async () => {
    expect(await readPinCounts(async () => ['https://a.example'], undefined)).toEqual({ followed: 0, fixed: 0, unread: 0 })
    expect(await readPinCounts(async () => { throw new Error('the apps folder is not there') }, async () => null)).toEqual({ followed: 0, fixed: 0, unread: 0 })
  })

  it('states two whole counts and nothing a wider reading holds: no origin, address or content id', async () => {
    const counts = await readPinCounts(async () => ['https://private.example'], async () => ({ content: content(true, 'bafyprivatecontent') }))
    expect(JSON.stringify(counts)).not.toMatch(/private|bafy/)
    expect(Object.keys(counts)).toEqual(['followed', 'fixed', 'unread'])
    const stated = pinCountsStated({ ...counts, origin: 'https://private.example', fixed: Number.NaN, unread: -1 } as never)
    expect(stated).toEqual({ followed: 1, fixed: 0, unread: 0 })
    expect(Object.keys(stated)).toEqual(['followed', 'fixed', 'unread'])
    expect(pinCountsStated(undefined)).toEqual({ followed: 0, fixed: 0, unread: 0 })
  })

  it('reads the pins at most MAX_PINS_READ times and says how many installed apps it left unread', async () => {
    const origins = Array.from({ length: MAX_PINS_READ + 3 }, (_, at) => `https://app${at}.example`)
    const asked: string[] = []
    const counts = await readPinCounts(async () => origins, async (origin) => {
      asked.push(origin)
      return { content: content(true) }
    })
    expect(asked).toEqual(origins.slice(0, MAX_PINS_READ))
    expect(counts).toEqual({ followed: MAX_PINS_READ, fixed: 0, unread: 3 })
    const exactly = await readPinCounts(async () => origins.slice(0, MAX_PINS_READ), async () => ({ content: content(false) }))
    expect(exactly).toEqual({ followed: 0, fixed: MAX_PINS_READ, unread: 0 })
  })
})

describe('the apps a profile has installed, counted for a report', () => {
  const CID = 'bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi'
  const assets = [{ path: '/.well-known/orivon.json', leaf: 'sha256:' + 'c'.repeat(64) }, { path: '/index.html', leaf: 'sha256:' + 'b'.repeat(64) }]

  it('counts an installed app that holds no grant, the way the Apps page lists it, and not a folder that holds no pin', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'orivon-pin-reading-'))
    const storage = nodeLoaderStorage(userData)
    // Pinned and nothing else: no grant of any kind was ever written for these origins, as for a Web3site that asks for no capability.
    await storage.writePin('https://followed.example', fromBundleTree('https://followed.example', 'sha256:' + 'a'.repeat(64), assets, '1.0.0', 0, content(true, CID)))
    await storage.writePin('https://fixed.example', fromBundleTree('https://fixed.example', 'sha256:' + 'a'.repeat(64), assets, '1.0.0', 0, content(false, CID)))
    await storage.writePin('https://plain.example', fromBundleTree('https://plain.example', 'sha256:' + 'a'.repeat(64), assets, '1.0.0', 0))
    const counts = await readInstalledPinCounts(userData, async (origin) => parsePinRecord(await storage.readPin(origin)))
    expect(counts).toEqual({ followed: 1, fixed: 1, unread: 0 })
    expect(await readInstalledPinCounts(await mkdtemp(join(tmpdir(), 'orivon-pin-reading-')), async (origin) => parsePinRecord(await storage.readPin(origin)))).toEqual({ followed: 0, fixed: 0, unread: 0 })
  })
})
