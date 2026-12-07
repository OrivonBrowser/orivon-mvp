import { describe, expect, it } from 'vitest'
import { badgeOf, installedNote, ipfsNodeInUse, isLoader, leadOf, leavesRecommendedOrder, loadOrderRowsOf, loaderCount, noteOf, originOf, recommendedRowsOf, servesOf, sourceNameOf } from '../shared/load-order-model.js'
import { IPFS_DECLARATION } from '../../../packages/ipfs/integration/declaration.js'
import type { SummaryRow } from '../shared/load-order-model.js'
import type { LoadOrderRow } from '../shared/load-order-model.js'

/** The Swarm reader is the row of the Swarm package, so its id is an installed row's. */
const SWARM_ROW = 'https://swarm.orivon.eth#swarm@bzz'

const row = (over: Partial<LoadOrderRow> = {}): LoadOrderRow => ({ id: 'https://source.example#mirror', mode: 'on', name: 'Example mirror', kind: 'ipfs', site: 'source.example', endpoint: 'https://gateway.example', builtIn: false, ...over })
/** A row with none of the named fields, which a row from the page leaves out and does not set to undefined. */
const without = (...fields: Array<'site' | 'endpoint'>): LoadOrderRow => {
  const { site, endpoint, ...rest } = row()
  return { ...rest, ...(!fields.includes('site') && site !== undefined && { site }), ...(!fields.includes('endpoint') && endpoint !== undefined && { endpoint }) }
}

describe('what the table says of a row an installed integration brought', () => {
  it('says an IPFS or Swarm row asking a server is verified, and which server learns what is opened', () => {
    expect(installedNote(row())).toBe('Verified. Brought by source.example; gateway.example sees which content you open')
    expect(installedNote(row({ kind: 'bzz', endpoint: 'https://bee.example:1633' }))).toBe('Verified. Brought by source.example; bee.example:1633 sees which content you open')
  })

  it('says only who brought a row that asks no server, or loads another kind of record', () => {
    expect(installedNote(without('endpoint'))).toBe('Brought by source.example')
    expect(installedNote(row({ kind: 'arw' }))).toBe('Brought by source.example')
    expect(installedNote(without('site', 'endpoint'))).toBe('An integration you added')
  })

  it('does not call a row verified for an endpoint it cannot read', () => {
    expect(installedNote(row({ endpoint: 'not a url' }))).toBe('Brought by source.example')
  })
})

describe('whether the IPFS node is in use', () => {
  const fact = (id: string, mode: SummaryRow['mode'], extra: Partial<SummaryRow> = {}): SummaryRow => ({ id, mode, name: id, ...extra })
  const NODE = 'https://reader.example#ipfs@ipfs.node'
  const GATEWAYS = 'https://reader.example#ipfs@ipfs.gateways'
  /** The rows of an IPFS reader as main summarises them: the node row reaches a node, the gateways row reads only the network. */
  const rows = (node: SummaryRow['mode'], gateways: SummaryRow['mode']): SummaryRow[] => [fact('owner', 'on'), fact(NODE, node, { reachesNode: true }), fact(GATEWAYS, gateways), fact('https', 'on')]

  it('is in use while a row that reaches a node is On or Ask, whatever its id', () => {
    expect(ipfsNodeInUse(rows('on', 'ask'))).toBe(true)
    expect(ipfsNodeInUse(rows('ask', 'on'))).toBe(true)
    expect(ipfsNodeInUse([fact('https://another.example#reader@node-only', 'on', { reachesNode: true })])).toBe(true)
  })

  it('is not in use with the node row Off, the gateways On or not', () => {
    expect(ipfsNodeInUse(rows('off', 'on'))).toBe(false)
    expect(ipfsNodeInUse(rows('off', 'ask'))).toBe(false)
  })

  it('is not in use when no row reaches a node: the package is removed or its row is not in the registry yet, and a row that only reads the network is no node', () => {
    expect(ipfsNodeInUse([])).toBe(false)
    expect(ipfsNodeInUse([fact('owner', 'on'), fact('swarm-node', 'on'), fact('https', 'on')])).toBe(false)
    expect(ipfsNodeInUse([fact(GATEWAYS, 'on')])).toBe(false)
    expect(ipfsNodeInUse([fact('ipfs-node', 'on')]), 'a word of an earlier build says nothing of the rows now').toBe(false)
  })
})

