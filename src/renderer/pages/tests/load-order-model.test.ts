import { describe, expect, it } from 'vitest'
import { badgeOf, installedNote, isLoader, leadOf, loadOrderRowsOf, loaderCount, noteOf, originOf, servesOf, sourceNameOf } from '../shared/load-order-model.js'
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

describe('loadOrderRowsOf', () => {
  const builtIn = { id: 'builtin:load-ipfs-node', key: 'ipfs', type: 'data-gathering', state: 'on', order: 1, builtIn: true, name: "Orivon's IPFS node" }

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
})

describe('loadOrderRowsOf with a health', () => {
  const sources = [
    { id: 'builtin:load-ipfs-node', key: 'ipfs', type: 'data-gathering', state: 'on', order: 1, builtIn: true, name: "Orivon's IPFS node" },
    { id: 'gap:arw', key: 'arw', type: 'data-gathering', state: 'off', order: 2, builtIn: true, name: 'Arweave', placeholder: true as const }
  ]

  it('words each source with the function it is given, and none of the place of a record type no source gathers', () => {
    const rows = loadOrderRowsOf(sources, (source) => ({ words: `${source.name} works`, tone: 'ok' }))
    expect(rows[0]?.health).toEqual({ words: "Orivon's IPFS node works", tone: 'ok' })
    expect(rows[1]?.gap).toBe('arw')
    expect('health' in (rows[1] ?? {})).toBe(false)
  })

  it('leaves the field out when no function is given', () => {
    expect('health' in (loadOrderRowsOf(sources)[0] ?? {})).toBe(false)
  })
})

describe('what a step of the ladder says', () => {
  const row = (over: Partial<LoadOrderRow>): LoadOrderRow => ({ id: 'ipfs-node', mode: 'on', name: 'Orivon IPFS', builtIn: true, ...over })
  const settings = { lookupOn: true }

  it('names the source as the built-in words do, and an installed row by the name the registry gave it', () => {
    expect(sourceNameOf(row({}))).toBe("Orivon's IPFS node")
    expect(sourceNameOf(row({ id: 'https://source.example#mirror', name: 'Example mirror', builtIn: false }))).toBe('Example mirror')
  })

  it('serves the records of its type, by its badge, and the owner\'s default record for the row that has none', () => {
    expect(servesOf(row({}))).toEqual({ badge: 'IPFS', text: 'records' })
    expect(servesOf(row({ id: 'ipfs-gateways' }))).toEqual({ badge: 'IPFS', text: 'records' })
    expect(servesOf(row({ id: 'https://ethfs.example#eth@ethfs', kind: 'ethfs', builtIn: false }))).toEqual({ badge: 'EthFS', text: 'records' })
    expect(servesOf(row({ id: 'https://source.example#mirror', kind: 'arw', builtIn: false }))).toEqual({ badge: 'Arweave', text: 'records' })
    expect(servesOf(row({ id: 'owner' }))).toEqual({ badge: null, text: "the owner's default record" })
    expect(badgeOf(row({ id: 'owner' }))).toBeNull()
  })

  it('says where it came from: Orivon, or the site that brought it', () => {
    expect(originOf(row({}))).toBe('Built in')
    expect(originOf(row({ builtIn: false, site: 'source.example' }))).toBe('source.example')
    expect(originOf(row({ builtIn: false }))).toBe('Added by you')
  })

  it('carries the note of a built-in, the IPFS note that follows its setting, and what an installed row\'s site says, the Swarm reader\'s among them', () => {
    expect(noteOf(row({ id: 'http' }), settings)).toBe('Anyone on the network can change what it sends')
    expect(noteOf(row({ id: SWARM_ROW, builtIn: false, site: 'swarm.orivon.eth', kind: 'bzz' }), settings)).toBe('Brought by swarm.orivon.eth')
    expect(noteOf(row({}), settings)).toContain('delegated-ipfs.dev')
    expect(noteOf(row({}), { ...settings, lookupOn: false })).toBe('Verified. Runs on this computer; the IPFS peers it asks see which content you open')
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
