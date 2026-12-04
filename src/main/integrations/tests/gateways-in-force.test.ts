import { describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Integration, NameGateway } from '../../../contracts/index.js'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'
import { createGatewayTable } from '../../name-gateways/gateway-table.js'
import { followGateways, gatewaysInForce } from '../gateways-in-force.js'
import type { GatewaySource } from '../gateways-in-force.js'
import { GATEWAYS_GRANT_ID } from '../gateway-words.js'
import { nameResolutionSource } from '../builtins/name-resolution.js'
import { ORIGIN, builtIn, grantFor, installed, seeded } from './support.js'

const NEWS: NameGateway = { host: 'news.example', namespace: '.one' }
const SHOP: NameGateway = { host: 'shop.example', namespace: '.one' }
const DOCS: NameGateway = { host: 'docs.example', namespace: '.two' }
const resolver = (gateways: readonly NameGateway[], namespaces: readonly string[] = ['.one']): Integration => ({ type: 'name-resolution', id: 'names', name: 'Names', namespaces, gateways })
const principal = integrationPrincipal(ORIGIN, 'names') ?? ''
const accepted = (declaration: Integration, on = true): IntegrationGrant => grantFor(declaration, ORIGIN, { grants: [{ id: 'name-resolution', risk: 3, optional: false, on: true }, { id: GATEWAYS_GRANT_ID, risk: 6, optional: true, on }] })
const BROWSER: readonly NameGateway[] = [{ host: 'ens.example', namespace: '.eth' }, { host: 'ens.other', namespace: '.eth' }]
const ens = (): NewBuiltIn => builtIn('ens', 'name-resolution', '.eth', { gateways: BROWSER })

function sourceOf (entries: readonly IntegrationEntry[], records: readonly IntegrationGrant[] = [], revoked: readonly string[] = []): GatewaySource {
  return {
    entries: () => entries,
    revocationOf: (entry) => revoked.includes(entry.id) ? 'revoked' : undefined,
    onChange: () => () => {},
    grants: { get: (each) => records.find((record) => record.principal === each), onChange: () => () => {} }
  }
}
const inForce = (entries: readonly IntegrationEntry[], records: readonly IntegrationGrant[] = [], revoked: readonly string[] = []): readonly NameGateway[] => gatewaysInForce(sourceOf(entries, records, revoked))

