// A row another integration brings with a server of its own is read by the protocol that lists the row's record type in `readsEndpoints`: it is one of the rows the host is told of,
// shown under the row's own integration, and the call that serves it is told the way to that server (`CallRow.endpoint`) and nothing else.
import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { declaredRowsOf } from '../../../integrations/load-rows.js'
import { add } from '../../../integrations/registry-edit.js'
import type { NewInstalled } from '../../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { accepted, installed, seeded } from '../../../integrations/tests/fixtures.js'
import { acceptedRowSources } from '../../../protocols/verifier-host/scheme-row-source.js'
import { protocolProviderOf, protocolRowOf, rowSourcesOf } from '../scheme-claims.js'

const ROW = { record: 'ipfs', id: 'main', mode: 'on', source: 'Mynet', note: 'verified' } as const
const reader = (members: Record<string, unknown> = {}): Integration => ({ type: 'protocol', id: 'reader', name: 'Reader', schemes: ['mynet'], loadRows: [ROW], readsEndpoints: ['ipfs'], capabilities: { net: { tcp: { connect: ['localhost:24451'] } } }, ...members }) as unknown as Integration
const server = (members: Record<string, unknown> = {}): Integration => ({ type: 'data-gathering', id: 'gw', name: 'Gateway Co', records: ['ipfs'], endpoint: 'https://gateway.example', ...members }) as unknown as Integration

function entriesOf (declaration: Integration, ...others: Integration[]): readonly IntegrationEntry[] {
  const inputs: NewInstalled[] = [
    installed(declaration, 'mynet'),
    ...declaredRowsOf(declaration).map((facts) => installed(declaration, facts.record, { row: { record: facts.record, ...(facts.rowId === undefined ? {} : { id: facts.rowId }) } })),
    ...others.flatMap((other) => other.type === 'data-gathering' ? other.records.map((record) => installed(other, record)) : [])
  ]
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
    expect(found).toMatchObject({ record: 'ipfs', scheme: 'mynet', name: 'Gateway Co' })
    expect(found).not.toHaveProperty('reachesNode')
    expect(rows.find((row) => row.name === 'Reader')).toMatchObject({ reachesNode: true })
    expect(acceptedRowSources(rows)).toHaveLength(2)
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

  it("is read by the reader's provider, and the call is told the row's id with no `own`, and the way to the server only from what the browser wires for it", () => {
    const source: Source = sourceOf(entriesOf(reader(), server()))
    const sources = [source]
    const handle = endpointRow(rowSourcesOf(source))?.handle ?? ''
    expect(protocolProviderOf(sources, handle, 'mynet')).toMatch(/#reader$/)
    const unwired = protocolRowOf(sources, handle, 'mynet')
    expect(unwired).toEqual({ id: expect.stringMatching(/#gw$/) })
    const fetch = async (): Promise<Response> => new Response('')
    const asked: unknown[] = []
    const wired = protocolRowOf(sources, handle, 'mynet', (declared) => { asked.push(declared); return { name: declared.name, origin: declared.origin, fetch } })
    expect(asked).toEqual([{ name: 'Gateway Co', origin: 'https://gateway.example', site: expect.any(String) }])
    expect(wired).toMatchObject({ id: unwired?.id, endpoint: { name: 'Gateway Co', origin: 'https://gateway.example' } })
    expect(wired).not.toHaveProperty('own')
    // A row of the reader's own declaration is told its own word and no server.
    const own = rowSourcesOf(source).find((row) => row.name === 'Reader')
    expect(protocolRowOf(sources, own?.handle ?? '', 'mynet', () => { throw new Error('no server for a row of the reader') })).toMatchObject({ own: 'main' })
  })
})
