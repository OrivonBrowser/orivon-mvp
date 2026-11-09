import { describe, expect, it } from 'vitest'
import { installedNote, loadOrderRowsOf } from '../shared/load-order-view.js'
import type { LoadOrderRow } from '../shared/load-order-view.js'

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
