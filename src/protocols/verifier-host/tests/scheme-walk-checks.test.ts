// What a website's typed address of a scheme whose protocol brought rows is said to have been checked by: the reader's own word that it hashed the content against the address, believed only
// for a row whose protocol declares the record type its identity, only when the identity it reported is the one the address names, and named on the answer (`ServedFrom.checkedBy`) so that
// what the reader is rated at limits what the page shows. A reader that reported nothing, another identity, or is not a checking row leaves the page not checked.

import { describe, expect, it } from 'vitest'
import type { LoadRow } from '../../resolution/load-order.js'
import { NO_PROGRESS } from '../../resolution/progress.js'
import type { MountedSite, ServedFrom } from '../../resolution/providers.js'
import { ResolutionError } from '../../resolution/records.js'
import type { SchemeClaim } from '../../scheme-claims.js'
import { throughRows } from '../scheme-walk.js'
import { schemeRecord } from '../serve/scheme-mount.js'
import type { SchemeHost, SchemeMounter, SchemeWalk } from '../serve/scheme-mount.js'
import { keyRecordOf } from '../typed-address.js'
import { ipfsContent, ipnsKey } from '../../resolution/tests/content-pointers.test-helpers.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const OTHER = 'bafybeifx7yeb55armcsxwwitkymga5xf53dxiarykms3ygqic223w5sk3m'
const KEY = 'k51qzi5uqu5dh5cst47qh9hqj7d4qcriblas3khgrekrinvp2hqmth7qf59p5h'
const ROW = 'https://reader.example#reader@ipfs'
const SECOND = 'https://reader.example#reader@ipfs-second'
const CLAIM: SchemeClaim = { scheme: 'ipfs', followsNames: false, identity: 'ipfs', by: { row: 'pclaim000001', name: 'Mynet reader' } }
const source = (row: string, checks: boolean) => ({ row, record: 'ipfs', scheme: 'ipfs', handle: `p${row.length.toString().padStart(11, '0')}`, claims: [CLAIM.by.row], name: 'Mynet reader', ...(checks ? { checksIdentity: true as const } : {}) })
const order = (...ids: readonly string[]): LoadRow[] => ids.map((id) => ({ id, mode: 'on' as const }))
const walkOf = (rows: readonly LoadRow[], extra: Partial<SchemeWalk> = {}): SchemeWalk => ({ order: rows, deadlineAt: Date.now() + 10_000, consent: () => false, ...extra })

/** A site as a row's mount makes it: `identity` is what the row says it reads, if it says. */
const siteOf = (identity: string | undefined): MountedSite => ({ gatherer: 'p00000000001', root: identity === undefined ? undefined : { identity }, pointers: [], open: async () => { throw new Error('not read here') }, ddoc: () => ({ status: 'unchecked', refusals: [] }) })

/** The mounter of `throughRows` over rows each marked as checking or not, whose mounts say `says` (a row in `failing` cannot serve); `asked` lists the rows each call was made for. */
function rig (rows: ReadonlyArray<readonly [string, boolean]>, says: (row: string) => string | undefined, failing: ReadonlySet<string> = new Set()) {
  const sources = rows.map(([row, checks]) => source(row, checks))
  const handles = new Map(sources.map((each) => [each.handle, each.row]))
  const asked: string[] = []
  const base: SchemeMounter = { mount: async () => { throw new Error('the scheme\'s own claim is never asked') } }
  const mounter = throughRows({
    config: { protocolRows: sources },
    claimOf: () => CLAIM,
    answerer: { mount: async (_scheme, _name, _partition, _signal, _progress, _scope, _route, via) => { const row = handles.get(via?.by.row ?? '') ?? ''; asked.push(row); if (failing.has(row)) throw new ResolutionError('unavailable', 'cannot serve'); return siteOf(says(row)) } }
  }, base, undefined)
  return { asked, through: async (name: string, walk: SchemeWalk) => await (mounter.through as NonNullable<SchemeMounter['through']>)('ipfs', name, undefined, undefined, undefined, undefined, walk) }
}

