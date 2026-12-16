import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { declaredRowsOf } from '../../../integrations/load-rows.js'
import { add } from '../../../integrations/registry-edit.js'
import type { NewInstalled } from '../../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { accepted, installed, seeded } from '../../../integrations/tests/fixtures.js'
import { ProtocolAddresses } from '../../../protocols/address.js'
import { BUILTIN_PROTOCOLS } from '../../../protocols/builtin.js'
import { acceptedRowSources } from '../../../protocols/verifier-host/scheme-row-source.js'
import { DEFAULT_LOAD_ORDER } from '../../../protocols/resolution/load-order.js'
import { ipfsGatewaysOn, ipfsNodeRowUsed } from '../../../packages/ipfs/main/node-rows.js'
import { followSchemeClaims, rowSourcesOf } from '../scheme-claims.js'

const ROW = { record: 'ipfs', id: 'main', mode: 'on', source: 'Mynet', note: 'verified' } as const

/** A protocol that serves `mynet://` and brings a row, with the capabilities it declares. */
const reader = (capabilities?: Record<string, unknown>): Integration => ({ type: 'protocol', id: 'reader', name: 'Reader', schemes: ['mynet'], loadRows: [ROW], ...(capabilities === undefined ? {} : { capabilities }) }) as unknown as Integration

const entriesOf = (declaration: Integration): readonly IntegrationEntry[] => {
  const inputs: NewInstalled[] = [installed(declaration, 'mynet'), ...declaredRowsOf(declaration).map((facts) => installed(declaration, facts.record, { row: { record: facts.record, ...(facts.rowId === undefined ? {} : { id: facts.rowId }) } }))]
  return inputs.reduce((all, input) => accepted(add(all, input)), seeded())
}

const sourceOf = (entries: readonly IntegrationEntry[]) => ({ entries: () => entries, revocationOf: () => undefined, onChange: () => () => {} })

describe('the rows and claims of a protocol whose declaration reaches a node', () => {
  it.each([
    ['connects to a loopback port', { net: { tcp: { connect: ['localhost:24451'] } } }],
    ['listens on a port of its own', { net: { tcp: { listen: { local: ['24451'] } } } }]
  ])('say so, for a protocol that %s', (_name, capabilities) => {
    const entries = entriesOf(reader(capabilities))
    const rows = rowSourcesOf(sourceOf(entries))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ reachesNode: true })
    expect(acceptedRowSources(rows)[0]).toMatchObject({ reachesNode: true })
    const addresses = new ProtocolAddresses(BUILTIN_PROTOCOLS)
    followSchemeClaims([sourceOf(entries)], addresses, () => {})
    expect(addresses.claimedSchemes().find((claim) => claim.scheme === 'mynet')).toMatchObject({ reachesNode: true })
  })

  it('say nothing for a protocol that reaches only public hosts', () => {
    const entries = entriesOf(reader({ net: { https: { connect: ['gateway.example:443'] }, tcp: { connect: ['peer.example:443'] } } }))
    const rows = rowSourcesOf(sourceOf(entries))
    expect(rows[0]).toBeDefined()
    expect(rows[0]).not.toHaveProperty('reachesNode')
    const addresses = new ProtocolAddresses(BUILTIN_PROTOCOLS)
    followSchemeClaims([sourceOf(entries)], addresses, () => {})
    expect(addresses.claimedSchemes().find((claim) => claim.scheme === 'mynet')).not.toHaveProperty('reachesNode')
  })

  it('mark each row on its own: a row that says it reads only the network is not marked, a row of the same declaration that says nothing is', () => {
    const declaration = { ...reader({ net: { tcp: { connect: ['localhost:24451'] }, https: { connect: ['gateway.example:443'] } } }), loadRows: [ROW, { record: 'ipfs', id: 'servers', mode: 'ask', note: 'verified', networkOnly: true }] } as unknown as Integration
    const rows = rowSourcesOf(sourceOf(entriesOf(declaration)))
    expect(rows).toHaveLength(2)
    expect(rows.find((row) => row.row.endsWith('.main'))).toMatchObject({ reachesNode: true })
    expect(rows.find((row) => row.row.endsWith('.servers'))).not.toHaveProperty('reachesNode')
    const [main, servers] = acceptedRowSources(rows)
    expect(main).toMatchObject({ reachesNode: true })
    expect(servers).not.toHaveProperty('reachesNode')
    // The scheme's own claim, which serves no row, is marked for the declaration as before.
    const addresses = new ProtocolAddresses(BUILTIN_PROTOCOLS)
    followSchemeClaims([sourceOf(entriesOf(declaration))], addresses, () => {})
    expect(addresses.claimedSchemes().find((claim) => claim.scheme === 'mynet')).toMatchObject({ reachesNode: true })
  })

  it('leave a row that says it reads only the network unmarked when the declaration reaches no node, and mark none that says nothing', () => {
    const rows = rowSourcesOf(sourceOf(entriesOf({ ...reader({ net: { https: { connect: ['gateway.example:443'] } } }), loadRows: [ROW, { record: 'ipfs', id: 'servers', note: 'verified', networkOnly: true }] } as unknown as Integration)))
    expect(rows).toHaveLength(2)
    for (const row of rows) expect(row).not.toHaveProperty('reachesNode')
  })

  it('turn the IPFS node on for no one: the row of a protocol that serves another scheme is read in that scheme, so it never counts as Orivon\'s node being used', () => {
    const rows = rowSourcesOf(sourceOf(entriesOf(reader({ net: { tcp: { connect: ['localhost:24451'] } } }))))
    expect(rows[0]).toMatchObject({ record: 'ipfs', scheme: 'mynet', reachesNode: true })
    const order = [...DEFAULT_LOAD_ORDER, { id: rows[0]?.row ?? '', mode: 'on' as const }]
    expect(ipfsNodeRowUsed(order, rows)).toBe(false)
    expect(ipfsGatewaysOn(order, rows)).toBe(false)
  })

  it('drop a mark that is not exactly true when the host checks the rows again', () => {
    const [row] = rowSourcesOf(sourceOf(entriesOf(reader())))
    expect(acceptedRowSources([{ ...row, reachesNode: 'yes' }])[0]).not.toHaveProperty('reachesNode')
  })
})

describe('the rows of a protocol that checks the content of the records it reads', () => {
  it('say so only for a row whose record type the protocol declares as its identity', () => {
    const declaration = { ...reader(), identity: 'ipfs', loadRows: [ROW, { record: 'bzz', id: 'other', mode: 'ask', note: 'verified' }] } as unknown as Integration
    const rows = rowSourcesOf(sourceOf(entriesOf(declaration)))
    expect(rows).toHaveLength(2)
    expect(rows.find((row) => row.row.endsWith('.main'))).toMatchObject({ checksIdentity: true })
    expect(rows.find((row) => row.row.endsWith('.other'))).not.toHaveProperty('checksIdentity')
    expect(acceptedRowSources(rows).find((row) => row.row.endsWith('.main'))).toMatchObject({ checksIdentity: true })
  })

  it('say nothing for a protocol that declares no identity, whatever its rows load', () => {
    const rows = rowSourcesOf(sourceOf(entriesOf(reader())))
    expect(rows).toHaveLength(1)
    expect(rows[0]).not.toHaveProperty('checksIdentity')
  })
})
