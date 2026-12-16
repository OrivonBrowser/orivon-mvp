// A row another integration brings with a server of its own is read by the protocol that lists the row's record type in `readsEndpoints`: it is one of the rows the host is told of,
// shown under the row's own integration, and the call that serves it is told the way to that server (`CallRow.endpoint`) and nothing else.
import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { declaredRowsOf } from '../../../integrations/load-rows.js'
import { add } from '../../../integrations/registry-edit.js'
import type { NewInstalled } from '../../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { accepted, installed, seeded } from '../../../integrations/tests/fixtures.js'
import { DEFAULT_LOAD_ORDER } from '../../../protocols/resolution/load-order.js'
import { acceptedRowSources } from '../../../protocols/verifier-host/scheme-row-source.js'
import { ipfsGatewaysOn, ipfsNodeRowUsed } from '../../../packages/ipfs/main/node-rows.js'
import { protocolProviderOf, protocolRowOf, rowSourcesOf } from '../scheme-claims.js'

const ROW = { record: 'ipfs', id: 'main', mode: 'on', source: 'Mynet', note: 'verified' } as const
const reader = (members: Record<string, unknown> = {}): Integration => ({ type: 'protocol', id: 'reader', name: 'Reader', schemes: ['ipfs'], loadRows: [ROW], readsEndpoints: ['ipfs'], capabilities: { net: { tcp: { connect: ['localhost:24451'] } } }, ...members }) as unknown as Integration
const server = (members: Record<string, unknown> = {}): Integration => ({ type: 'data-gathering', id: 'gw', name: 'Gateway Co', records: ['ipfs'], endpoint: 'https://gateway.example', ...members }) as unknown as Integration

/** The scheme a protocol is installed under: the first it serves. */
const schemeOf = (declaration: Integration): string => (declaration as unknown as { schemes: string[] }).schemes[0] ?? ''

/** The registry's rows for `declaration`, then `others` in order: a protocol with its rows, a server with the records it names. */
function entriesOf (declaration: Integration, ...others: Integration[]): readonly IntegrationEntry[] {
  const inputs: NewInstalled[] = [declaration, ...others].flatMap((each) => each.type === 'protocol'
    ? [installed(each, schemeOf(each)), ...declaredRowsOf(each).map((facts) => installed(each, facts.record, { row: { record: facts.record, ...(facts.rowId === undefined ? {} : { id: facts.rowId }) } }))]
    : each.type === 'data-gathering' ? each.records.map((record) => installed(each, record)) : [])
  return inputs.reduce((all, input) => accepted(add(all, input)), seeded())
}

type Source = ReturnType<typeof sourceOf>
const sourceOf = (entries: readonly IntegrationEntry[], revoked: (entry: IntegrationEntry) => string | undefined = () => undefined) => ({ entries: () => entries, revocationOf: revoked, onChange: () => () => {} })
const endpointRow = (rows: ReturnType<typeof rowSourcesOf>) => rows.find((row) => row.name === 'Gateway Co')

