import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { MANIFEST_PATH } from '../../../broker/policy/canonical-path.js'
import { fromBundleTree } from '../../../broker/policy/pin.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { PackageRecord } from '../../integrations/package-names.js'
import { ORIGIN, OTHER_ORIGIN, builtIn, grantFor, installed, seeded } from '../../integrations/tests/support.js'
import { packageGuiOf, pinHolds } from '../package-gui-page.js'
import type { BundleHolds, PackageGuiPage } from '../package-gui-page.js'

const HASH = 'b'.repeat(64)
const NAME = 'example.site'
const node: Integration = { type: 'network-node', id: 'node', name: 'Seed node', codes: ['BTC_NET_0_1'], entry: 'node.html' }
const feed: Integration = { type: 'crypto', id: 'feed', name: 'Feed', codes: ['XMR_0_1'], entry: 'feed.html' }

/** `gui` is the page the package names; null, none. */
const record = (gui: string | null = 'gui/index.html', origin = ORIGIN, name = NAME, guiHost?: string): PackageRecord => ({ origin, name, title: 'Site', ...(gui === null ? {} : { info: { gui, ...(guiHost === undefined ? {} : { guiHost }) } }) })

type Found = Awaited<ReturnType<typeof packageGuiOf>>

interface World {
  readonly rows: readonly IntegrationEntry[]
  readonly grants?: ReadonlyMap<string, IntegrationGrant>
  readonly records?: readonly PackageRecord[]
  /** What the bundles kept hold; every file by default. */
  readonly holds?: BundleHolds
}

async function ask (world: World, name: string): Promise<Found> {
  const records = world.records ?? [record()]
  const grants = world.grants ?? new Map(world.rows.flatMap((row) => row.principal === undefined || row.declaration === undefined ? [] : [[row.principal, grantFor(row.declaration, ORIGIN, { bundleHash: HASH })] as const]))
  const registry = { entries: () => world.rows, grants: { get: (principal: string) => grants.get(principal) }, holdsUnreadable: () => false }
  const names = { of: (origin: string) => records.find((each) => each.origin === origin), list: () => records }
  return await packageGuiOf(registry as unknown as Parameters<typeof packageGuiOf>[0], names, world.holds ?? (async () => true), name)
}

const page = (found: Found): PackageGuiPage => {
  if ('refusal' in found) throw new Error(`refused: ${found.refusal}`)
  return found
}

