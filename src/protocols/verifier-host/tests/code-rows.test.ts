// A principal's code read through the rows a protocol brought: only a row that says it checks the content against the address (`checksIdentity`) is read, and a reader that reports the identity of other
// content than the address names is refused as a source that sent what failed its check. A row another integration brought with an endpoint says neither, so its bytes are no code to read.

import { describe, expect, it } from 'vitest'
import type { LoadRow } from '../../resolution/load-order.js'
import type { MountedSite } from '../../resolution/providers.js'
import { ResolutionError } from '../../resolution/records.js'
import type { SchemeClaim } from '../../scheme-claims.js'
import { byRows } from '../code-rows.js'
import type { SchemeMounter } from '../serve/scheme-mount.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const OTHER = 'bafybeifx7yeb55armcsxwwitkymga5xf53dxiarykms3ygqic223w5sk3m'
const OWN_ROW = 'https://reader.example#reader@ipfs'
const ENDPOINT_ROW = 'https://mirror.example#mirror@ipfs'
const CLAIM: SchemeClaim = { scheme: 'ipfs', followsNames: false, identity: 'ipfs', by: { row: 'pclaim000001', name: 'Mynet reader' } }
const source = (row: string, handle: string, checks: boolean) => ({ row, record: 'ipfs', scheme: 'ipfs', handle, claim: CLAIM.by.row, name: 'Mynet reader', ...(checks ? { checksIdentity: true as const } : {}) })
const order = (...ids: readonly string[]): LoadRow[] => ids.map((id) => ({ id, mode: 'on' as const }))
const siteOf = (identity: string | undefined): MountedSite => ({ gatherer: 'p00000000001', root: identity === undefined ? undefined : { identity }, pointers: [], open: async () => { throw new Error('not read here') }, ddoc: () => ({ status: 'unchecked', refusals: [] }) })

/** `byRows` over a checking row and a row that does not check; `counts` is main's word on a row, `says` the identity a row's mount reports. `mounted` and `asked` list the rows called and the rows main was asked about. */
function rig (says: (row: string) => string | undefined = () => `cid:${CID}`, counts: (row: string) => boolean = () => true) {
  const sources = [source(OWN_ROW, 'p00000000own', true), source(ENDPOINT_ROW, 'p0000000end0', false)]
  const handles = new Map(sources.map((each) => [each.handle, each.row]))
  const mounted: string[] = []
  const asked: string[] = []
  const base: SchemeMounter = { mount: async () => { throw new Error('the scheme\'s own claim is never asked') } }
  const mounter = (walked: readonly LoadRow[]) => byRows({
    config: { protocolRows: sources },
    claimOf: () => CLAIM,
    answerer: { mount: async (_scheme, _name, _partition, _signal, _progress, _scope, _route, via) => { const row = handles.get(via?.by.row ?? '') ?? ''; mounted.push(row); return siteOf(says(row)) } },
    readerCounts: async (row) => { asked.push(row); return counts(row) }
  }, base, undefined, () => walked)
  return { mounted, asked, read: async (walked: readonly LoadRow[], name = CID) => await mounter(walked).mount('ipfs', name, 'code:https://app.example', undefined, undefined) }
}

describe('a principal\'s code read through a row that does not check the content', () => {
  it('passes over a row another integration brought, asks main nothing about it, and reads through the next row that checks', async () => {
    const { read, mounted, asked } = rig()
    await read(order(ENDPOINT_ROW, OWN_ROW))
    expect(asked).toEqual([OWN_ROW])
    expect(mounted).toEqual([OWN_ROW])
  })

  it('answers unverifiable, and reads nothing, when every row the person has On is one that does not check', async () => {
    const { read, mounted, asked } = rig()
    await expect(read(order(ENDPOINT_ROW))).rejects.toMatchObject({ failure: 'unverifiable' })
    expect(asked).toEqual([])
    expect(mounted).toEqual([])
  })

  it('still answers unavailable when the person has no row of the claim On', async () => {
    const { read, mounted } = rig()
    await expect(read([{ id: OWN_ROW, mode: 'off' }, { id: ENDPOINT_ROW, mode: 'off' }])).rejects.toMatchObject({ failure: 'unavailable' })
    expect(mounted).toEqual([])
  })
})

describe('a principal\'s code read through a row that reports an identity', () => {
  it('returns what the row loaded when it reports the identity the address names', async () => {
    expect((await rig(() => `cid:${CID}`).read(order(OWN_ROW))).root).toEqual({ identity: `cid:${CID}` })
  })

  it('is refused, as a source that sent what failed its check, when the row reports no identity at all: the page\'s walk and a fetch call such bytes not checked, so they are no code to read', async () => {
    const { read, mounted } = rig(() => undefined)
    const refused = await read(order(OWN_ROW)).catch((error: unknown) => error)
    expect(refused).toBeInstanceOf(ResolutionError)
    expect(refused).toMatchObject({ failure: 'unverifiable', sourceFault: true, message: expect.stringContaining('names no identity') })
    expect(mounted).toEqual([OWN_ROW])
  })

  it('is refused, as a source that sent what failed its check, when the row reports the identity of other content than the address names', async () => {
    const { read, mounted } = rig(() => `cid:${OTHER}`)
    const refused = await read(order(OWN_ROW)).catch((error: unknown) => error)
    expect(refused).toBeInstanceOf(ResolutionError)
    expect(refused).toMatchObject({ failure: 'unverifiable', sourceFault: true, message: expect.stringContaining('its report of what it loaded was refused') })
    expect(mounted).toEqual([OWN_ROW])
  })

  it('is refused for a report that is no identifier of the record type at all', async () => {
    await expect(rig(() => 'not-an-identity').read(order(OWN_ROW))).rejects.toMatchObject({ failure: 'unverifiable', sourceFault: true })
  })
})
