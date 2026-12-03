import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SearchEngineStore } from '../search-engine-store.js'
import { useEngineSource } from '../search-engines.js'
import type { OpenEngine } from '../search-engines.js'
import { SEEDS_FILE, SHIPPED_WEB2, SITE_SEEDS, rowOf } from './shipped-engines.js'

let dir: string
let file: string
let stop: (() => void) | undefined
const open = (web2: readonly OpenEngine[]): void => { stop?.(); stop = useEngineSource({ web2: () => web2, web3: () => [] }) }
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'orivon-engines-')); file = join(dir, 'nested', 'search-engines.json'); open(SHIPPED_WEB2) })
afterEach(async () => { stop?.(); stop = undefined; await rm(dir, { recursive: true, force: true }) })

let counter = 0
const newStore = (options: { readOnly?: boolean, seedsFile?: string | undefined } = {}): SearchEngineStore => new SearchEngineStore(file, { seedsFile: SEEDS_FILE, ...options, newId: () => `e-${String(++counter)}` })
const draft = { name: 'Docs', keyword: 'docs', template: 'https://docs.example/?q=%s' }
const names = (store: SearchEngineStore): string[] => store.all().map((engine) => engine.name)

describe('SearchEngineStore', () => {
  it('lists the engines the registry has open, then the starting site engines, with no file', async () => {
    const store = newStore()
    await store.load()
    const all = store.all()
    expect(all.filter((engine) => engine.kind === 'integration').map((engine) => engine.keyword)).toEqual(['ddg', 'sp', 'brave', 'eco', 'qw', 'mj', 'bing', 'g'])
    expect(all.filter((engine) => engine.kind === 'site').map((engine) => engine.keyword)).toEqual(['w', 'yt', 'gh', 'map'])
  })

  it('starts a profile with no site engines when the file a new profile ships cannot be read', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    for (const seedsFile of [join(dir, 'missing.json'), undefined]) {
      const store = newStore({ seedsFile })
      await store.load()
      expect(store.all().filter((engine) => engine.kind === 'site')).toEqual([])
    }
    vi.restoreAllMocks()
  })

  it('adds an engine, refuses a keyword already in use, and keeps the list in the file', async () => {
    const store = newStore()
    await store.load()
    const added = store.add(draft)
    expect(added).toMatchObject({ ok: true, engine: { name: 'Docs', kind: 'custom' } })
    expect(store.add({ ...draft, name: 'Other' })).toEqual({ ok: false, field: 'keyword', reason: 'used', usedBy: 'Docs' })
    expect(store.add({ ...draft, name: 'Wiki', keyword: 'W' })).toMatchObject({ ok: false, reason: 'used', usedBy: 'Wikipedia' })
    expect(store.add({ ...draft, name: 'G', keyword: 'g' })).toMatchObject({ ok: false, reason: 'used', usedBy: 'Google' })
    await store.flush()
    const again = newStore()
    await again.load()
    expect(names(again)).toContain('Docs')
  })

  it('edits an engine, letting it keep its own keyword', async () => {
    const store = newStore()
    await store.load()
    const engine = (store.add(draft) as { engine: { id: string } }).engine
    expect(store.update(engine.id, { ...draft, name: 'Docs site' })).toMatchObject({ ok: true, engine: { name: 'Docs site', keyword: 'docs' } })
    expect(store.update(engine.id, { ...draft, keyword: 'yt' })).toMatchObject({ ok: false, reason: 'used', usedBy: 'YouTube' })
    expect(store.get(engine.id)?.name).toBe('Docs site')
  })

  it('edits a starting site engine and removes one, which stays removed after a reload', async () => {
    const store = newStore()
    await store.load()
    expect(store.update('seed-github', { name: 'GitHub', keyword: 'git', template: 'https://github.com/search?q=%s' })).toMatchObject({ ok: true })
    expect(store.remove('seed-youtube')).toMatchObject({ ok: true })
    await store.flush()
    const again = newStore()
    await again.load()
    expect(again.all().find((engine) => engine.id === 'seed-github')).toMatchObject({ keyword: 'git', kind: 'site' })
    expect(names(again)).not.toContain('YouTube')
    expect(again.all().some((engine) => engine.keyword === 'yt')).toBe(false)
  })

  it('frees the keyword of a removed engine', async () => {
    const store = newStore()
    await store.load()
    store.remove('seed-wikipedia')
    expect(store.add({ ...draft, keyword: 'w' })).toMatchObject({ ok: true })
  })

  it('refuses to edit or remove an integration\'s engine, or one that is not there', async () => {
    const store = newStore()
    await store.load()
    expect(store.update(rowOf('google'), draft)).toEqual({ ok: false, reason: 'builtin' })
    expect(store.remove(rowOf('google'))).toEqual({ ok: false, reason: 'builtin' })
    expect(store.remove('nope')).toEqual({ ok: false, reason: 'not-found' })
    expect(store.update('nope', draft)).toEqual({ ok: false, reason: 'not-found' })
  })

  it('refuses an invalid template with the field it is in', async () => {
    const store = newStore()
    await store.load()
    expect(store.add({ ...draft, template: 'http://docs.example/?q=%s' })).toEqual({ ok: false, field: 'template', reason: 'template' })
  })

  it('stops at the limit', async () => {
    const store = newStore()
    await store.load()
    let last: unknown
    for (let n = 0; n < 200; n += 1) last = store.add({ name: `E${String(n)}`, keyword: `k${String(n)}`, template: 'https://e.example/?q=%s' })
    expect(last).toEqual({ ok: false, reason: 'limit' })
  })

  it('drops an entry whose template is invalid, whose keyword another of the person\'s engines has, or whose id could be a row\'s, when it loads', async () => {
    file = join(dir, 'search-engines.json')
    await writeFile(file, JSON.stringify({
      version: 1,
      removedSeeds: [],
      engines: [
        { id: 'e-a', name: 'Good', keyword: 'good', template: 'https://good.example/?q=%s' },
        { id: 'e-b', name: 'Insecure', keyword: 'bad', template: 'http://bad.example/?q=%s' },
        { id: 'e-c', name: 'Script', keyword: 'sc', template: 'javascript:alert(%s)' },
        { id: 'e-d', name: 'Takes g', keyword: 'g', template: 'https://x.example/?q=%s' },
        { id: 'e-e', name: 'Twin', keyword: 'GOOD', template: 'https://twin.example/?q=%s' },
        { id: 'e-f', name: 'Space', keyword: 'a b', template: 'https://space.example/?q=%s' },
        { id: 'builtin:search-google', name: 'Takes an id', keyword: 'zz', template: 'https://zz.example/?q=%s' },
        'junk',
        { id: 5 }
      ]
    }))
    const store = newStore()
    await store.load()
    // A keyword a declaration asks for is not the person's: their engine takes it.
    expect(store.all().filter((engine) => engine.kind !== 'integration' && !engine.id.startsWith('seed-')).map((engine) => engine.name)).toEqual(['Good', 'Takes g'])
  })

  it('gives a new starting engine to a file written before it existed, unless its keyword is taken', async () => {
    file = join(dir, 'search-engines.json')
    await writeFile(file, JSON.stringify({ version: 1, removedSeeds: [], engines: [{ id: 'e-a', name: 'Mine', keyword: 'map', template: 'https://mine.example/?q=%s' }] }))
    const store = newStore()
    await store.load()
    expect(store.all().filter((engine) => engine.kind === 'site').map((engine) => engine.keyword)).toEqual(['w', 'yt', 'gh'])
    expect(SITE_SEEDS).toHaveLength(4)
  })

  it.each(['not json', '{"version":2,"engines":[]}', '[]', '{"version":1}'])('starts from the seeds for a file that says %s', async (text) => {
    file = join(dir, 'search-engines.json')
    await writeFile(file, text)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const store = newStore()
    await store.load()
    expect(store.all().filter((engine) => engine.kind === 'site')).toHaveLength(4)
    vi.restoreAllMocks()
  })

  it('reads a private session\'s list and refuses every write, leaving no file', async () => {
    file = join(dir, 'search-engines.json')
    await writeFile(file, JSON.stringify({ version: 1, removedSeeds: ['seed-youtube'], engines: [{ id: 'e-a', name: 'Mine', keyword: 'mine', template: 'https://mine.example/?q=%s' }] }))
    const before = await readFile(file, 'utf8')
    const store = newStore({ readOnly: true })
    await store.load()
    expect(names(store)).toContain('Mine')
    expect(store.add(draft)).toEqual({ ok: false, reason: 'private' })
    expect(store.update('e-a', draft)).toEqual({ ok: false, reason: 'private' })
    expect(store.remove('e-a')).toEqual({ ok: false, reason: 'private' })
    await store.flush()
    expect(await readFile(file, 'utf8')).toBe(before)
  })

  it('tells a listener about every change', async () => {
    const store = newStore()
    await store.load()
    const listener = vi.fn()
    const off = store.onChange(listener)
    store.add(draft)
    store.remove('seed-github')
    off()
    store.remove('seed-youtube')
    expect(listener).toHaveBeenCalledTimes(2)
  })
})