describe('the page of an installed package', () => {
  it('is the file the package names, at the site\'s own origin, with the hosts that can draw it', async () => {
    const found = page(await ask({ rows: seeded(installed(node, 'BTC_NET_0_1')) }, NAME))
    expect(found).toEqual({ origin: ORIGIN, url: `${ORIGIN}/gui/index.html`, hosts: [{ principal: integrationPrincipal(ORIGIN, 'node'), declarationId: 'node', name: 'Seed node', off: false }], calls: false })
  })

  it('is drawn by the one declaration the package names, and calls what it uses', async () => {
    const rows = seeded(installed(node, 'BTC_NET_0_1'), installed(feed, 'XMR_0_1'))
    const found = page(await ask({ rows, records: [record('gui/index.html', ORIGIN, NAME, 'feed')] }, NAME))
    expect(found.hosts).toEqual([{ principal: integrationPrincipal(ORIGIN, 'feed'), declarationId: 'feed', name: 'Feed', off: false }])
    expect(found.calls).toBe(true)
  })

  it('has no host when the declaration the package names is not installed, and does not fall back to another', async () => {
    const rows = seeded(installed(node, 'BTC_NET_0_1'))
    expect(await ask({ rows, records: [record('gui/index.html', ORIGIN, NAME, 'feed')] }, NAME)).toEqual({ refusal: 'no-host' })
  })

  it('keeps a host the person turned off, saying it is off and by which name it is known, so the tab can ask for it to be turned on', async () => {
    const rows = seeded(installed(node, 'BTC_NET_0_1'), installed(feed, 'XMR_0_1')).map((row) => row.declaration?.id === 'node' ? { ...row, state: 'off' as const } : row)
    const named = page(await ask({ rows, records: [record('gui/index.html', ORIGIN, NAME, 'node')] }, NAME))
    expect(named.hosts).toEqual([{ principal: integrationPrincipal(ORIGIN, 'node'), declarationId: 'node', name: 'Seed node', off: true }])
    expect(page(await ask({ rows }, NAME)).hosts.map((host) => host.off)).toEqual([true, false])
  })

  it('keeps the first host that starts, and no calls, for a package that names none', async () => {
    const found = page(await ask({ rows: seeded(installed(node, 'BTC_NET_0_1'), installed(feed, 'XMR_0_1')) }, NAME))
    expect(found.hosts.map((host) => host.declarationId)).toEqual(['node', 'feed'])
    expect(found.calls).toBe(false)
  })

  it('lists each host once, in the order of the registry, whatever number of rows an integration has', async () => {
    const two: Integration = { ...node, codes: ['BTC_NET_0_1', 'LTC_NET_0_1'] }
    const found = page(await ask({ rows: seeded(installed(two, 'BTC_NET_0_1'), installed(two, 'LTC_NET_0_1'), installed(feed, 'XMR_0_1')) }, NAME))
    expect(found.hosts.map((host) => host.declarationId)).toEqual(['node', 'feed'])
  })

  it('is not installed for a name nothing holds, a name that is not a package name, and the browser\'s own packages', async () => {
    const rows = seeded(installed(node, 'BTC_NET_0_1'))
    for (const name of ['example.other', 'Example.Site', '', 'example', 'orivon.ipfs', 'example..site']) expect(await ask({ rows }, name), name).toEqual({ refusal: 'not-installed' })
  })

  it('is not installed once the site holds nothing, though its name is kept', async () => {
    expect(await ask({ rows: [] }, NAME)).toEqual({ refusal: 'not-installed' })
  })

  it('is the page of the package whose name the first site to hold it kept, never another site\'s', async () => {
    const rows = seeded(installed(node, 'BTC_NET_0_1'), installed({ ...feed, id: 'squat' }, 'XMR_0_1', OTHER_ORIGIN))
    const records = [record(), record('squat.html', OTHER_ORIGIN, 'example.site.squat')]
    expect(page(await ask({ rows, records }, NAME)).origin).toBe(ORIGIN)
    expect(await ask({ rows, records: [record(null), record('squat.html', OTHER_ORIGIN, NAME)] }, NAME)).toEqual({ refusal: 'no-gui' })
  })

  it('has no GUI when the package names no page', async () => {
    expect(await ask({ rows: seeded(installed(node, 'BTC_NET_0_1')), records: [record(null)] }, NAME)).toEqual({ refusal: 'no-gui' })
  })

  it('has no page when the file it names is not an address a bundle can answer', async () => {
    expect(await ask({ rows: seeded(installed(node, 'BTC_NET_0_1')), records: [record('http://[bad')] }, NAME)).toEqual({ refusal: 'no-page' })
  })

  it('has no host when nothing it adds runs a page of its own, or its record of what was accepted holds no bundle', async () => {
    const component: Integration = { ...node, hosting: 'component' }
    const dashboard: Integration = { type: 'dashboard', id: 'board', name: 'Board', entry: 'board.html' } as Integration
    expect(await ask({ rows: seeded(installed(component, 'BTC_NET_0_1')) }, NAME)).toEqual({ refusal: 'no-host' })
    expect(await ask({ rows: seeded(installed(dashboard, 'dashboard')) }, NAME)).toEqual({ refusal: 'no-host' })
    const { bundleHash: _unpinned, ...unpinned } = grantFor(node, ORIGIN, { bundleHash: HASH })
    expect(await ask({ rows: seeded(installed(node, 'BTC_NET_0_1')), grants: new Map([[unpinned.principal, unpinned]]) }, NAME)).toEqual({ refusal: 'no-host' })
    expect(await ask({ rows: seeded(installed({ ...node, entry: undefined } as unknown as Integration, 'BTC_NET_0_1')) }, NAME)).toEqual({ refusal: 'no-host' })
  })

  it('draws no page from a built-in\'s row', async () => {
    expect(await ask({ rows: seeded(builtIn('node', 'network-node', 'BTC_NET_0_1')) }, NAME)).toEqual({ refusal: 'not-installed' })
  })
})