describe('loadOrderRowsOf', () => {
  const builtIn = { id: 'builtin:load-https', key: 'https', type: 'data-gathering', state: 'on', order: 1, builtIn: true, name: 'HTTPS' }

  it('carries the mark the providers gave a source, so the table draws it beside the source', () => {
    const mark = { level: 4, by: 'Attila' } as const
    const [row] = loadOrderRowsOf([{ ...builtIn, mark }])
    expect(row?.mark).toEqual(mark)
    const [unjudged] = loadOrderRowsOf([{ ...builtIn, mark: { level: null, why: 'no-score' } }])
    expect(unjudged?.mark).toEqual({ level: null, why: 'no-score' })
  })

  it('leaves the field out of a source with no mark, and of the place of a record type no source gathers', () => {
    expect('mark' in (loadOrderRowsOf([builtIn])[0] ?? {})).toBe(false)
    const gap = { id: 'gap:arw', key: 'arw', type: 'data-gathering', state: 'off', order: 9, builtIn: true, name: 'Arweave', placeholder: true }
    const rows = loadOrderRowsOf([builtIn, gap])
    expect(rows.map((each) => each.gap)).toEqual([undefined, 'arw'])
    expect('mark' in (rows[1] ?? {})).toBe(false)
  })

  it('carries the endpoint of an installed row with the site that brought it', () => {
    const source = { id: 'https://source.example#mirror', key: 'ipfs', type: 'data-gathering', state: 'on', order: 4, builtIn: false, name: 'Example mirror', site: 'source.example', endpoint: 'https://gateway.example' }
    expect(loadOrderRowsOf([source])).toEqual([{ id: source.id, mode: 'on', name: 'Example mirror', builtIn: false, kind: 'ipfs', site: 'source.example', endpoint: 'https://gateway.example' }])
  })

  it('carries the words the integration\'s declaration gave an installed row, as the row\'s note', () => {
    const source = { id: 'https://ipfs.orivon.eth#ipfs@ipfs.node', key: 'ipfs', type: 'data-gathering', state: 'on', order: 4, builtIn: false, name: 'IPFS', site: 'ipfs.orivon.eth', rowNote: 'verified; peers see it' }
    expect(loadOrderRowsOf([source])[0]?.note).toBe('verified; peers see it')
    const { id, key, type, state, order, builtIn, name, site } = source
    expect('note' in (loadOrderRowsOf([{ id, key, type, state, order, builtIn, name, site }])[0] ?? {})).toBe(false)
  })
})

describe('loadOrderRowsOf with a health', () => {
  const sources = [
    { id: 'builtin:load-https', key: 'https', type: 'data-gathering', state: 'on', order: 1, builtIn: true, name: 'HTTPS' },
    { id: 'gap:arw', key: 'arw', type: 'data-gathering', state: 'off', order: 2, builtIn: true, name: 'Arweave', placeholder: true as const }
  ]

  it('words each source with the function it is given, and none of the place of a record type no source gathers', () => {
    const rows = loadOrderRowsOf(sources, (source) => ({ words: `${source.name} works`, tone: 'ok' }))
    expect(rows[0]?.health).toEqual({ words: 'HTTPS works', tone: 'ok' })
    expect(rows[1]?.gap).toBe('arw')
    expect('health' in (rows[1] ?? {})).toBe(false)
  })

  it('leaves the field out when no function is given', () => {
    expect('health' in (loadOrderRowsOf(sources)[0] ?? {})).toBe(false)
  })
})

