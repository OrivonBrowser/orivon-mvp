// A host starts from one declaration: the row and the record of what the person accepted must hold the same one. An update that was taken back and left the rows and the records apart
// stops its integrations, and a write of the record that lifts that stop in memory, or a start after it, must still start nothing over the pair.
import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { LoaderStorage } from '../../../loader/index.js'
import { GrantStore } from '../../integrations/grant-store.js'
import type { IntegrationsService } from '../../integrations/integrations-service.js'
import { ORIGIN, grantFor, installed, profile, seeded } from '../../integrations/tests/support.js'
import { installedHostSpec, readInstalledHostSpec, sayHostsSplitOnce, whyHostsSplit } from '../installed-host-spec.js'

const HASH = 'b'.repeat(64)
const BUNDLES = {} as unknown as LoaderStorage
const NET = { net: { https: { connect: ['node.example:443'] } } } as const
const earlier: Integration = { type: 'network-node', id: 'node', name: 'Node', codes: ['BTC_NET_0_1'], entry: 'node.html', capabilities: NET }
const update: Integration = { ...earlier, name: 'Node 2', entry: 'node2.html' }
const principal = integrationPrincipal(ORIGIN, 'node')!

/** The rows of the earlier declaration, and a store whose record is the update's: the rows went back and the records did not. */
function mixed () {
  const grants = new GrantStore(profile(), { writable: false, log: () => {} })
  grants.put(grantFor(update, ORIGIN, { bundleHash: HASH }))
  const entries = seeded(installed(earlier, 'BTC_NET_0_1'))
  const told: string[] = []
  const spec = () => installedHostSpec({ entries: () => entries, grants } as unknown as Pick<IntegrationsService, 'entries' | 'grants'>, BUNDLES, principal, () => [], true, (who) => { told.push(who) })
  return { grants, told, spec }
}

describe('installedHostSpec over a row and a record that hold different declarations', () => {
  it('has no host, and says which integration it is about', () => {
    const { spec, told } = mixed()
    expect(spec()).toBeNull()
    expect(told).toEqual([principal])
  })

  it('has no host after a write of the record has lifted the stop that held it in memory', () => {
    const { grants, spec } = mixed()
    grants.forceStopped(principal, 'new-publisher')
    expect(grants.stopped().has(principal)).toBe(true)
    // An entry switch writes the record again, which clears a publisher's stop held only in memory.
    grants.put(grantFor(update, ORIGIN, { bundleHash: HASH, grantedAt: 4 }))
    expect(grants.stopped().has(principal)).toBe(false)
    expect(spec()).toBeNull()
  })

  it('gives the split as the reason a read of the spec has none, and tells the integration only when asked to', () => {
    const { grants } = mixed()
    const told: string[] = []
    const view = { entries: () => seeded(installed(earlier, 'BTC_NET_0_1')), grants } as unknown as Pick<IntegrationsService, 'entries' | 'grants'>
    const quiet = readInstalledHostSpec(view, BUNDLES, principal, () => [], true)
    expect(quiet).toEqual({ none: whyHostsSplit(view, principal) })
    expect(readInstalledHostSpec(view, BUNDLES, principal, () => [], true, (who) => { told.push(who) })).toEqual(quiet)
    expect(told).toEqual([principal])
  })

  it('has a host when the row and the record hold the same declaration', () => {
    const grants = new GrantStore(profile(), { writable: false, log: () => {} })
    grants.put(grantFor(earlier, ORIGIN, { bundleHash: HASH }))
    const entries = seeded(installed(earlier, 'BTC_NET_0_1'))
    const told: string[] = []
    const spec = installedHostSpec({ entries: () => entries, grants } as unknown as Pick<IntegrationsService, 'entries' | 'grants'>, BUNDLES, principal, () => [], true, (who) => { told.push(who) })
    expect(spec).not.toBeNull()
    expect(told).toEqual([])
  })
})

describe('the line a host that does not start over such a pair is told by', () => {
  it('is written once for each integration for the run', () => {
    const lines: string[] = []
    const say = sayHostsSplitOnce((line) => { lines.push(line) })
    for (let call = 0; call < 100; call++) say(principal)
    say(integrationPrincipal(ORIGIN, 'other')!)
    expect(lines).toHaveLength(2)
    expect(lines[0]).toContain(principal)
  })
})

describe('the reason a start gives when it reads no spec over such a pair', () => {
  const view = (grants: GrantStore, entries: ReturnType<typeof seeded>) => ({ entries: () => entries, grants } as unknown as Pick<IntegrationsService, 'entries' | 'grants'>)

  it('says the split, whichever of the two went back, in words that name no principal and no site', () => {
    const rowsEarlier = mixed()
    const words = whyHostsSplit(view(rowsEarlier.grants, seeded(installed(earlier, 'BTC_NET_0_1'))), principal)
    expect(words).toContain('hold different declarations')
    expect(words).not.toContain(principal)
    expect(words).not.toContain(ORIGIN)
    const grants = new GrantStore(profile(), { writable: false, log: () => {} })
    grants.put(grantFor(earlier, ORIGIN, { bundleHash: HASH }))
    expect(whyHostsSplit(view(grants, seeded(installed(update, 'BTC_NET_0_1'))), principal)).toBe(words)
  })

  it('says nothing for a row and a record that hold the same declaration, or an integration with no record', () => {
    const grants = new GrantStore(profile(), { writable: false, log: () => {} })
    expect(whyHostsSplit(view(grants, seeded(installed(earlier, 'BTC_NET_0_1'))), principal)).toBeUndefined()
    grants.put(grantFor(earlier, ORIGIN, { bundleHash: HASH }))
    expect(whyHostsSplit(view(grants, seeded(installed(earlier, 'BTC_NET_0_1'))), principal)).toBeUndefined()
  })
})
