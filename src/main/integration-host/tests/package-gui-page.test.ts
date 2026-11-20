import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { PackageRecord } from '../../integrations/package-names.js'
import { ORIGIN, OTHER_ORIGIN, builtIn, grantFor, installed, seeded } from '../../integrations/tests/support.js'
import { packageGuiOf } from '../package-gui-page.js'
import type { PackageGuiPage } from '../package-gui-page.js'

const HASH = 'b'.repeat(64)
const NAME = 'example.site'
const node: Integration = { type: 'network-node', id: 'node', name: 'Seed node', codes: ['BTC_NET_0_1'], entry: 'node.html' }
const feed: Integration = { type: 'crypto', id: 'feed', name: 'Feed', codes: ['XMR_0_1'], entry: 'feed.html' }

/** `gui` is the page the package names; null, none. */
const record = (gui: string | null = 'gui/index.html', origin = ORIGIN, name = NAME): PackageRecord => ({ origin, name, title: 'Site', ...(gui === null ? {} : { info: { gui } }) })

interface World {
  readonly rows: readonly IntegrationEntry[]
  readonly grants?: ReadonlyMap<string, IntegrationGrant>
  readonly records?: readonly PackageRecord[]
}

function ask (world: World, name: string): ReturnType<typeof packageGuiOf> {
  const records = world.records ?? [record()]
  const grants = world.grants ?? new Map(world.rows.flatMap((row) => row.principal === undefined || row.declaration === undefined ? [] : [[row.principal, grantFor(row.declaration, ORIGIN, { bundleHash: HASH })] as const]))
  const registry = { entries: () => world.rows, grants: { get: (principal: string) => grants.get(principal) }, holdsUnreadable: () => false }
  const names = { of: (origin: string) => records.find((each) => each.origin === origin), list: () => records }
  return packageGuiOf(registry as unknown as Parameters<typeof packageGuiOf>[0], names, name)
}

const page = (found: ReturnType<typeof packageGuiOf>): PackageGuiPage => {
  if ('refusal' in found) throw new Error(`refused: ${found.refusal}`)
  return found
}

describe('the page of an installed package', () => {
  it('is the file the package names, at the site\'s own origin, with the hosts that can draw it', () => {
    const found = page(ask({ rows: seeded(installed(node, 'BTC_NET_0_1')) }, NAME))
    expect(found).toEqual({ origin: ORIGIN, url: `${ORIGIN}/gui/index.html`, hosts: [{ principal: integrationPrincipal(ORIGIN, 'node'), declarationId: 'node' }] })
  })

  it('lists each host once, in the order of the registry, whatever number of rows an integration has', () => {
    const two: Integration = { ...node, codes: ['BTC_NET_0_1', 'LTC_NET_0_1'] }
    const found = page(ask({ rows: seeded(installed(two, 'BTC_NET_0_1'), installed(two, 'LTC_NET_0_1'), installed(feed, 'XMR_0_1')) }, NAME))
    expect(found.hosts.map((host) => host.declarationId)).toEqual(['node', 'feed'])
  })

  it('is not installed for a name nothing holds, a name that is not a package name, and the browser\'s own packages', () => {
    const rows = seeded(installed(node, 'BTC_NET_0_1'))
    for (const name of ['example.other', 'Example.Site', '', 'example', 'orivon.ipfs', 'example..site']) expect(ask({ rows }, name), name).toEqual({ refusal: 'not-installed' })
  })

  it('is not installed once the site holds nothing, though its name is kept', () => {
    expect(ask({ rows: [] }, NAME)).toEqual({ refusal: 'not-installed' })
  })

  it('is the page of the package whose name the first site to hold it kept, never another site\'s', () => {
    const rows = seeded(installed(node, 'BTC_NET_0_1'), installed({ ...feed, id: 'squat' }, 'XMR_0_1', OTHER_ORIGIN))
    const records = [record(), record('squat.html', OTHER_ORIGIN, 'example.site.squat')]
    expect(page(ask({ rows, records }, NAME)).origin).toBe(ORIGIN)
    expect(ask({ rows, records: [record(null), record('squat.html', OTHER_ORIGIN, NAME)] }, NAME)).toEqual({ refusal: 'no-gui' })
  })

  it('has no GUI when the package names no page', () => {
    expect(ask({ rows: seeded(installed(node, 'BTC_NET_0_1')), records: [record(null)] }, NAME)).toEqual({ refusal: 'no-gui' })
  })

  it('has no page when the file it names is not an address a bundle can answer', () => {
    expect(ask({ rows: seeded(installed(node, 'BTC_NET_0_1')), records: [record('http://[bad')] }, NAME)).toEqual({ refusal: 'no-page' })
  })

  it('has no host when nothing it adds runs a page of its own, or its record of what was accepted holds no bundle', () => {
    const component: Integration = { ...node, hosting: 'component' }
    const dashboard: Integration = { type: 'dashboard', id: 'board', name: 'Board', entry: 'board.html' } as Integration
    expect(ask({ rows: seeded(installed(component, 'BTC_NET_0_1')) }, NAME)).toEqual({ refusal: 'no-host' })
    expect(ask({ rows: seeded(installed(dashboard, 'dashboard')) }, NAME)).toEqual({ refusal: 'no-host' })
    const { bundleHash: _unpinned, ...unpinned } = grantFor(node, ORIGIN, { bundleHash: HASH })
    expect(ask({ rows: seeded(installed(node, 'BTC_NET_0_1')), grants: new Map([[unpinned.principal, unpinned]]) }, NAME)).toEqual({ refusal: 'no-host' })
    expect(ask({ rows: seeded(installed({ ...node, entry: undefined } as unknown as Integration, 'BTC_NET_0_1')) }, NAME)).toEqual({ refusal: 'no-host' })
  })

  it('draws no page from a built-in\'s row', () => {
    expect(ask({ rows: seeded(builtIn('node', 'network-node', 'BTC_NET_0_1')) }, NAME)).toEqual({ refusal: 'not-installed' })
  })
})
