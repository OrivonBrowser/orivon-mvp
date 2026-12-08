
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { MARK_ID } from '../../../integrations/registry-identity.js'
import { describeBuiltins } from '../builtins/index.js'
import { ORIVON_MARK, withMarks } from '../builtins/marks.js'
import { builtinEnv } from '../seed-builtins.js'

const rows = describeBuiltins({ ...builtinEnv(), linkSchemes: () => ['mailto', 'sms'] })
const mark = (id: string): string | undefined => rows.find((row) => row.id === id)?.icon
const marks = new Set(rows.flatMap((row) => row.icon === undefined ? [] : [row.icon]))

describe('the marks of the built-in rows', () => {
  it('are ids of bundled files, never paths or addresses', () => {
    for (const row of rows) if (row.icon !== undefined) expect(row.icon, row.id).toMatch(MARK_ID)
  })

  it('are each named by the row that shows it: a service shows its own mark and a feature of Orivon its own, never one for the other', () => {
    // The ENS resolver and the IPFS rows are their packets', with the icon of each packet's bundle: core ships no row of them, so core names no mark for them.
    expect(rows.some((row) => row.id === 'builtin:ens' || row.id === 'builtin:load-ipfs-gateways')).toBe(false)
    expect(marks.has('ens')).toBe(false)
    expect(marks.has('ipfs')).toBe(false)
    const own: Readonly<Record<string, string>> = {
      'builtin:ethfs': 'ethereum',
      'builtin:thorchain': 'thorchain',
      'builtin:boltz-swap': 'boltz',
      'builtin:uniswap': 'uniswap',
      'builtin:nym': 'nym',
      'builtin:sqlite3': 'sqlite',
      'builtin:load-owner': ORIVON_MARK,
      'builtin:load-https': ORIVON_MARK,
      'builtin:load-http': ORIVON_MARK,
      'builtin:socks5': ORIVON_MARK,
      'builtin:newtab': ORIVON_MARK,
      'builtin:featured': ORIVON_MARK,
      'builtin:saved-passwords': ORIVON_MARK,
      'builtin:passwords': ORIVON_MARK,
      'builtin:direct-transfer': ORIVON_MARK,
      'builtin:orivon-agent': ORIVON_MARK
    }
    for (const [id, icon] of Object.entries(own)) expect(mark(id), id).toBe(icon)
  })

  it('leave no row without a mark but the engine rows, which draw a tile of their own letter', () => {
    expect(rows.filter((row) => row.icon === undefined && row.engine !== true).map((row) => row.id)).toEqual([])
    expect(rows.filter((row) => row.engine === true).every((row) => row.icon === undefined)).toBe(true)
  })

  it('show Orivon\'s mark on a stand-in of the load order, which holds the place of a record type and is no service, so an installed source of that type keeps its own icon', () => {
    const standIns = rows.filter((row) => row.placeholder === true)
    expect(standIns.map((row) => row.id).sort()).toEqual(['builtin:no-source-arw', 'builtin:no-source-magnet'])
    for (const row of standIns) expect(row.icon, row.id).toBe(ORIVON_MARK)
    expect([...marks].sort()).toEqual(['boltz', 'ethereum', 'nym', ORIVON_MARK, 'sqlite', 'thorchain', 'uniswap'])
  })

  it('describe no search engine, which the package\'s site adds with the icon each carries in its own files', () => {
    expect(rows.filter((row) => row.type === 'search')).toEqual([])
    for (const id of ['google', 'bing', 'ecosia', 'duckduckgo', 'brave', 'qwant', 'startpage', 'mojeek', 'explore']) expect(marks.has(id), id).toBe(false)
  })

  it('never put a third party service on a standard, a link scheme row or a load source, which are Orivon\'s own', () => {
    for (const row of rows.filter((each) => each.type === 'standard' || each.type === 'link-scheme')) expect(row.icon, row.id).toBe(ORIVON_MARK)
    for (const row of rows.filter((each) => each.type === 'data-gathering')) expect(row.icon, row.id).toBe(ORIVON_MARK)
  })
})

describe('the files that read the marks', () => {
  /** What a file of the registry's built-ins imports from the folders of the services the browser still runs. */
  const SERVICE_FOLDERS = /from '[^']*\/(?:route|network-nodes|payments|builtin-agent|model-providers)\//u

  it('import nothing from a service\'s folder: a row names its own mark, and the file that reads them knows none', () => {
    for (const file of ['marks.ts', '../installed-icons.ts']) {
      const source = readFileSync(new URL(`../builtins/${file}`, import.meta.url), 'utf8')
      expect(source.split('\n').filter((line) => SERVICE_FOLDERS.test(line)), file).toEqual([])
    }
  })
})

describe('withMarks', () => {
  const row = { builtIn: true, type: 'search', key: 'search', name: 'X', installedAt: 0 } as const

  it('keeps the mark a row names itself', () => {
    const own = { ...row, id: 'builtin:std-ETH_0_1', type: 'standard', key: 'standard', icon: 'swarm' } as const
    expect(withMarks([own])[0]?.icon).toBe('swarm')
  })

  it('gives Orivon\'s mark to a row of a family that is Orivon\'s own, and none to any other row that names none', () => {
    for (const id of ['builtin:std-ETH_0_1', 'builtin:ask-mailto', 'builtin:system-mailto']) expect(withMarks([{ ...row, id }])[0]?.icon, id).toBe(ORIVON_MARK)
    const unlisted = { ...row, id: 'builtin:unlisted' }
    expect(withMarks([unlisted])[0]).toBe(unlisted)
  })
})