describe('the keywords integrations declare', () => {
  const engine = (id: string, label: string, keyword?: string): OpenEngine => ({ id, label, template: `https://${id}.example/?q=%s`, ...(keyword === undefined ? {} : { keyword }) })
  const keywords = (store: SearchEngineStore): Array<[string, string]> => store.all().filter((each) => each.kind === 'integration').map((each) => [each.name, each.keyword])

  it('take effect only while no other engine holds them: the first engine in the person\'s order keeps a word two declare', async () => {
    open([engine('builtin:search-a', 'A', 'x'), engine('https://site.example#b', 'B', 'X'), engine('https://site.example#c', 'C')])
    const store = newStore({ seedsFile: undefined })
    await store.load()
    expect(keywords(store)).toEqual([['A', 'x'], ['B', ''], ['C', '']])
    open([engine('https://site.example#b', 'B', 'X'), engine('builtin:search-a', 'A', 'x')])
    expect(keywords(store)).toEqual([['B', 'X'], ['A', '']])
  })

  it('never replace a keyword the person gave an engine of their own, which keeps it whenever an engine declares it later', async () => {
    const store = newStore({ seedsFile: undefined })
    await store.load()
    expect(store.add({ name: 'Mine', keyword: 'x', template: 'https://mine.example/?q=%s' })).toMatchObject({ ok: true })
    open([engine('https://site.example#b', 'B', 'x')])
    expect(keywords(store)).toEqual([['B', '']])
    expect(store.all().find((each) => each.keyword === 'x')?.name).toBe('Mine')
  })

  it('are refused a draft while an engine holds them, and free once that engine is off or gone', async () => {
    const store = newStore({ seedsFile: undefined })
    await store.load()
    open([engine('builtin:search-a', 'A', 'x')])
    expect(store.add({ name: 'Mine', keyword: 'X', template: 'https://mine.example/?q=%s' })).toEqual({ ok: false, field: 'keyword', reason: 'used', usedBy: 'A' })
    open([])
    expect(store.add({ name: 'Mine', keyword: 'X', template: 'https://mine.example/?q=%s' })).toMatchObject({ ok: true })
  })

  it('are held by a shipped engine and an installed one alike: the browser\'s own order gives no engine a place the other lacks', async () => {
    const [first] = SHIPPED_WEB2
    const clone: OpenEngine = { ...(first as OpenEngine), id: 'https://site.example#copy', origin: 'https://site.example' }
    open([clone, ...SHIPPED_WEB2])
    const store = newStore({ seedsFile: undefined })
    await store.load()
    const held = store.all().filter((each) => each.keyword === first?.keyword)
    expect(held.map((each) => each.id)).toEqual([clone.id])
    expect(store.all().find((each) => each.id === first?.id)?.keyword).toBe('')
    expect(store.all().find((each) => each.id === clone.id)).toMatchObject({ kind: 'integration', origin: 'https://site.example' })
  })
})
