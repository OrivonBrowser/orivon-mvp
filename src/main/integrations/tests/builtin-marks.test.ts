import { describe, expect, it } from 'vitest'
import { MARK_ID } from '../../../integrations/registry-identity.js'
import { describeBuiltins } from '../builtins/index.js'
import { MARKED_ROW_IDS, markOf, withMarks } from '../builtins/marks.js'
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
    expect(mark('builtin:boltz')).toBe('boltz')
    expect(mark('builtin:ublock')).toBe('ublock')
    expect(mark('builtin:sqlite3')).toBe('sqlite')
    expect(mark('builtin:attila')).toBe('orivon')
    expect(mark('builtin:load-https')).toBe('orivon')
    expect(mark('builtin:std-IPFS_0_1')).toBe('orivon')
    expect(mark('builtin:ask-mailto')).toBe('orivon')
  })

  it('leave a search engine whose mark may not be bundled, and a placeholder, with the letter tile', () => {
    for (const id of ['builtin:search-google', 'builtin:search-bing', 'builtin:search-ecosia', 'builtin:no-source-arw', 'builtin:no-source-magnet']) {
      expect(rows.find((row) => row.id === id)?.icon, id).toBeUndefined()
    }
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
