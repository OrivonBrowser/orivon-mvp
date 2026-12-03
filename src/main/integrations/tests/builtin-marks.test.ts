import { describe, expect, it } from 'vitest'
import { MARK_ID } from '../../../integrations/registry-identity.js'
import { describeBuiltins } from '../builtins/index.js'
import { MARKED_ROW_IDS, MARK_IDS, markOf, withMarks } from '../builtins/marks.js'
import { SEARCH_ROWS } from '../../../packages/search/main/index.js'
import { builtinEnv } from '../seed-builtins.js'

const rows = describeBuiltins({ ...builtinEnv(), linkSchemes: () => ['mailto', 'sms'] })

describe('the marks of the built-in rows', () => {
  it('are ids of bundled files, never paths or addresses', () => {
    for (const row of rows) if (row.icon !== undefined) expect(row.icon, row.id).toMatch(MARK_ID)
  })

  it('are listed only for rows this build ships', () => {
    const shipped = new Set(rows.map((row) => row.id))
    expect(MARKED_ROW_IDS.filter((id) => !shipped.has(id))).toEqual([])
  })

  it('give each service its own mark and a feature of Orivon its own, never one for the other', () => {
    const mark = (id: string): string | undefined => rows.find((row) => row.id === id)?.icon
    expect(mark('builtin:helios')).toBe('helios')
    expect(mark('builtin:ens')).toBe('ens')
    expect(mark('builtin:load-ipfs-gateways')).toBe('ipfs')
    expect(mark('builtin:load-ethfs')).toBe('ethereum')
    expect(mark('builtin:load-web3')).toBe('ethereum')
    expect(mark('builtin:boltz')).toBe('boltz')
    expect(mark('builtin:ublock')).toBe('ublock')
    expect(mark('builtin:sqlite3')).toBe('sqlite')
    expect(mark('builtin:attila')).toBe('orivon')
    expect(mark('builtin:load-https')).toBe('orivon')
    expect(mark('builtin:std-IPFS_0_1')).toBe('orivon')
    expect(mark('builtin:ask-mailto')).toBe('orivon')
    expect(mark('builtin:system-mailto')).toBe('orivon')
  })

  it('show every search engine and the Gnosis light client with their own service\'s mark', () => {
    const expected: Record<string, string> = {
      'builtin:search-google': 'google',
      'builtin:search-bing': 'bing',
      'builtin:search-ecosia': 'ecosia',
      'builtin:gnosis-light-client': 'gnosis'
    }
    for (const [id, mark] of Object.entries(expected)) expect(rows.find((row) => row.id === id)?.icon, id).toBe(mark)
  })

  it('leave no row without a mark but the engine rows, which draw a tile of their own letter, a stand-in of the load order wearing the one of its record type', () => {
    expect(rows.filter((row) => row.icon === undefined && row.engine !== true).map((row) => row.id)).toEqual([])
    expect(rows.filter((row) => row.engine === true).every((row) => row.icon === undefined)).toBe(true)
    const mark = (id: string): string | undefined => rows.find((row) => row.id === id)?.icon
    expect(mark('builtin:no-source-arw')).toBe('arweave')
    expect(mark('builtin:no-source-magnet')).toBe('bittorrent')
    expect(rows.filter((row) => row.placeholder === true).map((row) => row.id).sort()).toEqual(['builtin:no-source-arw', 'builtin:no-source-magnet'])
  })

  it('keep the marks of the stand-ins out of the names an installed integration may not hold beside an icon of its own', () => {
    expect(MARK_IDS).not.toContain('arweave')
    expect(MARK_IDS).not.toContain('bittorrent')
  })

  it('name each search engine\'s mark beside its declaration in its package, which is how Settings draws the list of engines', () => {
    for (const engine of SEARCH_ROWS) expect(rows.find((row) => row.id === engine.rowId)?.icon, engine.rowId).toBe(engine.icon)
    expect(MARK_IDS).toEqual(expect.arrayContaining(SEARCH_ROWS.map((engine) => engine.icon)))
  })

  it('never put a third party service on a standard, which is Orivon\'s own', () => {
    for (const row of rows.filter((each) => each.type === 'standard')) expect(row.icon, row.id).toBe('orivon')
  })

  it('keep the mark a row names itself, and add none to a row that has no listed id', () => {
    const own = { builtIn: true, id: 'builtin:helios', type: 'network-node', key: 'ETH_NET_0_1_READONLY', name: 'X', installedAt: 0, icon: 'swarm' } as const
    expect(withMarks([own])[0]?.icon).toBe('swarm')
    const unlisted = { builtIn: true, id: 'builtin:unlisted', type: 'search', key: 'search', name: 'X', installedAt: 0 } as const
    expect(withMarks([unlisted])[0]).toBe(unlisted)
    expect(markOf('builtin:unlisted')).toBeUndefined()
  })
})