describe('the row an installed server brings, read by the protocol that reads servers', () => {
  it("is one of the rows the host is told of, under the server's own name, and reaches no node however the reader is declared", () => {
    const rows = rowSourcesOf(sourceOf(entriesOf(reader(), server())))
    expect(rows).toHaveLength(2)
    const found = endpointRow(rows)
    expect(found).toMatchObject({ record: 'ipfs', scheme: 'ipfs', name: 'Gateway Co' })
    expect(found).not.toHaveProperty('reachesNode')
    expect(rows.find((row) => row.name === 'Reader')).toMatchObject({ reachesNode: true })
    expect(acceptedRowSources(rows)).toHaveLength(2)
  })

  it("is marked as a server's row, which the host keeps, and is no gateways row of the reader: it only reaches its own server, so it says nothing of public gateways", () => {
    const rows = rowSourcesOf(sourceOf(entriesOf(reader({ loadRows: [ROW, { record: 'ipfs', id: 'servers', note: 'verified', networkOnly: true }] }), server())))
    const found = endpointRow(rows)
    expect(found).toMatchObject({ endpoint: true })
    for (const own of rows.filter((row) => row.name === 'Reader')) expect(own).not.toHaveProperty('endpoint')
    expect(acceptedRowSources(rows).find((row) => row.row === found?.row)).toMatchObject({ endpoint: true })
    const orderOf = (...on: Array<string | undefined>) => [...DEFAULT_LOAD_ORDER, ...rows.map((row) => ({ id: row.row, mode: on.includes(row.row) ? 'on' as const : 'off' as const }))]
    const gateways = rows.find((row) => row.name === 'Reader' && row.reachesNode !== true)?.row
    expect(gateways, 'the reader\'s own network-only row').toBeDefined()
    expect(ipfsGatewaysOn(orderOf(found?.row), rows), 'only a server\'s row is On').toBe(false)
    expect(ipfsGatewaysOn(orderOf(found?.row, gateways), rows), 'the reader\'s own network-only row is On').toBe(true)
    expect(ipfsNodeRowUsed(orderOf(found?.row), rows), 'and it never turns the node on').toBe(false)
  })

  it("never says its reader checks the content, whatever identity the reader declares: the reader's word is on its own rows, and the server's row is read for that server alone", () => {
    const rows = rowSourcesOf(sourceOf(entriesOf(reader({ identity: 'ipfs' }), server())))
    expect(rows).toHaveLength(2)
    expect(rows.find((row) => row.name === 'Reader')).toMatchObject({ checksIdentity: true })
    expect(endpointRow(rows)).toBeDefined()
    expect(endpointRow(rows)).not.toHaveProperty('checksIdentity')
    expect(acceptedRowSources(rows).find((row) => row.name === 'Gateway Co')).not.toHaveProperty('checksIdentity')
  })

  it("is no row when the protocol does not list its record type, is off or is revoked, or when the server is revoked or has no endpoint", () => {
    expect(endpointRow(rowSourcesOf(sourceOf(entriesOf(reader({ readsEndpoints: undefined }), server()))))).toBeUndefined()
    expect(endpointRow(rowSourcesOf(sourceOf(entriesOf(reader({ readsEndpoints: ['bzz'] }), server()))))).toBeUndefined()
    const all = entriesOf(reader(), server())
    expect(endpointRow(rowSourcesOf(sourceOf(all, (entry) => entry.declaration?.id === 'reader' ? 'turned off' : undefined)))).toBeUndefined()
    expect(endpointRow(rowSourcesOf(sourceOf(all, (entry) => entry.declaration?.id === 'gw' ? 'turned off' : undefined)))).toBeUndefined()
    expect(endpointRow(rowSourcesOf(sourceOf(entriesOf(reader(), server({ endpoint: undefined })))))).toBeUndefined()
  })

  describe('whose reader is the protocol that holds the scheme of its record type', () => {
    const third = (members: Record<string, unknown> = {}): Integration => reader({ id: 'third', name: 'Third', schemes: ['mynet'], ...members })
    const readerOf = (entries: readonly IntegrationEntry[], revoked?: (entry: IntegrationEntry) => string | undefined): string | undefined => {
      const source = sourceOf(entries, revoked)
      const handle = endpointRow(rowSourcesOf(source))?.handle
      return handle === undefined ? undefined : protocolProviderOf([source], handle, 'ipfs')
    }

    it('is read by the protocol that holds the scheme, and not by another that lists the record type, whichever was installed first', () => {
      // `third` lists `ipfs` in `readsEndpoints` and was installed before the protocol that holds `ipfs`: it reads none of the rows of that record type.
      expect(readerOf(entriesOf(third(), reader(), server()))).toMatch(/#reader$/)
      expect(endpointRow(rowSourcesOf(sourceOf(entriesOf(third(), reader(), server()))))).toMatchObject({ record: 'ipfs', scheme: 'ipfs' })
      expect(rowSourcesOf(sourceOf(entriesOf(third(), reader(), server()))).filter((row) => row.scheme === 'mynet')).toHaveLength(1)
    })

    it('is read by no one while the protocol that holds the scheme does not list the record type, or no protocol holds it, and by no one else when that protocol is off or revoked', () => {
      expect(endpointRow(rowSourcesOf(sourceOf(entriesOf(third(), reader({ readsEndpoints: undefined }), server()))))).toBeUndefined()
      expect(endpointRow(rowSourcesOf(sourceOf(entriesOf(third(), server()))))).toBeUndefined()
      const all = entriesOf(third(), reader(), server())
      expect(endpointRow(rowSourcesOf(sourceOf(all, (entry) => entry.declaration?.id === 'reader' ? 'turned off' : undefined)))).toBeUndefined()
      expect(endpointRow(rowSourcesOf(sourceOf(all.map((entry) => entry.declaration?.id === 'reader' ? { ...entry, state: 'off' as const } : entry))))).toBeUndefined()
    })
  })

  it("is read by the reader's provider, and the call is told the row's id with no `own`, and the way to the server only from what the browser wires for it", () => {
    const source: Source = sourceOf(entriesOf(reader(), server()))
    const sources = [source]
    const handle = endpointRow(rowSourcesOf(source))?.handle ?? ''
    expect(protocolProviderOf(sources, handle, 'ipfs')).toMatch(/#reader$/)
    const unwired = protocolRowOf(sources, handle, 'ipfs')
    expect(unwired).toEqual({ id: expect.stringMatching(/#gw$/) })
    const fetch = async (): Promise<Response> => new Response('')
    const asked: unknown[] = []
    const wired = protocolRowOf(sources, handle, 'ipfs', (declared) => { asked.push(declared); return { name: declared.name, origin: declared.origin, fetch } })
    // The server's own integration is named by its principal, so the request is made, counted and stopped as that integration's.
    expect(asked).toEqual([{ name: 'Gateway Co', origin: 'https://gateway.example', principal: expect.stringMatching(/^integration:.*#gw$/), site: expect.any(String) }])
    expect(wired).toMatchObject({ id: unwired?.id, endpoint: { name: 'Gateway Co', origin: 'https://gateway.example' } })
    expect(wired).not.toHaveProperty('own')
    // A row of the reader's own declaration is told its own word and no server.
    const own = rowSourcesOf(source).find((row) => row.name === 'Reader')
    expect(protocolRowOf(sources, own?.handle ?? '', 'ipfs', () => { throw new Error('no server for a row of the reader') })).toMatchObject({ own: 'main' })
  })
})