describe('the page a package\'s record names, against the bundle the site pinned', () => {
  it('is asked of the bundle at the hash the person accepted, for the file the record names and the origin of the site', async () => {
    const asked: Array<readonly [string, string, string]> = []
    const holds: BundleHolds = async (origin, bundleHash, path) => { asked.push([origin, bundleHash, path]); return true }
    page(await ask({ rows: seeded(installed(node, 'BTC_NET_0_1')), holds }, NAME))
    expect(asked).toEqual([[ORIGIN, HASH, '/gui/index.html']])
  })

  it('opens when the bundle holds the page, and has no page when the record names one the bundle lacks', async () => {
    const rows = seeded(installed(node, 'BTC_NET_0_1'))
    const only = (held: string): BundleHolds => async (_origin, _hash, path) => path === held
    expect(page(await ask({ rows, holds: only('/gui/index.html') }, NAME)).url).toBe(`${ORIGIN}/gui/index.html`)
    expect(await ask({ rows, holds: only('/other.html') }, NAME)).toEqual({ refusal: 'no-page' })
  })

  it('keeps the hosts whose accepted bundle holds the page and drops the others, and asks of each bundle once', async () => {
    const rows = seeded(installed(node, 'BTC_NET_0_1'), installed(feed, 'XMR_0_1'))
    const earlier = grantFor(node, ORIGIN, { bundleHash: 'old' })
    const current = grantFor(feed, ORIGIN, { bundleHash: HASH })
    const grants = new Map([[earlier.principal, earlier], [current.principal, current]])
    const asked: string[] = []
    const holds: BundleHolds = async (_origin, bundleHash) => { asked.push(bundleHash); return bundleHash === HASH }
    expect(page(await ask({ rows, grants, holds }, NAME)).hosts.map((host) => host.declarationId)).toEqual(['feed'])
    expect(asked).toEqual(['old', HASH])
    asked.length = 0
    expect(page(await ask({ rows, holds }, NAME)).hosts).toHaveLength(2)
    expect(asked).toEqual([HASH])
  })

  it('is no page of a dashboard integration whose bundle lacks the file, and opens as before when it holds it', async () => {
    const board: Integration = { type: 'dashboard', id: 'board', name: 'Board', entry: 'gui/index.html' } as Integration
    const rows = seeded(installed(board, 'page:board'))
    expect(page(await ask({ rows }, NAME)).dashboard).toBeDefined()
    expect(await ask({ rows, holds: async () => false }, NAME)).toEqual({ refusal: 'no-page' })
  })

  it('is told no to by a refusal that comes before the files are looked in: no file is read for a package that is not installed or names no page', async () => {
    let reads = 0
    const holds: BundleHolds = async () => { reads += 1; return true }
    const rows = seeded(installed(node, 'BTC_NET_0_1'))
    expect(await ask({ rows, holds }, 'example.other')).toEqual({ refusal: 'not-installed' })
    expect(await ask({ rows, holds, records: [record(null)] }, NAME)).toEqual({ refusal: 'no-gui' })
    expect(reads).toBe(0)
  })
})

describe('the bundle a pin record lists', () => {
  const PIN_HASH = `sha256:${'a'.repeat(64)}`
  const LEAF = `sha256:${'c'.repeat(64)}`
  const pinned = fromBundleTree(ORIGIN, PIN_HASH, [{ path: MANIFEST_PATH, leaf: LEAF }, { path: '/gui/index.html', leaf: LEAF }], '1.0.0', 0)
  const storage = (raw: unknown): Parameters<typeof pinHolds>[0] => ({ readPin: async () => raw })

  it('holds a file it lists, at the hash it was pinned for', async () => {
    expect(await pinHolds(storage(pinned))(ORIGIN, PIN_HASH, '/gui/index.html')).toBe(true)
  })

  it('holds no file it does not list, and none when another bundle is the one pinned', async () => {
    const holds = pinHolds(storage(pinned))
    expect(await holds(ORIGIN, PIN_HASH, '/records.html')).toBe(false)
    expect(await holds(ORIGIN, `sha256:${'d'.repeat(64)}`, '/gui/index.html')).toBe(false)
  })

  it('holds nothing when nothing is pinned or the record cannot be read', async () => {
    expect(await pinHolds(storage(undefined))(ORIGIN, PIN_HASH, '/gui/index.html')).toBe(false)
    expect(await pinHolds(storage({}))(ORIGIN, PIN_HASH, '/gui/index.html')).toBe(false)
  })
})
