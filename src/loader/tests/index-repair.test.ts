import { describe, expect, it } from 'vitest'
import type { ContentAddress } from '../../broker/policy/pin.js'
import type { Fetch } from '../fetch/bundle.js'
import { createLoader } from '../index.js'
import type { LoadContext } from '../index.js'
import { MANIFEST_URL, ORIGIN, PUBLIC_RESOLVER, manifestJson, memoryStorage, stubFetch, utf8 } from './test-helpers.js'
import type { MemoryStorage } from './test-helpers.js'

// A pinned app whose files no longer match its pin (marked for a full check) is fetched again at its next visit.

const NO_GRANTS: LoadContext = { grantedPatterns: {}, versionFloor: '0.0.0', acknowledgedRollbackVersion: undefined }
/** What a start that could not serve the app leaves: grants saved on disk, none of them live. */
const SAVED_GRANTS: LoadContext = { grantedPatterns: {}, versionFloor: '1.0.0', acknowledgedRollbackVersion: undefined, hasPersistedGrants: true }
const CONTENT: ContentAddress = { identity: 'cid:bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi', type: 'ipfs', via: 'content', block: 20_000_000, pointersVerified: true }
const MANIFEST = manifestJson({ capabilities: { net: { tcp: { connect: ['api.example.com:443'] } } } })
const HTML = '<!doctype html>v1'

function counting (html = HTML): { fetch: Fetch, seen: string[] } {
  const inner = stubFetch({ [MANIFEST_URL]: { body: utf8(MANIFEST) }, [`${ORIGIN}/index.html`]: { body: utf8(html) } })
  const seen: string[] = []
  return { seen, fetch: async (url, pinned, signal, headers) => { seen.push(url); return await inner(url, pinned, signal, headers) } }
}

function loader (storage: MemoryStorage, fetch: Fetch, content: ContentAddress | undefined): ReturnType<typeof createLoader> {
  return createLoader({ fetch, storage, now: () => 1_700_000_000_000, resolve: PUBLIC_RESOLVER, updateCheckIntervalMs: 3_600_000, contentAddress: async () => content })
}

async function damagedInstall (content: ContentAddress | undefined): Promise<MemoryStorage> {
  const storage = memoryStorage()
  expect((await loader(storage, counting().fetch, content).load(ORIGIN, NO_GRANTS)).outcome).toBe('installed')
  await storage.writeAsset(ORIGIN, '/index.html', utf8('damaged'))
  await storage.writeFullCheckMark(ORIGIN, true)
  await storage.writeUpdateCheck(ORIGIN, undefined)
  return storage
}

const onDisk = async (storage: MemoryStorage): Promise<string> => new TextDecoder().decode(await storage.readAsset(ORIGIN, '/index.html'))

describe('a pinned app whose files are marked as damaged', () => {
  for (const [name, content] of [['a name', CONTENT], ['an ordinary site', undefined]] as const) {
    it(`is fetched again from ${name} and rewritten, with no question`, async () => {
      const storage = await damagedInstall(content)
      const { fetch } = counting()
      const result = await loader(storage, fetch, content).load(ORIGIN, SAVED_GRANTS)
      expect(result.outcome).toBe('installed')
      expect(await onDisk(storage)).toBe(HTML)
    })
  }

  it('is put back with no word of a changed integration when the damaged file is its manifest', async () => {
    const storage = await damagedInstall(undefined)
    await storage.writeAsset(ORIGIN, '/.well-known/orivon.json', utf8('damaged'))
    const result = await loader(storage, counting().fetch, undefined).load(ORIGIN, SAVED_GRANTS)
    expect(result.outcome).toBe('installed')
    expect(result).not.toHaveProperty('integrationsChanged')
  })

  it('is still asked about when what is fetched is not the pinned bundle', async () => {
    const storage = await damagedInstall(undefined)
    const result = await loader(storage, counting('<!doctype html>other').fetch, undefined).load(ORIGIN, SAVED_GRANTS)
    expect(result.outcome).toBe('needs-reconsent')
  })

  it('asks for nothing while the mark is not set', async () => {
    const storage = await damagedInstall(CONTENT)
    await storage.writeFullCheckMark(ORIGIN, false)
    const { fetch, seen } = counting()
    expect((await loader(storage, fetch, CONTENT).load(ORIGIN, SAVED_GRANTS)).outcome).toBe('up-to-date')
    expect(seen).toEqual([])
  })
})
