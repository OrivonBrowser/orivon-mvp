import { describe, expect, it } from 'vitest'
import type { ContentAddress } from '../../broker/policy/pin.js'
import type { Fetch } from '../fetch/bundle.js'
import { createLoader } from '../index.js'
import type { LoadContext } from '../index.js'
import { MANIFEST_URL, ORIGIN, PUBLIC_RESOLVER, manifestJson, memoryStorage, stubFetch, utf8 } from './test-helpers.js'
import type { MemoryStorage } from './test-helpers.js'

// An installed app at a name a name resolver answered: the pin holds that resolver's word and the registry id of its row, and a changed content address under it is
// an offer or a refusal at load as it is under a node's pin, never an install the person was not asked about.

const NO_GRANTS: LoadContext = { grantedPatterns: {}, versionFloor: '0.0.0', acknowledgedRollbackVersion: undefined }
const CID = 'bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi'
const NEXT_CID = 'bafybeifnx3u22ngv4ygpnj32qkwzrpgizw4i7e3swp4v6am5piiih3ude4'
const RESOLVER = { row: 'https://names.example#names', provider: 'Names', proven: false, provedBy: ['nabc'] } as const
const CONTENT: ContentAddress = { identity: `cid:${CID}`, type: 'ipfs', via: 'content', block: 20_000_000, pointersVerified: false, resolver: RESOLVER }

function site (html: string, manifest: Record<string, unknown> = {}): { fetch: Fetch, requests: string[] } {
  const inner = stubFetch({ [MANIFEST_URL]: { body: utf8(manifestJson(manifest)) }, [`${ORIGIN}/index.html`]: { body: utf8(html) } })
  const requests: string[] = []
  return { requests, fetch: async (url, pinned, signal, headers) => { requests.push(url); return await inner(url, pinned, signal, headers) } }
}

const loaderOver = (storage: MemoryStorage, fetch: Fetch, address: () => ContentAddress): ReturnType<typeof createLoader> =>
  createLoader({ fetch, storage, now: () => 1_700_000_000_000, resolve: PUBLIC_RESOLVER, updateCheckIntervalMs: 3_600_000, contentAddress: async () => address() })

async function installedV1 (storage: MemoryStorage): Promise<void> {
  expect((await loaderOver(storage, site('<!doctype html>v1').fetch, () => CONTENT).load(ORIGIN, NO_GRANTS)).outcome).toBe('installed')
}

describe('createLoader: an installed app whose pin holds a name resolver\'s answer', () => {
  it('keeps the resolver\'s word on the pin, and the pin it installed under', async () => {
    const storage = memoryStorage()
    await installedV1(storage)
    expect((await loaderOver(storage, site('<!doctype html>v1').fetch, () => CONTENT).pinFor(ORIGIN))?.content).toEqual(CONTENT)
  })

  it('offers the update for a changed content address, downloads no bundle and leaves the pin as it was', async () => {
    const storage = memoryStorage()
    await installedV1(storage)
    const next = site('<!doctype html>v2', { version: '1.0.1' })
    const result = await loaderOver(storage, next.fetch, () => ({ ...CONTENT, identity: `cid:${NEXT_CID}` })).load(ORIGIN, NO_GRANTS)
    expect(result).toMatchObject({ outcome: 'update-available', fromCid: CID, toCid: NEXT_CID, pointersVerified: false, resolver: { row: 'https://names.example#names', provider: 'Names', proven: false, provedBy: ['nabc'] }, manifest: { version: '1.0.1' } })
    expect(next.requests).toEqual([MANIFEST_URL])
    expect((await loaderOver(storage, next.fetch, () => CONTENT).pinFor(ORIGIN))?.content).toEqual(CONTENT)
  })

  it('refuses a moved name whose new manifest is not valid, leaving the pin', async () => {
    const storage = memoryStorage()
    await installedV1(storage)
    const broken = stubFetch({ [MANIFEST_URL]: { body: utf8('{"orivonApiVersion":1}') } })
    const result = await loaderOver(storage, broken, () => ({ ...CONTENT, identity: `cid:${NEXT_CID}` })).load(ORIGIN, NO_GRANTS)
    expect(result.outcome).toBe('rejected')
    expect((await loaderOver(storage, broken, () => CONTENT).pinFor(ORIGIN))?.content).toEqual(CONTENT)
  })

  it('moves the pin silently, with the new answer, when the same files are republished under a new root', async () => {
    const storage = memoryStorage()
    await installedV1(storage)
    const moved: ContentAddress = { ...CONTENT, identity: `cid:${NEXT_CID}`, block: 20_000_100, resolver: { row: 'https://other.example#names', provider: 'Names', proven: false, provedBy: ['ndef'] } }
    const same = site('<!doctype html>v1')
    expect((await loaderOver(storage, same.fetch, () => moved).load(ORIGIN, NO_GRANTS)).outcome).toBe('installed')
    expect((await loaderOver(storage, same.fetch, () => moved).pinFor(ORIGIN))?.content).toEqual(moved)
  })
})