describe('what the integration said of why it could not serve', () => {
  const SAYS = 'The last record of this address ended.'
  const askedNext: readonly LoadRow[] = [{ id: ROW, mode: 'on' }, { id: SECOND, mode: 'ask' }]
  const failing = (over: { readonly name?: string, readonly said?: (row: string) => string } = {}) => {
    const sources = [source(ROW, true), source(SECOND, true)].map((each) => ({ ...each, name: over.name ?? each.name }))
    const rowOf = new Map(sources.map((each) => [each.handle, each.row]))
    const mounter = throughRows({
      config: { protocolRows: sources },
      claimOf: () => CLAIM,
      answerer: { mount: async (...args) => { throw new ResolutionError('unavailable', 'cannot serve', false, (over.said ?? (() => SAYS))(rowOf.get(args[7]?.by.row ?? '') ?? '')) } }
    }, { mount: async () => { throw new Error('never asked') } }, undefined)
    return async (rows: readonly LoadRow[]) => await (mounter.through as NonNullable<SchemeMounter['through']>)('ipfs', CID, undefined, undefined, undefined, undefined, walkOf(rows))
  }

  it('stays on the page that offers the next row, and on the one when every row failed: the first row\'s words', async () => {
    await expect(failing()(askedNext)).rejects.toMatchObject({ row: SECOND, said: SAYS })
    await expect(failing({ said: (row) => row === ROW ? SAYS : 'another reason' })(order(ROW, SECOND))).rejects.toMatchObject({ failure: 'unavailable', said: SAYS })
  })

  it('is left out when another integration\'s row said it, since the page would show it as this one\'s words', async () => {
    const error = await failing({ name: 'Somebody else' })(order(ROW, SECOND)).catch((thrown: unknown) => thrown)
    expect(error).toMatchObject({ failure: 'unavailable' })
    expect((error as ResolutionError).said).toBeUndefined()
  })
})

describe('the key a typed address names', () => {
  it('is the key as the address spells it, in the record a name that leads to a key holds, when the claim\'s addresses are of the record type of keys', () => {
    expect(keyRecordOf(CLAIM, KEY)).toEqual({ key: KEY, record: { type: 'contenthash', pointer: ipnsKey(KEY), provenance: { via: 'address' } } })
  })

  it('is none for a content id, a DNS name or a word, for a claim with no record type, and for a claim whose addresses are of another record type', () => {
    for (const name of [CID, 'docs.example', 'hello', '']) expect(keyRecordOf(CLAIM, name), name).toBeUndefined()
    const { identity: _identity, ...withoutIdentity } = CLAIM
    expect(keyRecordOf(withoutIdentity, KEY)).toBeUndefined()
    expect(keyRecordOf({ ...CLAIM, identity: 'bzz' }, KEY)).toBeUndefined()
  })
})

describe('a typed address read through a row that checks the identity of its content', () => {
  it('is checked, by that row, when the row reports the identity the address names', async () => {
    const { through } = rig([[ROW, true]], () => `cid:${CID}`)
    const site = await through(CID, walkOf(order(ROW)))
    expect(site.servedFrom).toMatchObject({ checks: 'verified', record: 'ipfs', checkedBy: { id: ROW, name: 'IPFS Mynet reader' } })
  })

  it('records the address itself as the first hop of a page it checked, the content id a pin of the install keeps', async () => {
    const { through } = rig([[ROW, true]], () => `cid:${CID}`)
    const site = await through(CID, walkOf(order(ROW)))
    expect(site.pointers).toEqual([{ step: 'contenthash', name: CID, pointer: ipfsContent(CID), provenance: { via: 'address' } }])
  })

  it('records no hop for a page it did not check, nor for an address that is not a content id', async () => {
    const unchecked = await rig([[ROW, false]], () => `cid:${CID}`).through(CID, walkOf(order(ROW)))
    expect(unchecked.pointers).toEqual([])
    expect(unchecked.servedFrom?.record).toBeUndefined()
    const named = await rig([[ROW, true]], () => `cid:${CID}`).through('hello', walkOf(order(ROW)))
    expect(named.pointers).toEqual([])
  })

  it('names the row that served it when an earlier row could not', async () => {
    const { through, asked } = rig([[ROW, true], [SECOND, true]], () => `cid:${CID}`, new Set([ROW]))
    const site = await through(CID, walkOf(order(ROW, SECOND)))
    expect(asked).toEqual([ROW, SECOND])
    expect(site.servedFrom).toMatchObject({ checks: 'verified', checkedBy: { id: SECOND } })
  })

  it('is not checked when the row reported no identity: nothing says what it read', async () => {
    const { through } = rig([[ROW, true]], () => undefined)
    const site = await through(CID, walkOf(order(ROW)))
    expect(site.servedFrom?.checks).not.toBe('verified')
    expect(site.servedFrom?.checkedBy).toBeUndefined()
  })

  it('is refused, as a source that sent what failed its check, when the row reported the identity of other content than the address names', async () => {
    const { through, asked } = rig([[ROW, true]], () => `cid:${OTHER}`)
    await expect(through(CID, walkOf(order(ROW)))).rejects.toMatchObject({ failure: 'unverifiable', sourceFault: true, message: expect.stringContaining('its report of what it loaded was refused') })
    expect(asked).toEqual([ROW])
  })

  it('goes on to the next row when a row reported another identity, and the next one that reports the right one is checked by itself', async () => {
    const { through, asked } = rig([[ROW, true], [SECOND, true]], (row) => row === ROW ? `cid:${OTHER}` : `cid:${CID}`)
    const site = await through(CID, walkOf(order(ROW, SECOND)))
    expect(asked).toEqual([ROW, SECOND])
    expect(site.servedFrom).toMatchObject({ checks: 'verified', checkedBy: { id: SECOND } })
  })

  it('is refused for a row that does not say it checks, as a name\'s walk refuses every source that reports an identity the record does not allow', async () => {
    const { through } = rig([[ROW, false]], () => `cid:${OTHER}`)
    await expect(through(CID, walkOf(order(ROW)))).rejects.toMatchObject({ failure: 'unverifiable', sourceFault: true })
  })

  it('is not checked when the address is not the identity itself, whatever the row reports', async () => {
    const { through } = rig([[ROW, true]], () => `cid:${CID}`)
    const site = await through('hello', walkOf(order(ROW)))
    expect(site.servedFrom?.checks).not.toBe('verified')
    expect(site.servedFrom?.checkedBy).toBeUndefined()
  })
})

