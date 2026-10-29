import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { LoaderStorage } from '../../../loader/index.js'
import { BACKGROUND_GRANT_ID } from '../../../standards/risk-table.js'
import { ORIGIN, grantFor, installed, seeded } from '../../integrations/tests/support.js'
import { checkedHostSpec, hostProvides, installedHostSpec } from '../installed-host-spec.js'

const HASH = 'b'.repeat(64)
const BUNDLES = {} as unknown as LoaderStorage
const node = { type: 'network-node', id: 'node', name: 'Node', codes: ['BTC_NET_0_1'], entry: 'node.html' } as const
const principal = integrationPrincipal(ORIGIN, 'node')!

const grantOf = (extra: Partial<IntegrationGrant> = {}): IntegrationGrant => grantFor(node, ORIGIN, { bundleHash: HASH, ...extra })

function specOf (entries: readonly IntegrationEntry[], grant: IntegrationGrant | undefined = grantOf(), who = principal): ReturnType<typeof installedHostSpec> {
  const grants = { get: (asked: string) => (asked === grant?.principal ? grant : undefined) }
  return installedHostSpec({ entries: () => entries, grants } as unknown as Parameters<typeof installedHostSpec>[0], BUNDLES, who)
}

const rows = (declaration: Integration = node): readonly IntegrationEntry[] => seeded(installed(declaration, 'BTC_NET_0_1'))

describe('installedHostSpec', () => {
  it('reads the origin, the declaration, the entry address and the pinned bundle from the registry and the record', () => {
    expect(specOf(rows())).toEqual({
      principal,
      origin: ORIGIN,
      declarationId: 'node',
      kind: 'installed',
      allowedInPrivate: false,
      background: false,
      egress: true,
      provides: {},
      entryUrl: `${ORIGIN}/node.html`,
      source: { storage: BUNDLES, bundleHash: HASH }
    })
  })

  it('resolves the declared entry against the origin, whatever way it is written', () => {
    expect(specOf(rows({ ...node, entry: 'app/./index.html' }))?.entryUrl).toBe(`${ORIGIN}/app/index.html`)
  })

  it.each([
    ['an address that is not an integration\'s', 'site:https://site.example'],
    ['a principal no row holds', 'integration:https://other.example#node']
  ])('has no host for %s', (_name, who) => {
    expect(specOf(rows(), undefined, who as typeof principal)).toBeNull()
  })

  it('has no host when the record holds no bundle hash, because nothing was pinned to serve', () => {
    const { bundleHash: _unpinned, ...unpinned } = grantOf()
    expect(specOf(rows(), unpinned)).toBeNull()
  })

  it('has no host when there is no record of what the person accepted', () => {
    expect(specOf(rows(), { ...grantOf(), principal: 'integration:https://other.example#node' })).toBeNull()
  })

  it('has no host when every row is off, and one when a single row is still on', () => {
    const [row] = rows()
    expect(specOf([{ ...row!, state: 'off' }])).toBeNull()
    const second: IntegrationEntry = { ...row!, id: `${row!.id}-2`, key: 'ETH_NET_0_1', state: 'on' }
    expect(specOf([{ ...row!, state: 'off' }, second])).not.toBeNull()
  })

  it('has no host for an integration that runs no page of its own', () => {
    const data: Integration = { type: 'search', id: 'node', name: 'Search', url: 'https://s.example/?q=%s' }
    expect(specOf(seeded(installed(data, 'search')), grantFor(data, ORIGIN, { bundleHash: HASH }))).toBeNull()
  })

  it('has no host for a built-in, which is the browser\'s own', () => {
    const [row] = rows()
    expect(specOf([{ ...row!, builtIn: true } as unknown as IntegrationEntry])).toBeNull()
  })

  it('allows a private window only when every row that is on was allowed there by the person', () => {
    const [row] = rows()
    expect(specOf([{ ...row!, privateWindows: true }])?.allowedInPrivate).toBe(true)
    const second: IntegrationEntry = { ...row!, id: `${row!.id}-2`, key: 'ETH_NET_0_1', privateWindows: false }
    expect(specOf([{ ...row!, privateWindows: true }, second])?.allowedInPrivate).toBe(false)
    expect(specOf([{ ...row!, privateWindows: true }, { ...second, state: 'off' }])?.allowedInPrivate).toBe(true)
  })

  it('runs in the background only when the declaration asks to and the person left that switch on', () => {
    const asking: Integration = { ...node, background: true }
    const on = (value: boolean): IntegrationGrant => grantOf({ grants: [{ id: 'network-node', risk: 8, optional: false, on: true }, { id: BACKGROUND_GRANT_ID, risk: 3, optional: true, on: value }] })
    expect(specOf(rows(asking), on(true))?.background).toBe(true)
    expect(specOf(rows(asking), on(false))?.background).toBe(false)
    expect(specOf(rows(asking), grantOf())?.background).toBe(false)
    expect(specOf(rows(), on(true))?.background).toBe(false)
  })
})

describe('checkedHostSpec', () => {
  it('is the host of a page node an install tests: the declared entry over the bundle just pinned, with no network and no reach', () => {
    expect(checkedHostSpec(ORIGIN, node, BUNDLES, HASH)).toEqual({
      principal,
      origin: ORIGIN,
      declarationId: 'node',
      kind: 'install-check',
      allowedInPrivate: false,
      background: false,
      egress: false,
      provides: {},
      entryUrl: `${ORIGIN}/node.html`,
      source: { storage: BUNDLES, bundleHash: HASH }
    })
  })

  it('resolves the entry as an installed host does, whatever way it is written, and has none for a node that names no page', () => {
    expect(checkedHostSpec(ORIGIN, { ...node, entry: 'app/./index.html' }, BUNDLES, HASH)?.entryUrl).toBe(`${ORIGIN}/app/index.html`)
    const { entry: _entry, ...bare } = node
    expect(checkedHostSpec(ORIGIN, bare, BUNDLES, HASH)).toBeNull()
  })

  it('has none for an origin or an id that cannot name a host', () => {
    expect(checkedHostSpec('not an origin', node, BUNDLES, HASH)).toBeNull()
    expect(checkedHostSpec(ORIGIN, { ...node, id: 'not an id!' }, BUNDLES, HASH)).toBeNull()
  })
})

describe('hostProvides', () => {
  const registry = {
    groupsFor: () => ['read', 'broadcast', 'core'],
    isCoreAnswered: (_code: string, group: string) => group === 'core',
    functionsFor: (_code: string, groups?: readonly string[]) => (groups ?? []).flatMap((group) => group === 'read' ? ['getBalance'] : group === 'broadcast' ? ['sendRawTransaction'] : ['answeredByCore'])
  }

  it('lists, for each declared code, the functions of its groups except the ones the browser answers itself', () => {
    expect(hostProvides(node, registry)).toEqual({ BTC_NET_0_1: ['getBalance', 'sendRawTransaction'] })
  })

  it('lists nothing without a registry, so the page may provide nothing', () => {
    expect(hostProvides(node, undefined)).toEqual({})
    expect(checkedHostSpec(ORIGIN, node, BUNDLES, HASH)?.provides).toEqual({})
    expect(checkedHostSpec(ORIGIN, node, BUNDLES, HASH, registry)?.provides).toEqual({ BTC_NET_0_1: ['getBalance', 'sendRawTransaction'] })
  })
})