describe('the gateways in force', () => {
  it('are, for a row the browser ships, the ones it lists for that row while the row is on, with no grant to hold', () => {
    const rows = seeded(ens())
    expect(inForce(rows)).toEqual(BROWSER)
    expect(inForce(rows.map((row) => ({ ...row, state: 'off' as const })))).toEqual([])
    expect(inForce(seeded(builtIn('other', 'name-resolution', '.eth')))).toEqual([])
  })

  it('are, for the rows the browser ships, the hosts those rows declare in the browser\'s own description of them', () => {
    expect(inForce(seeded(...nameResolutionSource()))).toEqual([{ host: 'eth.limo', namespace: '.eth' }, { host: 'eth.link', namespace: '.eth' }])
  })

  it('are, for an installed resolver, the ones it declares while its row is on and the record holds the grant on', () => {
    const declaration = resolver([NEWS, SHOP])
    const rows = seeded(installed(declaration, '.one'))
    expect(inForce(rows, [accepted(declaration)])).toEqual([NEWS, SHOP])
  })

  it('are none for an installed resolver the person has not accepted: no record, the grant off, the grant never listed, another declaration, or a publisher still to accept', () => {
    const declaration = resolver([NEWS])
    const rows = seeded(installed(declaration, '.one'))
    expect(inForce(rows)).toEqual([])
    expect(inForce(rows, [accepted(declaration, false)])).toEqual([])
    expect(inForce(rows, [grantFor(declaration, ORIGIN)])).toEqual([])
    expect(inForce(rows, [{ ...accepted(declaration), declarationHash: declarationHashOf(resolver([NEWS, SHOP])) }])).toEqual([])
    expect(inForce(rows, [{ ...accepted(declaration), stopped: { reason: 'new-publisher', at: 1 } } as IntegrationGrant])).toEqual([])
    expect(accepted(declaration).principal).toBe(principal)
  })

  it('are none while the row is off or asking, revoked, or the browser\'s engine row', () => {
    const declaration = resolver([NEWS])
    const rows = seeded(installed(declaration, '.one'))
    expect(inForce(rows.map((row) => ({ ...row, state: 'off' as const })), [accepted(declaration)])).toEqual([])
    expect(inForce(rows.map((row) => ({ ...row, state: 'ask' as const })), [accepted(declaration)])).toEqual([])
    expect(inForce(rows, [accepted(declaration)], [`${ORIGIN}#names`])).toEqual([])
    expect(inForce(rows.map((row) => ({ ...row, engine: true as const })), [accepted(declaration)])).toEqual([])
  })

  it('are those of the namespace of each row that is on: a row off takes only its namespace\'s gateways away', () => {
    const declaration = resolver([NEWS, DOCS], ['.one', '.two'])
    const rows = seeded(installed(declaration, '.one'), installed(declaration, '.two'))
    expect(inForce(rows, [accepted(declaration)])).toEqual([NEWS, DOCS])
    expect(inForce(rows.map((row) => row.key === '.two' ? { ...row, state: 'off' as const } : row), [accepted(declaration)])).toEqual([NEWS])
  })

  it('are none for a namespace a declaration lists a gateway for and does not serve', () => {
    const declaration = resolver([NEWS, DOCS], ['.one'])
    expect(inForce(seeded(installed(declaration, '.one')), [accepted(declaration)])).toEqual([NEWS])
  })

  it('come in the person\'s order of the rows, then the order each row lists them', () => {
    const first = resolver([SHOP])
    const second: Integration = { type: 'name-resolution', id: 'second', name: 'Second', namespaces: ['.one'], gateways: [NEWS, { host: 'blog.example', namespace: '.one' }] }
    const rows = seeded(installed(first, '.one'), installed(second, '.one'))
    const flipped = rows.map((row) => ({ ...row, order: row.id.endsWith('#second') ? 0 : 1 }))
    const records = [accepted(first), grantFor(second, ORIGIN, { grants: [{ id: 'name-resolution', risk: 3, optional: false, on: true }, { id: GATEWAYS_GRANT_ID, risk: 6, optional: true, on: true }] })]
    expect(inForce(rows, records).map((gateway) => gateway.host)).toEqual(['shop.example', 'news.example', 'blog.example'])
    expect(inForce(flipped, records).map((gateway) => gateway.host)).toEqual(['news.example', 'blog.example', 'shop.example'])
  })

  it('are none for a row that is not a name resolver', () => {
    const declaration = { type: 'crypto', id: 'names', name: 'Names', codes: ['XMR_0_1'], gateways: [NEWS] } as unknown as Integration
    expect(inForce(seeded(installed(declaration, 'XMR_0_1')), [accepted(declaration)])).toEqual([])
  })
})

describe('following the registry', () => {
  it('feeds the table now, and again at every change of the rows or of a record, until stopped', () => {
    const declaration = resolver([NEWS])
    let entries = seeded(installed(declaration, '.one'))
    let records: IntegrationGrant[] = []
    const rowListeners: Array<() => void> = []
    const grantListeners: Array<(who: string) => void> = []
    const source: GatewaySource = {
      entries: () => entries,
      revocationOf: () => undefined,
      onChange: (listener) => { rowListeners.push(listener); return () => { rowListeners.splice(rowListeners.indexOf(listener), 1) } },
      grants: { get: (each) => records.find((record) => record.principal === each), onChange: (listener) => { grantListeners.push(listener); return () => { grantListeners.splice(grantListeners.indexOf(listener), 1) } } }
    }
    const table = createGatewayTable()
    const heard = vi.fn()
    table.onChange(heard)
    const stop = followGateways(source, table)
    expect(table.list()).toEqual([])
    records = [accepted(declaration)]
    for (const listener of grantListeners) listener(principal)
    expect(table.list()).toEqual([NEWS])
    entries = entries.map((row) => ({ ...row, state: 'off' as const }))
    for (const listener of rowListeners) listener()
    expect(table.list()).toEqual([])
    expect(heard).toHaveBeenCalledTimes(2)
    stop()
    expect(rowListeners).toEqual([])
    expect(grantListeners).toEqual([])
  })
})