describe('a typed key read through a row that checks the identity of its content', () => {
  it('is the reader\'s word and no check of the bytes: unchecked, naming the reader whose rating limits the page, with the key as the first hop a pin keeps the content by', async () => {
    const { through } = rig([[ROW, true]], () => `cid:${CID}`)
    const site = await through(KEY, walkOf(order(ROW)))
    expect(site.servedFrom).toEqual({ checks: 'unchecked', record: 'ipfs', keyedBy: { id: ROW, name: 'IPFS Mynet reader' } })
    expect(site.pointers).toEqual([{ step: 'contenthash', name: KEY, pointer: ipnsKey(KEY), provenance: { via: 'address' } }])
  })

  it('names no reader and records no hop when the row does not say it checks, or reported no identity', async () => {
    for (const rigged of [rig([[ROW, false]], () => `cid:${CID}`), rig([[ROW, true]], () => undefined)]) {
      const site = await rigged.through(KEY, walkOf(order(ROW)))
      expect(site.servedFrom?.keyedBy).toBeUndefined()
      expect(site.pointers).toEqual([])
    }
  })

  it('names the row that served it when an earlier row could not', async () => {
    const { through } = rig([[ROW, true], [SECOND, true]], () => `cid:${CID}`, new Set([ROW]))
    const site = await through(KEY, walkOf(order(ROW, SECOND)))
    expect(site.servedFrom).toMatchObject({ checks: 'unchecked', keyedBy: { id: SECOND } })
  })

  it('is no key when the address is a DNS name or a word that names none', async () => {
    for (const name of ['docs.example', 'hello']) {
      const site = await rig([[ROW, true]], () => `cid:${CID}`).through(name, walkOf(order(ROW)))
      expect(site.servedFrom?.keyedBy).toBeUndefined()
      expect(site.pointers).toEqual([])
    }
  })
})

describe('a typed address read through a row that does not say it checks the identity', () => {
  it('is not checked, though it reports the very identity the address names', async () => {
    const { through } = rig([[ROW, false]], () => `cid:${CID}`)
    const site = await through(CID, walkOf(order(ROW)))
    expect(site.servedFrom?.checks).not.toBe('verified')
    expect(site.servedFrom?.checkedBy).toBeUndefined()
  })
})

