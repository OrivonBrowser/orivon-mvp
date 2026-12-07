// A principal's code read through the rows a protocol brought: only a row that says it checks the content against the address (`checksIdentity`) is read, and a reader that reports the identity of other
// content than the address names is refused as a source that sent what failed its check. A row another integration brought with an endpoint says neither, so its bytes are no code to read.

import { describe, expect, it } from 'vitest'
import type { LoadRow } from '../../resolution/load-order.js'
import type { MountedSite } from '../../resolution/providers.js'
import { ResolutionError } from '../../resolution/records.js'
import type { SchemeClaim } from '../../scheme-claims.js'
import { MAX_ASKS_PER_PRINCIPAL, byRows } from '../code-rows.js'
import type { SchemeMounter } from '../serve/scheme-mount.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const OTHER = 'bafybeifx7yeb55armcsxwwitkymga5xf53dxiarykms3ygqic223w5sk3m'
const OWN_ROW = 'https://reader.example#reader@ipfs'
const ENDPOINT_ROW = 'https://mirror.example#mirror@ipfs'
const CLAIM: SchemeClaim = { scheme: 'ipfs', followsNames: false, identity: 'ipfs', by: { row: 'pclaim000001', name: 'Mynet reader' } }
/** The claim of the second scheme the same integration serves: a handle of its own, as a claim's handle names its scheme. */
const CLAIM_SECOND: SchemeClaim = { scheme: 'ipns', followsNames: false, identity: 'ipfs', by: { row: 'pclaim000002', name: 'Mynet reader' } }
const source = (row: string, handle: string, checks: boolean) => ({ row, record: 'ipfs', scheme: 'ipfs', handle, claims: [CLAIM.by.row, CLAIM_SECOND.by.row], name: 'Mynet reader', ...(checks ? { checksIdentity: true as const } : {}) })
const order = (...ids: readonly string[]): LoadRow[] => ids.map((id) => ({ id, mode: 'on' as const }))
const siteOf = (identity: string | undefined, more: Partial<MountedSite> = {}): MountedSite => ({ gatherer: 'p00000000001', root: identity === undefined ? undefined : { identity }, pointers: [], open: async () => { throw new Error('not read here') }, ddoc: () => ({ status: 'unchecked', refusals: [] }), ...more })

/** `byRows` over a checking row and a row that does not check; `counts` is main's word on a row, `says` the identity a row's mount reports. `mounted` and `asked` list the rows called and the rows main was asked about. */
function rig (says: (row: string) => string | undefined = () => `cid:${CID}`, counts: (row: string) => boolean = () => true, more: Partial<MountedSite> = {}) {
  const sources = [source(OWN_ROW, 'p00000000own', true), source(ENDPOINT_ROW, 'p0000000end0', false)]
  const handles = new Map(sources.map((each) => [each.handle, each.row]))
  const mounted: string[] = []
  const schemes: string[] = []
  const asked: string[] = []
  const base: SchemeMounter = { mount: async () => { throw new Error('the scheme\'s own claim is never asked') } }
  const mounter = (walked: readonly LoadRow[]) => byRows({
    config: { protocolRows: sources },
    claimOf: (scheme) => scheme === CLAIM_SECOND.scheme ? CLAIM_SECOND : CLAIM,
    answerer: { mount: async (scheme, _name, _partition, _signal, _progress, _scope, _route, via) => { const row = handles.get(via?.by.row ?? '') ?? ''; mounted.push(row); schemes.push(scheme); return siteOf(says(row), more) } },
    readerCounts: async (row) => { asked.push(row); return counts(row) }
  }, base, undefined, () => walked)
  return { mounted, asked, schemes, read: async (walked: readonly LoadRow[], name = CID, signal?: AbortSignal, scheme = 'ipfs') => await mounter(walked).mount(scheme, name, 'code:https://app.example', signal, undefined) }
}

