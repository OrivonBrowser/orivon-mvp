import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { ORIGIN, grantFor, installed, seeded } from '../../integrations/tests/support.js'
import { runnerPageOf } from '../runner-address.js'

const HASH = 'b'.repeat(64)
const node: Integration = { type: 'network-node', id: 'node', name: 'Seed node', codes: ['BTC_NET_0_1'], entry: 'node.html', runner: 'runner/index.html' }
const principal = integrationPrincipal(ORIGIN, 'node')!
const ID = `${ORIGIN}#node`

const grantOf = (declaration: Integration = node, extra: Partial<IntegrationGrant> = {}): IntegrationGrant => grantFor(declaration, ORIGIN, { bundleHash: HASH, ...extra })

function pageOf (entries: readonly IntegrationEntry[], grant: IntegrationGrant | undefined = grantOf(), id = ID): ReturnType<typeof runnerPageOf> {
  const grants = { get: (asked: string) => (asked === grant?.principal ? grant : undefined) }
  return runnerPageOf({ entries: () => entries, grants } as unknown as Parameters<typeof runnerPageOf>[0], id)
}

const rows = (declaration: Integration = node): readonly IntegrationEntry[] => seeded(installed(declaration, 'BTC_NET_0_1'))

describe('the runner page of an installed network node', () => {
  it('is the declared path at the integration\'s own origin, with who it is for', () => {
    expect(pageOf(rows())).toEqual({ principal, origin: ORIGIN, declarationId: 'node', name: 'Seed node', url: `${ORIGIN}/runner/index.html`, background: false })
  })

  it('resolves the declared path against the origin, whatever way it is written', () => {
    expect(pageOf(rows({ ...node, runner: 'a/./b/../runner.html' }))?.url).toBe(`${ORIGIN}/a/runner.html`)
  })

  it('says whether the person gave the integration Background execution', () => {
    const background: Integration = { ...node, background: true }
    const withGrant = grantOf(background, { grants: [{ id: 'network-node', risk: 5, optional: false, on: true }, { id: 'background', risk: 6, optional: true, on: true }] })
    const without = grantOf(background, { grants: [{ id: 'network-node', risk: 5, optional: false, on: true }, { id: 'background', risk: 6, optional: true, on: false }] })
    expect(pageOf(rows(background), withGrant)?.background).toBe(true)
    expect(pageOf(rows(background), without)?.background).toBe(false)
  })

  it('is none for a node that declares no runner, an integration of another type, and a built-in', () => {
    const { runner: _none, ...plain } = node
    expect(pageOf(rows(plain as Integration))).toBeNull()
    const search: Integration = { type: 'search', id: 'node', name: 'Search', url: 'https://s.example/?q=%s' }
    expect(pageOf(seeded(installed(search, 'search')), grantFor(search, ORIGIN, { bundleHash: HASH }))).toBeNull()
    const [row] = rows()
    expect(pageOf([{ ...row!, builtIn: true } as unknown as IntegrationEntry])).toBeNull()
  })

  it('is none for a node that runs as a component without a background instance, whose host answers only the component\'s own files', () => {
    expect(pageOf(rows({ ...node, hosting: 'component' }))).toBeNull()
  })

  it('is a runner with no page for a node that runs as a component with a background instance, needing neither a runner nor a bundle', () => {
    const { runner: _none, ...plain } = node
    const component: Integration = { ...plain, hosting: 'component', background: true } as Integration
    const withGrant = grantOf(component, { grants: [{ id: 'network-node', risk: 5, optional: false, on: true }, { id: 'background', risk: 6, optional: true, on: true }] })
    const { bundleHash: _unpinned, ...unpinned } = withGrant
    expect(pageOf(rows(component), unpinned)).toEqual({ principal, origin: ORIGIN, declarationId: 'node', name: 'Seed node', url: null, background: true })
    expect(pageOf(rows(component), grantOf(component))?.background).toBe(false)
    const [row] = rows(component)
    expect(pageOf([{ ...row!, state: 'off' }], withGrant)).toBeNull()
  })

  it('is none for a row the registry does not know, with no record of what was accepted, or with no bundle pinned', () => {
    expect(pageOf(rows(), undefined, `${ORIGIN}#other`)).toBeNull()
    expect(pageOf(rows(), { ...grantOf(), principal: 'integration:https://other.example#node' })).toBeNull()
    const { bundleHash: _unpinned, ...unpinned } = grantOf()
    expect(pageOf(rows(), unpinned)).toBeNull()
  })

  it('is none once every row is off, and still there while one is on', () => {
    const [row] = rows()
    expect(pageOf([{ ...row!, state: 'off' }])).toBeNull()
    const second: IntegrationEntry = { ...row!, key: 'ETH_NET_0_1', state: 'on' }
    expect(pageOf([{ ...row!, state: 'off' }, second])).not.toBeNull()
  })

  it('stays at the integration\'s own origin, however many levels up the path climbs', () => {
    expect(pageOf(rows({ ...node, runner: '../../outside.html' }))?.url).toBe(`${ORIGIN}/outside.html`)
  })
})