describe('a site\'s own choice of a row, for a typed address', () => {
  const askRow = (...ids: ReadonlyArray<readonly [string, 'on' | 'ask' | 'off']>): LoadRow[] => ids.map(([id, mode]) => ({ id, mode }))

  it('asks first, and reads nothing before the person\'s yes, when the row it picked is on Ask and another row is On', async () => {
    const { through, asked } = rig([[ROW, true], [SECOND, true]], () => `cid:${CID}`)
    await expect(through(CID, walkOf(askRow([ROW, 'on'], [SECOND, 'ask']), { prefer: SECOND }))).rejects.toMatchObject({ row: SECOND })
    expect(asked).toEqual([])
  })

  it('reads through the row it picked on Ask once the person said yes, before the other rows', async () => {
    const { through, asked } = rig([[ROW, true], [SECOND, true]], () => `cid:${CID}`)
    const site = await through(CID, walkOf(askRow([ROW, 'on'], [SECOND, 'ask']), { prefer: SECOND, consent: (row) => row === SECOND }))
    expect(asked).toEqual([SECOND])
    expect(site.servedFrom).toMatchObject({ checks: 'verified', checkedBy: { id: SECOND } })
  })

  it('reads a row it picked that the person has On first, and never one the person has Off', async () => {
    const on = rig([[ROW, true], [SECOND, true]], () => `cid:${CID}`)
    await on.through(CID, walkOf(askRow([ROW, 'on'], [SECOND, 'on']), { prefer: SECOND }))
    expect(on.asked).toEqual([SECOND])
    const off = rig([[ROW, true], [SECOND, true]], () => `cid:${CID}`)
    await off.through(CID, walkOf(askRow([ROW, 'on'], [SECOND, 'off']), { prefer: SECOND }))
    expect(off.asked).toEqual([ROW])
  })
})

describe('the record a typed address becomes', () => {
  const at: SchemeHost = { scheme: 'ipfs', name: CID, claim: CLAIM }
  const recordOf = (servedFrom: ServedFrom | undefined) => schemeRecord({ ...siteOf(`cid:${CID}`), ...(servedFrom === undefined ? {} : { servedFrom }) }, at, 1, NO_PROGRESS).site.servedFrom
  const CHECKER = { id: ROW, name: 'IPFS Mynet reader' }

  it('keeps the word of the walk that a row checked it, with the row, and files it under the scheme\'s row as before', () => {
    expect(recordOf({ checks: 'verified', checkedBy: CHECKER })).toEqual({ source: 'pclaim000001', checks: 'verified', checkedBy: CHECKER })
  })

  it('keeps the record type the walk read the address as, which the pin of an install checks the hop against', () => {
    expect(recordOf({ checks: 'verified', record: 'ipfs', checkedBy: CHECKER })).toEqual({ source: 'pclaim000001', record: 'ipfs', checks: 'verified', checkedBy: CHECKER })
    expect(recordOf({ checks: 'unchecked', record: 'ipfs' })).toEqual({ source: 'pclaim000001', checks: 'unchecked' })
  })

  it('keeps the reader of a key and the record type, which the pin of an install checks the key\'s hop against', () => {
    expect(recordOf({ checks: 'unchecked', record: 'ipfs', keyedBy: CHECKER })).toEqual({ source: 'pclaim000001', record: 'ipfs', checks: 'unchecked', keyedBy: CHECKER })
  })

  it('is never checked without the row that checked it, which no level could then limit', () => {
    expect(recordOf({ checks: 'verified' })).toEqual({ source: 'pclaim000001', checks: 'unchecked' })
  })

  it('is not checked when the walk said nothing', () => {
    expect(recordOf(undefined)).toEqual({ source: 'pclaim000001', checks: 'unchecked' })
    expect(recordOf({ checks: 'unchecked', checkedBy: CHECKER })).toEqual({ source: 'pclaim000001', checks: 'unchecked' })
  })
})

describe('a typed address whose load ran out of time while a row was still working', () => {
  /** A row that never answers, and the load's own signal ending after a moment. */
  const slow = async (rows: readonly LoadRow[]): Promise<unknown> => {
    const load = new AbortController()
    const mounter = throughRows({
      config: { protocolRows: [source(ROW, true), source(SECOND, true)] },
      claimOf: () => CLAIM,
      answerer: { mount: async (_scheme, _name, _partition, signal) => await new Promise<never>((_resolve, reject) => { signal?.addEventListener('abort', () => { reject(signal.reason as Error) }, { once: true }) }) }
    }, { mount: async () => { throw new Error('never asked') } }, undefined)
    setTimeout(() => { load.abort() }, 10)
    return await (mounter.through as NonNullable<SchemeMounter['through']>)('ipfs', CID, undefined, load.signal, undefined, undefined, walkOf(rows)).catch((error: unknown) => error)
  }

  it('offers the row set to Ask, as a name\'s walk does', async () => {
    expect(await slow([{ id: ROW, mode: 'on' }, { id: SECOND, mode: 'ask' }])).toMatchObject({ row: SECOND })
  })

  it('says what was tried when no row is set to Ask', async () => {
    expect(await slow(order(ROW, SECOND))).toMatchObject({ failure: 'unavailable', message: expect.stringContaining('the time for this load ran out') })
  })
})