describe('a principal\'s code read through a row that does not check the content', () => {
  it('passes over a row another integration brought, asks main nothing about it, and reads through the next row that checks', async () => {
    const { read, mounted, asked } = rig()
    await read(order(ENDPOINT_ROW, OWN_ROW))
    expect(asked).toEqual([OWN_ROW])
    expect(mounted).toEqual([OWN_ROW])
  })

  it('asks the row under its own scheme for an address of the integration\'s second scheme: main answers a call for a row under that scheme alone', async () => {
    const { read, mounted, schemes } = rig()
    await read(order(OWN_ROW), CID, undefined, 'ipns')
    expect(mounted).toEqual([OWN_ROW])
    expect(schemes).toEqual(['ipfs'])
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

describe('a principal\'s code read after the mount was made', () => {
  const reached: string[] = []
  const reads = {
    open: async (path: string) => { reached.push(`open ${path}`); throw new Error('the site was reached') },
    folder: async (path: string) => { reached.push(`folder ${path}`); return { entries: [] } as never },
    stat: async (path: string) => { reached.push(`stat ${path}`); return { kind: 'file', size: 0 } as never }
  }

  it('asks main again whether the word of the row that checked the content counts, at each read of the mount, so a row rated Level 1 since stops serving code', async () => {
    reached.length = 0
    let rated = true
    const { read, asked } = rig(undefined, () => rated, reads)
    const site = await read(order(OWN_ROW))
    expect(asked).toEqual([OWN_ROW])
    await expect(site.open('/a.js')).rejects.toThrow('the site was reached')
    expect(asked).toEqual([OWN_ROW, OWN_ROW])
    rated = false
    for (const call of [async () => await site.open('/a.js'), async () => await site.folder?.('/'), async () => await site.stat?.('/a.js')]) await expect(call()).rejects.toMatchObject({ failure: 'unverifiable' })
    expect(reached).toEqual(['open /a.js'])
    rated = true
    await expect(site.folder?.('/')).resolves.toEqual({ entries: [] })
    expect(reached).toEqual(['open /a.js', 'folder /'])
  })

})

describe('a principal\'s code read whose ask of main failed or was stopped', () => {
  const reads = {
    open: async () => { throw new Error('the site was reached') },
    folder: async () => ({ entries: [] }) as never,
    stat: async () => ({ kind: 'file', size: 0 }) as never
  }

  it('says the word does not count now, never that the providers rate the reader at Level 1, when main said so at a read of the mount', async () => {
    let rated = true
    const { read } = rig(undefined, () => rated, reads)
    const site = await read(order(OWN_ROW))
    rated = false
    const refused = await site.open('/a.js').catch((error: unknown) => error)
    expect(refused).toMatchObject({ failure: 'unverifiable', message: expect.stringContaining('does not count now') })
    expect((refused as Error).message).not.toContain('Level 1')
  })

  it('is unavailable, not unverifiable, when the read was stopped while main was asked: a cancelled read says it was stopped', async () => {
    const stopping = new AbortController()
    const { read } = rig(undefined, () => !stopping.signal.aborted, reads)
    const site = await read(order(OWN_ROW))
    stopping.abort()
    await expect(site.open('/a.js', undefined, stopping.signal)).rejects.toMatchObject({ failure: 'unavailable' })
    await expect(site.folder?.('/', stopping.signal)).rejects.toMatchObject({ failure: 'unavailable' })
    await expect(site.stat?.('/a.js', stopping.signal)).rejects.toMatchObject({ failure: 'unavailable' })
  })

  it('is unavailable when the read was stopped before a row was chosen, and says nothing of a rating', async () => {
    const stopping = new AbortController()
    stopping.abort()
    const { read } = rig(undefined, () => false)
    const refused = await read(order(OWN_ROW), CID, stopping.signal).catch((error: unknown) => error)
    expect(refused).toMatchObject({ failure: 'unavailable' })
    expect((refused as Error).message).not.toContain('Level 1')
  })

  it('says the choice of a row found no word that counts now, not that a rating is Level 1, when the ask failed or timed out', async () => {
    const refused = await rig(undefined, () => false).read(order(OWN_ROW)).catch((error: unknown) => error)
    expect(refused).toMatchObject({ failure: 'unverifiable', message: expect.stringContaining('counts now') })
    expect((refused as Error).message).not.toContain('Level 1')
  })
})

describe('the asks one principal\'s reads have waiting on main', () => {
  const blocked: Array<() => void> = []
  /** `byRows` whose ask of main waits until the test lets it go; `waiting` counts the asks main has not answered. */
  function gated () {
    const sources = [source(OWN_ROW, 'p00000000own', true)]
    let waiting = 0
    let holding = false
    const readerCounts = async (): Promise<boolean> => {
      if (!holding) return true
      waiting++
      await new Promise<void>((resolve) => { blocked.push(resolve) })
      waiting--
      return true
    }
    const mounter = byRows({
      config: { protocolRows: sources },
      claimOf: () => CLAIM,
      answerer: { mount: async () => siteOf(`cid:${CID}`, { open: async () => { throw new Error('the site was reached') } }) },
      readerCounts: async (row) => { void row; return await readerCounts() }
    }, { mount: async () => { throw new Error('never') } }, undefined, () => order(OWN_ROW))
    return { mounter, waiting: () => waiting, hold: () => { holding = true } }
  }
  const release = (): void => { for (const go of blocked.splice(0)) go() }

  it('holds each principal to a share of the questions main is asked at once, so one principal\'s burst of reads leaves the rest to the others', async () => {
    const { mounter, waiting, hold } = gated()
    const sitesOf = async (partition: string) => await mounter.mount('ipfs', CID, partition, undefined, undefined)
    const burst = await sitesOf('code:https://burst.example')
    const other = await sitesOf('code:https://other.example')
    hold()

    const reads = Array.from({ length: MAX_ASKS_PER_PRINCIPAL + 6 }, async () => await burst.open('/a.js').catch((error: unknown) => error))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(waiting(), 'a principal\'s asks waiting on main stop at its share').toBe(MAX_ASKS_PER_PRINCIPAL)

    const beside = other.open('/a.js').catch((error: unknown) => error)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(waiting(), 'another principal is asked at once').toBe(MAX_ASKS_PER_PRINCIPAL + 1)

    for (let round = 0; round < 4; round++) { release(); await new Promise((resolve) => setTimeout(resolve, 5)) }
    await Promise.all([...reads, beside])
    expect(waiting()).toBe(0)
  })
})

