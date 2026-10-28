import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'
import { BROWSER_SCOPE } from '../../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { LoaderStorage } from '../../../loader/index.js'
import { BACKGROUND_GRANT_ID } from '../../../standards/risk-table.js'
import { ORIGIN, grantFor, installed, seeded } from '../../integrations/tests/support.js'
import { installedHostSpec } from '../installed-host-spec.js'

const HASH = 'b'.repeat(64)
const BUNDLES = {} as unknown as LoaderStorage
const node: Integration = { type: 'network-node', id: 'node', name: 'Node', codes: ['BTC_NET_0_1'], entry: 'node.html' }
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
      tunnel: false,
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

  it('marks a tunnel that holds its reach, and no other type, so only its host is given provideTunnel and opens streams', () => {
    const relay: Integration = { type: 'tunnel', id: 'node', name: 'Relay', kinds: ['tcp'], entry: 'relay.html' }
    const tunnelRows = seeded(installed(relay, BROWSER_SCOPE))
    expect(specOf(tunnelRows, grantFor(relay, ORIGIN, { bundleHash: HASH }))).toMatchObject({ egress: true, tunnel: true })
    const withheld = grantFor(relay, ORIGIN, { bundleHash: HASH, grants: [{ id: 'tunnel', risk: 8, optional: false, on: false }] })
    expect(specOf(tunnelRows, withheld)).toMatchObject({ egress: false, tunnel: false })
    expect(specOf(rows())).toMatchObject({ egress: true, tunnel: false })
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