describe('what a step of the ladder says', () => {
  const row = (over: Partial<LoadOrderRow>): LoadOrderRow => ({ id: 'https', mode: 'on', name: 'HTTPS', builtIn: true, ...over })
  /** A row of the IPFS package, which is an installed row like any other. */
  const packageRow = (over: Partial<LoadOrderRow> = {}): LoadOrderRow => row({ id: 'https://ipfs.orivon.eth#ipfs@ipfs.node', name: 'IPFS', builtIn: false, kind: 'ipfs', site: 'ipfs.orivon.eth', ...over })
  /** A row of the Swarm package, which is an installed row like any other. */
  const swarmRow = (over: Partial<LoadOrderRow> = {}): LoadOrderRow => row({ id: SWARM_ROW, name: 'Swarm', builtIn: false, kind: 'bzz', site: 'swarm.orivon.eth', ...over })
  const settings = { lookupOn: true }

  it('names the source as the built-in words do, and an installed row by the name the registry gave it', () => {
    expect(sourceNameOf(row({}))).toBe("The site's server")
    expect(sourceNameOf(row({ id: 'https://source.example#mirror', name: 'Example mirror', builtIn: false }))).toBe('Example mirror')
  })

  it('serves the records of its type, by its badge, and the owner\'s default record for the row that has none', () => {
    expect(servesOf(row({}))).toEqual({ badge: 'HTTPS', text: 'records' })
    expect(servesOf(swarmRow())).toEqual({ badge: 'Swarm', text: 'records' })
    expect(servesOf(packageRow())).toEqual({ badge: 'IPFS', text: 'records' })
    expect(servesOf(packageRow({ id: 'https://ipfs.orivon.eth#ipfs@ipfs.gateways' }))).toEqual({ badge: 'IPFS', text: 'records' })
    expect(servesOf(row({ id: 'https://ethfs.example#eth@ethfs', kind: 'ethfs', builtIn: false }))).toEqual({ badge: 'EthFS', text: 'records' })
    expect(servesOf(row({ id: 'https://source.example#mirror', kind: 'arw', builtIn: false }))).toEqual({ badge: 'Arweave', text: 'records' })
    expect(servesOf(row({ id: 'owner' }))).toEqual({ badge: null, text: "the owner's default record" })
    expect(badgeOf(row({ id: 'owner' }))).toBeNull()
  })

  // The words under the IPFS package's rows are the package's own, as its declaration gives them: the page quotes them and names who brought the row, and writes no word of IPFS itself.
  it('says under the IPFS package\'s node row that the IPFS peers and the lookup services see which content is opened, and under its gateways row that the gateways see which sites are', () => {
    const declared = (id: string): string => IPFS_DECLARATION.loadRows?.find((each) => each.id === id)?.note ?? ''
    const node = noteOf(packageRow({ note: declared('node') }), settings)
    expect(node).toMatch(/^Brought by ipfs\.orivon\.eth, which says: "verified; /)
    expect(node).toMatch(/IPFS peers/)
    expect(node).toMatch(/lookup services/)
    const gateways = noteOf(packageRow({ id: 'https://ipfs.orivon.eth#ipfs@ipfs.gateways', note: declared('gateways') }), settings)
    expect(gateways).toMatch(/gateways see which sites you open/)
    expect(gateways).toMatch(/^Brought by ipfs\.orivon\.eth/)
  })

  it('quotes a row\'s own words as the integration\'s, so a row never reads as one of the browser\'s own, and says nothing more when it gave none', () => {
    expect(noteOf(row({ id: 'https://source.example#mirror', builtIn: false, site: 'source.example', kind: 'arw', note: 'verified' }), settings)).toBe('Brought by source.example, which says: "verified"')
    expect(noteOf(row({ id: 'https://source.example#mirror', builtIn: false, site: 'source.example', kind: 'arw' }), settings)).toBe('Brought by source.example')
  })

  it('says where it came from: Orivon, or the site that brought it', () => {
    expect(originOf(row({}))).toBe('Built in')
    expect(originOf(row({ builtIn: false, site: 'source.example' }))).toBe('source.example')
    expect(originOf(row({ builtIn: false }))).toBe('Added by you')
  })

  it('carries the note of a built-in, and what an installed row\'s site says, the IPFS and Swarm packages\' among them', () => {
    expect(noteOf(row({ id: 'http' }), settings)).toBe('Anyone on the network can change what it sends')
    expect(noteOf(swarmRow(), settings)).toBe('Brought by swarm.orivon.eth')
    expect(noteOf(packageRow(), settings), 'an IPFS row is an installed row: the page names who brought it').toBe('Brought by ipfs.orivon.eth')
    expect(noteOf(row({ id: 'https://source.example#mirror', builtIn: false, site: 'source.example', kind: 'arw' }), settings)).toBe('Brought by source.example')
  })
})

describe('which steps are loaders, which answers first, and the count', () => {
  const rows = [
    { id: 'owner', mode: 'on' },
    { id: 'ipfs-node', mode: 'off' },
    { id: 'gap:arw', mode: 'off', gap: 'arw' },
    { id: SWARM_ROW, mode: 'ask' },
    { id: 'ethfs', mode: 'on' }
  ] as const

  it('leaves out the owner\'s default and the place of a record type no source gathers', () => {
    expect(rows.map(isLoader)).toEqual([false, true, false, true, true])
  })

  it('names the first loader that is on or asks first, and none when every loader is off', () => {
    expect(leadOf(rows)).toBe(SWARM_ROW)
    expect(leadOf(rows.map((each) => ({ ...each, mode: 'off' as const })))).toBeUndefined()
  })

  it('counts the loaders in use, of all of them', () => {
    expect(loaderCount(rows)).toBe('2 of 3 on, in order')
    expect(loaderCount([])).toBe('0 of 0 on, in order')
  })
})

describe('the order the browser recommends', () => {
  const NODE = 'https://reader.example#ipfs@ipfs.node'
  const BZZ = 'https://swarm.example#swarm@bzz'
  const GATEWAYS = 'https://reader.example#ipfs@ipfs.gateways'
  const MINE = 'https://mine.example#feed@arw'
  /** What main says: the build's own rows, in the order a fresh profile holds them. */
  const RECOMMENDED = ['owner', NODE, BZZ, GATEWAYS, 'https', 'http']
  const at = (...ids: string[]): Array<Pick<LoadOrderRow, 'id' | 'gap'>> => ids.map((id) => ({ id }))

  it('is kept when the rows stand as a fresh profile has them, whatever else stands among them', () => {
    expect(leavesRecommendedOrder(at(...RECOMMENDED), RECOMMENDED)).toBe(false)
    expect(leavesRecommendedOrder(at('owner', NODE, MINE, BZZ, GATEWAYS, 'https', 'http'), RECOMMENDED)).toBe(false)
  })

  it('is left when a row of a package the build carries moves among the rows, not only a built-in row', () => {
    expect(leavesRecommendedOrder(at('owner', NODE, 'https', BZZ, GATEWAYS, 'http'), RECOMMENDED)).toBe(true)
    expect(leavesRecommendedOrder(at('owner', BZZ, NODE, GATEWAYS, 'https', 'http'), RECOMMENDED)).toBe(true)
  })

  it('is left when a built-in row moves', () => {
    expect(leavesRecommendedOrder(at('owner', NODE, BZZ, GATEWAYS, 'http', 'https'), RECOMMENDED)).toBe(true)
  })

  it('counts the rows the table has: a package that was removed leaves the others in their order, and a place held for a record type is none', () => {
    expect(leavesRecommendedOrder(at('owner', NODE, GATEWAYS, 'https', 'http'), RECOMMENDED)).toBe(false)
    expect(leavesRecommendedOrder([...at('owner', NODE, BZZ), { id: 'builtin:no-source-arw', gap: 'arw' }, ...at(GATEWAYS, 'https', 'http')], RECOMMENDED)).toBe(false)
    expect(recommendedRowsOf([...at('owner'), { id: BZZ, gap: 'bzz' }, ...at('https')], RECOMMENDED)).toEqual(['owner', 'https'])
  })

  it('names no row to restore while main says none', () => {
    expect(leavesRecommendedOrder(at('owner', 'http', 'https'), [])).toBe(false)
    expect(recommendedRowsOf(at(...RECOMMENDED), [])).toEqual([])
  })

  it('gives the rows to restore in the recommended order, only those the table draws', () => {
    expect(recommendedRowsOf(at('https', MINE, GATEWAYS, 'owner', 'http'), RECOMMENDED)).toEqual(['owner', GATEWAYS, 'https', 'http'])
  })
})
