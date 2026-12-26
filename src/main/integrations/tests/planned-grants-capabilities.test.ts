// The install question's row for each capability kind a declaration lists: the site prompt's words, the one risk table's risk, required, and
// none for a declaration that lists nothing or for a library.
import { describe, expect, it } from 'vitest'
import type { CapabilityKind, Integration } from '../../../contracts/index.js'
import { capabilityRisk } from '../../../standards/risk-table.js'
import { createLiveRegistry } from '../../standards/live-registry.js'
import { offerCapability } from '../../consent/capability-row.js'
import { capabilityGrantId, grantsOf, keptInRecord, UPDATE_KEYS_GRANT_ID } from '../planned-grants.js'
import { principalManifest } from '../principal-manifest.js'

const standards = { view: createLiveRegistry().view }
const search = (over: Record<string, unknown> = {}): Integration => ({ type: 'search', id: 'search', name: 'Site search', url: 'https://search.example/?q=%s', ...over }) as Integration
const CONNECT = ['api.example:443']

const rowOf = (declaration: Integration, kind: CapabilityKind) => grantsOf(declaration, standards).find((grant) => grant.id === capabilityGrantId(kind))

describe('the rows the install question draws for the capabilities a declaration lists', () => {
  it('draws one required row for each kind, in the words a site is asked in and with the risk the one table gives', () => {
    const declaration = search({ capabilities: { net: { tcp: { connect: CONNECT } }, secrets: {} } })
    const manifest = principalManifest(declaration, '1.0.0')
    for (const kind of ['tcp.connect', 'secrets'] as const) {
      const offered = offerCapability(manifest, kind)
      expect(offered).toBeDefined()
      expect(rowOf(declaration, kind)).toEqual({ id: capabilityGrantId(kind), risk: capabilityRisk(kind, offered?.patterns ?? []), words: offered?.message, optional: false, own: true, capability: kind, ...(offered?.explanation === undefined ? {} : { detail: offered.explanation.replace(/This Web3site/g, 'This integration') }) })
    }
    expect(grantsOf(declaration, standards).filter((grant) => grant.capability !== undefined)).toHaveLength(2)
  })

  it('names under a wildcard row the addresses it does not reach by itself', () => {
    const declaration = search({ capabilities: { net: { tcp: { connect: ['*:443', '192.168.1.20:443', 'localhost:*'] } } } })
    const detail = rowOf(declaration, 'tcp.connect')?.detail ?? ''
    for (const named of ['192.168.1.20', 'localhost', 'limited to port 443']) expect(detail).toContain(named)
    expect(detail).not.toContain('Web3site')
  })

  it('draws a row for no kind when the declaration lists none, and none for a library', () => {
    expect(grantsOf(search(), standards).some((grant) => grant.capability !== undefined)).toBe(false)
    expect(grantsOf(search({ capabilities: {} }), standards).some((grant) => grant.capability !== undefined)).toBe(false)
    expect(grantsOf({ type: 'library', id: 'lib', name: 'Lib', capabilities: { secrets: {} } } as unknown as Integration, standards)).toEqual([])
  })

  it('keeps the rows it draws for the type beside the kinds: nothing the question drew before is dropped', () => {
    const plain = grantsOf(search(), standards)
    const withKinds = grantsOf(search({ capabilities: { secrets: {} } }), standards)
    expect(withKinds.filter((grant) => grant.capability === undefined)).toEqual(plain)
  })

  it('leaves the kinds and the row that asks again for an update out of what the record keeps', () => {
    const rows = [{ id: 'search' }, { id: capabilityGrantId('secrets') }, { id: UPDATE_KEYS_GRANT_ID }, { id: 'background' }]
    expect(keptInRecord(rows)).toEqual([{ id: 'search' }, { id: 'background' }])
  })
})
