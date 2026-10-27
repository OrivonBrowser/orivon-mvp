// A pinned manifest is read again at every start and at every update, by a build that may be stricter than the
// one that pinned it. Reading it must not lose it: the update decision needs its limits, and a manifest that
// cannot be read at all must never look like one that changed nothing.

import { describe, expect, it } from 'vitest'
import { bundleTree } from '../../broker/policy/bundle-hash.js'
import { fromBundleTree, parsePinRecord } from '../../broker/policy/pin.js'
import { createLoader } from '../index.js'
import type { LoadContext } from '../index.js'
import { parsePending } from '../pending-consent.js'
import { resolveVerifiedBundle } from '../serve/serve.js'
import { pinnedManifest } from '../update-route.js'
import { MANIFEST_URL, ORIGIN, PUBLIC_RESOLVER, manifestJson, memoryStorage, stubFetch, utf8 } from './test-helpers.js'
import type { MemoryStorage } from './test-helpers.js'

const NO_GRANTS: LoadContext = { grantedPatterns: {}, versionFloor: '0.0.0', acknowledgedRollbackVersion: undefined }
/** The person said yes to storage: its quota is a limit no pattern carries, so only the manifest it was pinned with can show it grew. */
const GRANTED_FS: LoadContext = { grantedPatterns: { fs: [] }, versionFloor: '1.0.0', acknowledgedRollbackVersion: undefined }
const MIB = 1024 * 1024

/** What an earlier build wrote: it ignored `widgets`, `integrations` and `standards` it did not understand, so these manifests were pinned. */
const OLDER_BUILD_FIELDS: readonly [string, Record<string, unknown>][] = [
  ['an empty widgets list', { widgets: [] }],
  ['an empty integrations list', { integrations: [] }],
  ['a standards field that is not a list', { standards: 'IPFS_0_1' }],
  ['a search integration over http', { integrations: [{ type: 'search', id: 'engine', name: 'Engine', url: 'http://search.example/?q=%s' }] }]
]

async function pinnedByEarlierBuild (storage: MemoryStorage, fields: Record<string, unknown>): Promise<void> {
  const entries = [
    { path: '/.well-known/orivon.json', content: utf8(manifestJson({ capabilities: { fs: { quotaBytes: MIB } }, ...fields })) },
    { path: '/index.html', content: utf8('<!doctype html>v1') }
  ]
  const tree = await bundleTree(entries)
  for (const entry of entries) await storage.writeAsset(ORIGIN, entry.path, entry.content)
  await storage.writePin(ORIGIN, fromBundleTree(ORIGIN, tree.root, tree.assets, '1.0.0', 0))
}

function offered (capabilities: Record<string, unknown>, page = '<!doctype html>v2') {
  return stubFetch({ [MANIFEST_URL]: { body: utf8(manifestJson({ version: '1.0.1', capabilities })) }, [`${ORIGIN}/index.html`]: { body: utf8(page) } })
}

describe('a pinned manifest that this build would refuse to install', () => {
  it.each(OLDER_BUILD_FIELDS)('is still read back, and still served, with %s', async (_label, fields) => {
    const storage = memoryStorage()
    await pinnedByEarlierBuild(storage, fields)
    const resolved = await resolveVerifiedBundle(storage, ORIGIN)
    expect(resolved.ok).toBe(true)
    expect(resolved.ok && resolved.manifest.capabilities.fs?.quotaBytes).toBe(MIB)
    expect((await pinnedManifest(storage, ORIGIN, parsePinRecord(await storage.readPin(ORIGIN))))?.capabilities.fs?.quotaBytes).toBe(MIB)
  })

  it.each(OLDER_BUILD_FIELDS)('is restored from a recorded consent with %s', (_label, fields) => {
    const manifestBytes = Buffer.from(manifestJson(fields)).toString('base64')
    expect(parsePending({ origin: ORIGIN, manifestBytes, consentedAt: 1 })).toBeDefined()
  })

  it.each(OLDER_BUILD_FIELDS)('still lets an update that raises the quota ask a capability question: %s', async (_label, fields) => {
    const storage = memoryStorage()
    await pinnedByEarlierBuild(storage, fields)
    const result = await createLoader({ fetch: offered({ fs: { quotaBytes: 100 * 1024 * MIB } }), storage, now: () => 0, resolve: PUBLIC_RESOLVER }).load(ORIGIN, GRANTED_FS)
    expect(result.outcome).toBe('needs-capability-prompt')
  })

  it('does not ask a capability question for an update that keeps the limits', async () => {
    const storage = memoryStorage()
    await pinnedByEarlierBuild(storage, { widgets: [] })
    const result = await createLoader({ fetch: offered({ fs: { quotaBytes: MIB } }), storage, now: () => 0, resolve: PUBLIC_RESOLVER }).load(ORIGIN, GRANTED_FS)
    expect(result.outcome).toBe('needs-reconsent')
  })
})

describe('a pinned manifest that cannot be read back at all', () => {
  async function unreadablePin (): Promise<MemoryStorage> {
    const storage = memoryStorage()
    await pinnedByEarlierBuild(storage, {})
    await storage.writeAsset(ORIGIN, '/.well-known/orivon.json', utf8('{"changed":"after it was pinned"}'))
    return storage
  }

  it('is not read as an update that changed nothing: the integration facts say they could not be compared', async () => {
    const result = await createLoader({ fetch: offered({ fs: { quotaBytes: MIB } }), storage: await unreadablePin(), now: () => 0, resolve: PUBLIC_RESOLVER }).load(ORIGIN, GRANTED_FS)
    expect(result).toMatchObject({ integrationsChanged: { added: [], widened: [], hashChanged: [], unreadable: true } })
  })

  it('asks a capability question for a changed bundle, because the limits it had cannot be compared', async () => {
    const result = await createLoader({ fetch: offered({ fs: { quotaBytes: 100 * 1024 * MIB } }), storage: await unreadablePin(), now: () => 0, resolve: PUBLIC_RESOLVER }).load(ORIGIN, GRANTED_FS)
    expect(result.outcome).toBe('needs-capability-prompt')
  })

  it('leaves an unchanged bundle alone: nothing in it could have grown', async () => {
    const storage = await unreadablePin()
    const same = stubFetch({ [MANIFEST_URL]: { body: utf8(manifestJson({ capabilities: { fs: { quotaBytes: MIB } } })) }, [`${ORIGIN}/index.html`]: { body: utf8('<!doctype html>v1') } })
    const result = await createLoader({ fetch: same, storage, now: () => 0, resolve: PUBLIC_RESOLVER }).load(ORIGIN, GRANTED_FS)
    expect(result.outcome).toBe('installed')
  })

  it('carries no such claim on a first install, or when the manifest was readable', async () => {
    const storage = memoryStorage()
    const first = await createLoader({ fetch: offered({}), storage, now: () => 0, resolve: PUBLIC_RESOLVER }).load(ORIGIN, NO_GRANTS)
    expect('integrationsChanged' in first).toBe(false)
    const again = await createLoader({ fetch: offered({}), storage, now: () => 0, resolve: PUBLIC_RESOLVER }).load(ORIGIN, NO_GRANTS)
    expect('integrationsChanged' in again).toBe(false)
  })
})
