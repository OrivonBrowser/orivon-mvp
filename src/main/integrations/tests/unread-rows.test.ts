import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { RegistryStore, RegistryStoreError } from '../registry-store.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import { MAX_ROWS } from '../entry-codec.js'
import { rawMembers, rawRows } from '../unread-rows.js'
import { ORIGIN, OTHER_ORIGIN, cryptoDeclaration, installed, profile, resolverDeclaration, seeded, widgetRows } from './support.js'

const quiet = (): void => {}
const pathOf = (userData: string): string => join(userData, 'integrations', 'installed.json')
const textOf = (userData: string): string => readFileSync(pathOf(userData), 'utf8')
const writeInstalled = (userData: string, text: string): void => {
  mkdirSync(join(userData, 'integrations'), { recursive: true })
  writeFileSync(pathOf(userData), text)
}
const idsOf = (userData: string): string[] => (JSON.parse(textOf(userData)) as { entries: Array<{ id: string }> }).entries.map((row) => row.id)

/** A row a newer build or a hand edit could have left: spaced, numbered and escaped as JSON.stringify never writes it. */
const UNREAD = '{ "id": "https://site.example#future",  "origin": "https://site.example", "type": "teleport", "n": 1.0, "big": 12345678901234567890, "2": 1, "1": 2, "s": "\\u00e9" }'
const FUTURE = 'https://site.example#future'
const SECOND = '{"id":"https://site.example#second","origin":"https://site.example","type":"teleport"}'
const LAST = '{"id":"https://site.example#last","origin":"https://site.example","type":"teleport"}'

/** The installed rows of `inputs`, without the engine row the registry adds beside a name resolver. */
const rowOf = (...inputs: Parameters<typeof seeded>): IntegrationEntry[] => seeded(...inputs).filter((entry) => !entry.builtIn)
const monero = installed(cryptoDeclaration('monero'), 'XMR_0_1')
const sol = installed(resolverDeclaration('sol', ['.sol']), '.sol')
const eth = installed(resolverDeclaration('eth', ['.eth']), '.eth')

/** A profile whose installed.json holds `rows` in order, with each text of `unread` put at its index in the file as it ends up. */
function profileWith (rows: readonly IntegrationEntry[], ...unread: Array<readonly [number, string]>): string {
  const userData = profile()
  new RegistryStore(userData, { writable: true, log: quiet }).save([], rows)
  const texts = (JSON.parse(textOf(userData)) as { entries: unknown[] }).entries.map((row) => JSON.stringify(row))
  for (const [index, text] of unread) texts.splice(index, 0, text)
  writeFileSync(pathOf(userData), `{"version":1,"entries":[${texts.join(',\n  ')}]}`)
  return userData
}

const openStore = (userData: string, log: (message: string) => void = quiet): { store: RegistryStore, rows: readonly IntegrationEntry[] } => {
  const store = new RegistryStore(userData, { writable: true, log })
  return { store, rows: store.load().installed }
}

const switchedOff = (rows: readonly IntegrationEntry[]): IntegrationEntry[] => rows.map((row) => ({ ...row, state: 'off' as const }))

describe('an installed row this build cannot read', () => {
  it('is in the file byte for byte after a readable row is changed and saved', () => {
    const userData = profileWith(rowOf(monero, sol, eth), [1, UNREAD])
    const { store, rows } = openStore(userData)
    expect(rows).toHaveLength(3)
    store.save([], rows.map((row, index) => index === 0 ? { ...row, state: 'off' as const } : row))
    expect(textOf(userData)).toContain(UNREAD)
    expect(idsOf(userData)).toEqual([rows[0]?.id, FUTURE, rows[1]?.id, rows[2]?.id])
  })

  it('survives an install, a removal and a switch', () => {
    const userData = profileWith(rowOf(monero, sol), [1, UNREAD])
    const { store, rows } = openStore(userData)
    const added = rowOf(monero, sol, eth)[2]
    if (added === undefined) throw new Error('no row')
    store.save([], [...rows, added])
    expect(textOf(userData)).toContain(UNREAD)
    expect(idsOf(userData)).toEqual([rows[0]?.id, FUTURE, rows[1]?.id, added.id])
    store.save([], rows.slice(1))
    expect(textOf(userData)).toContain(UNREAD)
    store.save([], switchedOff(rows))
    expect(textOf(userData)).toContain(UNREAD)
    expect(openStore(userData).rows.map((row) => row.state)).toEqual(['off', 'off'])
  })

  it('stays beside the row it followed, and goes to the nearest row before it when that one is removed', () => {
    const userData = profileWith(rowOf(monero, sol, eth), [2, UNREAD])
    const { store, rows } = openStore(userData)
    const [first, second, third] = rows
    if (first === undefined || second === undefined || third === undefined) throw new Error('rows')
    expect(idsOf(userData)).toEqual([first.id, second.id, FUTURE, third.id])
    store.save([], [first, third])
    expect(idsOf(userData)).toEqual([first.id, FUTURE, third.id])
    store.save([], [third])
    expect(idsOf(userData)).toEqual([FUTURE, third.id])
  })

  it('keeps several in their order, at the start, in the middle and at the end', () => {
    const userData = profileWith(rowOf(monero, sol), [0, UNREAD], [1, SECOND], [3, LAST])
    const { store, rows } = openStore(userData)
    const [first, second] = rows
    if (first === undefined || second === undefined) throw new Error('rows')
    expect(idsOf(userData)).toEqual([FUTURE, 'https://site.example#second', first.id, 'https://site.example#last', second.id])
    store.save([], switchedOff(rows))
    expect(idsOf(userData)).toEqual([FUTURE, 'https://site.example#second', first.id, 'https://site.example#last', second.id])
    expect(textOf(userData)).toContain(`${UNREAD},${SECOND},`)
  })

  it('does not make a save write the file when nothing readable changed', () => {
    const userData = profileWith(rowOf(monero, sol, eth), [1, UNREAD])
    const before = textOf(userData)
    const { store, rows } = openStore(userData)
    store.save([], rows)
    expect(textOf(userData)).toBe(before)
  })

  it('is read back, with everything it held, by a build that can read it', () => {
    const [first] = rowOf(monero)
    if (first === undefined) throw new Error('no row')
    const userData = profile()
    new RegistryStore(userData, { writable: true, log: quiet }).save([], [first])
    const stored = (JSON.parse(textOf(userData)) as { entries: object[] }).entries[0]
    const newer = JSON.stringify({ ...stored, state: 'frozen' })
    writeFileSync(pathOf(userData), `{"version":1,"entries":[${newer}]}`)
    const { store, rows } = openStore(userData)
    expect(rows).toEqual([])
    store.save([], rowOf(sol))
    expect(textOf(userData)).toContain(newer)
    writeFileSync(pathOf(userData), textOf(userData).replace('"state":"frozen"', '"state":"on"'))
    const read = openStore(userData).rows
    expect(read).toHaveLength(2)
    expect(read.find((row) => row.id === first.id)).toEqual(first)
  })

  it('keeps the rows from being read whole while any is kept, and names the site of each', () => {
    const other = '{"id":"https://other.example#x","origin":"https://other.example","type":"teleport"}'
    const userData = profileWith(rowOf(monero, sol, eth), [1, UNREAD], [2, other])
    const { store } = openStore(userData)
    expect(store.readWhole).toBe(false)
    expect([...store.unreadOrigins].sort()).toEqual([OTHER_ORIGIN, ORIGIN])
    store.save([], rowOf(monero))
    expect(store.readWhole).toBe(false)
    expect(openStore(userData).store.readWhole).toBe(false)
    writeFileSync(pathOf(userData), JSON.stringify({ version: 1, entries: (JSON.parse(textOf(userData)) as { entries: Array<{ id: string }> }).entries.filter((row) => row.id.includes('#monero')) }))
    const mended = openStore(userData).store
    expect(mended.readWhole).toBe(true)
    expect(mended.unreadOrigins.size).toBe(0)
  })

  it('names the site by the id when the row has no origin, and by both forms when the origin is written another way', () => {
    const noOrigin = '{"id":"https://id.example#thing","type":"teleport"}'
    const trailing = '{"id":"x","origin":"https://slash.example/","type":"teleport"}'
    const userData = profileWith(rowOf(monero), [1, noOrigin], [2, trailing])
    expect([...openStore(userData).store.unreadOrigins].sort()).toEqual(['https://id.example', 'https://slash.example', 'https://slash.example/'])
  })

  it('does not keep a repeat of a readable row or an item that is not a row, and says they were left out', () => {
    const userData = profileWith(rowOf(monero), [1, '7'], [2, 'null'], [3, '"text"'], [4, '[1]'])
    const row = (JSON.parse(textOf(userData)) as { entries: unknown[] }).entries[0]
    writeFileSync(pathOf(userData), textOf(userData).replace(/\]\}$/, `,${JSON.stringify(row)}]}`))
    const messages: string[] = []
    const { store, rows } = openStore(userData, (message) => messages.push(message))
    store.save([], switchedOff(rows))
    expect(idsOf(userData)).toEqual([rows[0]?.id])
    expect(store.readWhole).toBe(false)
    expect(messages).toEqual(['[integrations] 5 installed rows did not hold and were left out'])
  })

  it('keeps an object past the rows a file may hold, names its site, and leaves out what is not an object', () => {
    const userData = profile()
    writeInstalled(userData, `{"version":1,"entries":[${[...Array.from({ length: 1024 }, () => '7'), UNREAD, '8'].join(',')}]}`)
    const { store } = openStore(userData)
    expect([...store.unreadOrigins]).toEqual([ORIGIN])
    store.save([], rowOf(monero))
    expect(idsOf(userData)).toEqual([FUTURE, rowOf(monero)[0]?.id])
    expect(textOf(userData)).toContain(UNREAD)
  })

  it('is kept when the file is the one a private session reads, which writes nothing', () => {
    const userData = profileWith(rowOf(monero, sol), [1, UNREAD])
    const before = textOf(userData)
    const session = new RegistryStore(userData, { writable: false, log: quiet })
    session.load()
    session.save([], [])
    expect(textOf(userData)).toBe(before)
    expect(session.readWhole).toBe(false)
  })

  it('sets a file that is not usable as a whole aside in a copy, and never writes it over', () => {
    const userData = profile()
    writeInstalled(userData, '{ not json')
    const { store } = openStore(userData)
    expect([...store.unreadOrigins]).toEqual([])
    expect(() => { store.save([], rowOf(monero)) }).toThrow(RegistryStoreError)
    expect(readFileSync(`${pathOf(userData)}.corrupt`, 'utf8')).toBe('{ not json')
    expect(textOf(userData)).toBe('{ not json')
  })
})

describe('no object row of the file is erased', () => {
  const row = (index: number, pad = 0): string => `{"id":"https://many.example#r${String(index)}","origin":"https://many.example","pad":"${'x'.repeat(pad)}"}`
  const manyIds = (userData: string): string[] => idsOf(userData).filter((id) => id.startsWith('https://many.example'))

  it('keeps every one of a long list, and names their site', () => {
    const userData = profile()
    writeInstalled(userData, `{"version":1,"entries":[${Array.from({ length: 1500 }, (_, index) => row(index)).join(',')}]}`)
    const { store } = openStore(userData)
    expect([...store.unreadOrigins]).toEqual(['https://many.example'])
    store.save([], rowOf(sol))
    expect(manyIds(userData)).toEqual(Array.from({ length: 1500 }, (_, index) => `https://many.example#r${String(index)}`))
    expect(store.readWhole).toBe(false)
  })

  it('keeps big ones whole', () => {
    const userData = profile()
    writeInstalled(userData, `{"version":1,"entries":[${[0, 1, 2].map((index) => row(index, 2 * 1024 * 1024)).join(',')}]}`)
    const before = textOf(userData)
    const { store } = openStore(userData)
    store.save([], rowOf(sol))
    expect(manyIds(userData)).toHaveLength(3)
    expect(textOf(userData)).toContain(row(2, 2 * 1024 * 1024))
    expect(before.length).toBeGreaterThan(6 * 1024 * 1024)
    expect(existsSync(`${pathOf(userData)}.corrupt`)).toBe(false)
  })
})

describe('the keys of a row that this build does not know', () => {
  const EXTRA = '"future":{"a":[1, 2]},"big":12345678901234567890,"n":1.0'

  /** The profile of two rows, the first with `EXTRA` among its keys, and `top` among the keys of the file. */
  function extended (top = ''): string {
    const userData = profileWith(rowOf(monero, sol))
    const texts = rawRows(textOf(userData)) ?? []
    texts[0] = `${texts[0]?.slice(0, -1) ?? ''},${EXTRA}}`
    writeFileSync(pathOf(userData), `{"version":1,"entries":[${texts.join(',')}]${top === '' ? '' : `,${top}`}}`)
    return userData
  }

  it('are written back as written with the row, through a switch and an install, and the row is read whole', () => {
    const userData = extended()
    const { store, rows } = openStore(userData)
    expect(rows).toHaveLength(2)
    expect(store.readWhole).toBe(true)
    store.save([], switchedOff(rows))
    expect(textOf(userData)).toContain(EXTRA)
    const added = rowOf(monero, sol, eth)[2]
    if (added === undefined) throw new Error('no row')
    store.save([], [...switchedOff(rows), added])
    expect(textOf(userData)).toContain(EXTRA)
    expect(openStore(userData).rows).toHaveLength(3)
    expect(textOf(userData).split('"future"')).toHaveLength(2)
  })

  it('leave the file with the row, come back with the very row an undo puts back, and never go to another declaration', () => {
    const userData = extended()
    const { store, rows } = openStore(userData)
    const [first, second] = rows
    if (first === undefined || second === undefined) throw new Error('rows')
    store.save([], [second])
    expect(textOf(userData)).not.toContain('"future"')
    store.save([], [first, second])
    expect(textOf(userData)).toContain(EXTRA)
    const replaced = { ...first, installedAt: first.installedAt + 1 }
    store.save([], [replaced, second])
    expect(textOf(userData)).not.toContain('"future"')
    store.save([], [first, second])
    expect(textOf(userData)).toContain(EXTRA)
    const again = extended()
    const reopened = openStore(again)
    reopened.store.save([], [{ ...first, installedAt: first.installedAt + 1 }, second])
    expect(textOf(again)).not.toContain('"future"')
  })

  it('are still there when an update that replaced the row is undone after a failed write', () => {
    const userData = extended()
    const { store, rows } = openStore(userData)
    const [first, second] = rows
    if (first === undefined || second === undefined) throw new Error('rows')
    store.save([], [{ ...first, installedAt: first.installedAt + 1, declarationHash: 'f'.repeat(64) }, second])
    expect(textOf(userData)).not.toContain('"future"')
    store.save([], [first, second])
    expect(textOf(userData)).toContain(EXTRA)
    expect(textOf(userData).split('"future"')).toHaveLength(2)
  })

  it('stay with the file when they are at its top level', () => {
    const userData = extended('"extra": {"x": 1.0}, "other":[true]')
    const { store, rows } = openStore(userData)
    store.save([], switchedOff(rows))
    expect(textOf(userData)).toContain('"extra":{"x": 1.0}')
    expect(textOf(userData)).toContain('"other":[true]')
    expect(JSON.parse(textOf(userData))).toMatchObject({ version: 1 })
  })
})

describe('the rows this build keeps, as the rest of the browser asks about them', () => {
  it('name their ids, and the principal each id gives', () => {
    const widget = '{"id":"https://site.example#widget:clock","origin":"https://site.example","key":"widget:clock","type":"teleport"}'
    const odd = '{"id":"nothing","origin":"https://site.example"}'
    const userData = profileWith(rowOf(monero), [1, UNREAD], [2, widget], [3, odd])
    const { store } = openStore(userData)
    expect([...store.unreadIds].sort()).toEqual([FUTURE, 'https://site.example#widget:clock', 'nothing'].sort())
    expect(store.unreadPrincipalsOf(ORIGIN)).toEqual({ principals: [`integration:${FUTURE}`], unnamed: true })
    expect(store.unreadPrincipalsOf(OTHER_ORIGIN)).toEqual({ principals: [], unnamed: false })
  })

  it('do not call a widget row unnamed: it runs as its site and has no principal', () => {
    const widget = '{"id":"https://site.example#widget:clock","origin":"https://site.example","key":"widget:clock","type":"teleport"}'
    const { store } = openStore(profileWith(rowOf(monero), [1, widget]))
    expect(store.unreadPrincipalsOf(ORIGIN)).toEqual({ principals: [], unnamed: false })
  })
})

describe('the sites a profile with a kept row can still be read whole for', () => {
  it('are every site but the ones a kept row names, when every item left out was kept and named a site', () => {
    const { store } = openStore(profileWith(rowOf(monero), [1, UNREAD]))
    expect(store.readWhole).toBe(false)
    expect(store.readWholeFor(OTHER_ORIGIN)).toBe(true)
    expect(store.readWholeFor(ORIGIN)).toBe(false)
  })

  it('are none while a kept row names no site', () => {
    const { store } = openStore(profileWith(rowOf(monero), [1, UNREAD], [2, '{"type":"teleport"}']))
    expect(store.readWholeFor(OTHER_ORIGIN)).toBe(false)
    expect(store.readWholeFor(ORIGIN)).toBe(false)
  })

  it('are none while an item was left out that was not kept', () => {
    const { store } = openStore(profileWith(rowOf(monero), [1, UNREAD], [2, '7']))
    expect(store.readWholeFor(OTHER_ORIGIN)).toBe(false)
  })

  it('are every site when no row was kept or left out, and when the file is not there', () => {
    expect(openStore(profileWith(rowOf(monero))).store.readWholeFor(ORIGIN)).toBe(true)
    expect(openStore(profile()).store.readWholeFor(ORIGIN)).toBe(true)
  })

  it('are none when the file holds no list of rows', () => {
    const userData = profile()
    writeInstalled(userData, '{"version":1}')
    expect(openStore(userData).store.readWholeFor(OTHER_ORIGIN)).toBe(false)
  })
})

describe('a kept row that names no site', () => {
  const NAMELESS = '{"type":"teleport"}'
  const UNPARSED = '{"id":"foo.eth#lib","origin":"foo.eth","type":"teleport"}'
  const cases: Array<[string, string]> = [['no origin and an id that gives none', NAMELESS], ['an origin that parses to none', UNPARSED]]

  it.each(cases)('holds every site for a release and for a Delete alike: %s', (_name, row) => {
    const { store } = openStore(profileWith(rowOf(monero), [1, row]))
    for (const origin of [ORIGIN, OTHER_ORIGIN, 'https://foo.eth']) {
      expect(store.readWholeFor(origin)).toBe(false)
      expect(store.holdsUnreadable(origin)).toBe(true)
    }
  })

  it.each(cases)('names no site: %s', (_name, row) => {
    expect([...openStore(profileWith(rowOf(monero), [1, row])).store.unreadOrigins]).toEqual([])
  })

  it('leaves it unknown which integrations of any site are installed, so none of them is forgotten', () => {
    const { store } = openStore(profileWith(rowOf(monero), [1, NAMELESS]))
    expect(store.unreadPrincipalsOf(ORIGIN)).toEqual({ principals: [], unnamed: true })
    expect(store.unreadPrincipalsOf('https://foo.eth')).toEqual({ principals: [], unnamed: true })
  })

  it('leaves a row that names no site out of what a Delete of a site spares, beside a row that names it', () => {
    const { store } = openStore(profileWith(rowOf(monero), [1, NAMELESS], [2, UNREAD]))
    expect(store.unreadPrincipalsOf('https://foo.eth', true)).toEqual({ principals: [], unnamed: false })
    expect(store.unreadPrincipalsOf(ORIGIN, true)).toEqual({ principals: [`integration:${FUTURE}`], unnamed: false })
    expect(store.unreadPrincipalsOf(ORIGIN)).toEqual({ principals: [`integration:${FUTURE}`], unnamed: true })
    expect(store.unreadPrincipalsOf('https://foo.eth')).toEqual({ principals: [], unnamed: true })
  })

  it('does not hold a site that another row names, beside a row that does name one', () => {
    const { store } = openStore(profileWith(rowOf(monero), [1, UNREAD]))
    expect(store.holdsUnreadable(ORIGIN)).toBe(true)
    expect(store.holdsUnreadable(OTHER_ORIGIN)).toBe(false)
    expect(store.unreadPrincipalsOf(OTHER_ORIGIN)).toEqual({ principals: [], unnamed: false })
  })

  it('goes with the file: a start that reads the row whole no longer holds any site', () => {
    const userData = profileWith(rowOf(monero), [1, NAMELESS])
    writeFileSync(pathOf(userData), JSON.stringify({ version: 1, entries: (JSON.parse(textOf(userData)) as { entries: Array<{ id?: string }> }).entries.filter((row) => row.id !== undefined) }))
    const { store } = openStore(userData)
    expect(store.holdsUnreadable(ORIGIN)).toBe(false)
    expect(store.readWholeFor(ORIGIN)).toBe(true)
  })
})

describe('the ids a kept row holds', () => {
  it('match the canonical spelling of the id, so a row written another way still blocks the integration it is', () => {
    const slash = '{"id":"https://Site.Example/#future","origin":"https://Site.Example/","type":"teleport"}'
    const { store } = openStore(profileWith(rowOf(monero), [1, slash]))
    expect(store.unreadIds.has('https://Site.Example/#future')).toBe(true)
    expect(store.unreadIds.has(FUTURE)).toBe(true)
  })

  it('are not made up for an id with no site in it', () => {
    const { store } = openStore(profileWith(rowOf(monero), [1, '{"id":"nothing","origin":"https://site.example"}']))
    expect([...store.unreadIds]).toEqual(['nothing'])
  })
})

describe('the rows a file holds, counted against the 1024 this build writes', () => {
  const kept = (count: number): string[] => Array.from({ length: count }, (_, index) => `{"id":"https://kept.example#k${String(index)}","origin":"https://kept.example","type":"teleport"}`)
  const textOfRows = (rows: readonly IntegrationEntry[]): string[] => {
    const userData = profile()
    new RegistryStore(userData, { writable: true, log: quiet }).save([], rows)
    return (JSON.parse(textOf(userData)) as { entries: unknown[] }).entries.map((row) => JSON.stringify(row))
  }

  it('leave the room whole when the rows are rows this build cannot read', () => {
    const userData = profile()
    writeInstalled(userData, `{"version":1,"entries":[${kept(MAX_ROWS + 500).join(',')}]}`)
    const { store } = openStore(userData)
    expect(store.roomForRows()).toBe(MAX_ROWS)
    expect(store.fits(rowOf(monero))).toBe(true)
    store.save([], rowOf(monero))
    expect(idsOf(userData)).toHaveLength(MAX_ROWS + 501)
  })

  it('are all read when the rows this build can read stand past the first 1024 items', () => {
    const userData = profile()
    const rows = textOfRows(widgetRows(3))
    writeInstalled(userData, `{"version":1,"entries":[${[...kept(MAX_ROWS + 10), ...rows].join(',')}]}`)
    const { store, rows: read } = openStore(userData)
    expect(read.map((row) => row.id)).toEqual(widgetRows(3).map((row) => row.id))
    expect(store.roomForRows()).toBe(MAX_ROWS - 3)
    expect(store.unreadIds.size).toBe(MAX_ROWS + 10)
  })

  it('count the rows this build writes alone: the last one that fits is written and read back', () => {
    const userData = profile()
    writeInstalled(userData, `{"version":1,"entries":[${[...kept(30), ...textOfRows(widgetRows(MAX_ROWS - 1))].join(',')}]}`)
    const { store, rows } = openStore(userData)
    expect(rows).toHaveLength(MAX_ROWS - 1)
    expect(store.roomForRows()).toBe(1)
    const one = widgetRows(MAX_ROWS)[MAX_ROWS - 1]
    if (one === undefined) throw new Error('no row')
    expect(store.fits([...rows, one])).toBe(true)
    expect(store.fits([...rows, one, ...widgetRows(1, OTHER_ORIGIN)])).toBe(false)
  })

  it('read the newest 1024 and keep the older ones as the file has them, when a file lists more', () => {
    const userData = profile()
    const rows = textOfRows(widgetRows(MAX_ROWS + 2))
    writeInstalled(userData, `{"version":1,"entries":[${rows.join(',')}]}`)
    const { store, rows: read } = openStore(userData)
    expect(read.map((row) => row.id)).toEqual(widgetRows(MAX_ROWS + 2).slice(2).map((row) => row.id))
    expect(store.roomForRows()).toBe(0)
    expect(store.unreadIds.has(widgetRows(1)[0]?.id ?? '')).toBe(true)
    store.save([], read.map((row, index) => index === 0 ? { ...row, state: 'off' as const } : row))
    const after = (JSON.parse(textOf(userData)) as { entries: Array<{ id: string }> }).entries
    expect(after.slice(0, 2).map((row) => row.id)).toEqual(widgetRows(2).map((row) => row.id))
    expect(JSON.stringify(after[0])).toBe(rows[0])
    expect(after).toHaveLength(MAX_ROWS + 2)
  })
})

describe('the rows kept, said apart in the log and the report', () => {
  const noted: Array<{ code: string | undefined, summary: string }> = []
  afterEach(() => { setProblemNoter(() => undefined) })
  const open = (rows: readonly string[]): string[] => {
    noted.length = 0
    setProblemNoter((problem) => { noted.push({ code: problem.code, summary: problem.summary }); return 'note' })
    const userData = profile()
    new RegistryStore(userData, { writable: true, log: quiet }).save([], widgetRows(MAX_ROWS + 2))
    const texts = (JSON.parse(textOf(userData)) as { entries: unknown[] }).entries.map((row) => JSON.stringify(row))
    writeInstalled(userData, `{"version":1,"entries":[${[...texts, ...rows].join(',')}]}`)
    const logged: string[] = []
    openStore(userData, (message) => { logged.push(message) })
    return logged
  }

  it('tell the rows this build cannot read from the readable rows past the 1024, which it can read and keeps', () => {
    const logged = open([UNREAD])
    expect(logged).toEqual([
      '[integrations] 1 installed rows this build cannot read are kept as the file has them',
      `[integrations] 2 older installed rows are past the ${String(MAX_ROWS)} this build reads, and are kept as the file has them and do not act`
    ])
    expect(noted.map((note) => note.code)).toEqual(['kept-rows', 'rows-past-cap'])
    expect(noted[0]?.summary).toContain('1 installed integration entry it cannot read')
    expect(noted[1]?.summary).toContain('2 older installed integration entries past the most it reads')
  })

  it('say nothing of rows it cannot read when every row kept is a readable one past the cap', () => {
    const logged = open([])
    expect(logged).toEqual([`[integrations] 2 older installed rows are past the ${String(MAX_ROWS)} this build reads, and are kept as the file has them and do not act`])
    expect(noted.map((note) => note.code)).toEqual(['rows-past-cap'])
  })
})

describe('the keys of rows that are gone, carried for an undo', () => {
  const EXTRA = ',"future":{"a":[1, 2]}}'
  const withKeys = (rows: readonly IntegrationEntry[]): string => {
    const userData = profile()
    new RegistryStore(userData, { writable: true, log: quiet }).save([], rows)
    const withExtra = (JSON.parse(textOf(userData)) as { entries: unknown[] }).entries.map((row) => `${JSON.stringify(row).slice(0, -1)}${EXTRA}`)
    writeInstalled(userData, `{"version":1,"entries":[${withExtra.join(',')}]}`)
    return userData
  }

  it('keep the newest when more rows were removed than the cap holds, so the undo of the last removal finds its keys', () => {
    const all = widgetRows(300)
    const userData = withKeys(all)
    const { store, rows } = openStore(userData)
    const last = rows[rows.length - 1]
    if (last === undefined) throw new Error('no row')
    store.save([], [last])
    store.save([], [])
    expect(textOf(userData)).not.toContain('future')
    store.save([], [last])
    expect(textOf(userData)).toContain(`${EXTRA.slice(1, -1)}`)
    expect(idsOf(userData)).toEqual([last.id])
  })

  /** A profile of 301 rows with unknown keys, where the first 300 have each been replaced in place (a new `installedAt`) in this session; the store, the rows as read, the rows now, and the last row. */
  function replacedInPlace (): { readonly userData: string, readonly store: RegistryStore, readonly rows: readonly IntegrationEntry[], readonly now: readonly IntegrationEntry[], readonly last: IntegrationEntry } {
    const userData = withKeys(widgetRows(301))
    const { store, rows } = openStore(userData)
    const last = rows[rows.length - 1]
    if (last === undefined) throw new Error('no row')
    let now = rows
    for (let from = 0; from < 300; from += 100) {
      now = now.map((row, index) => index >= from && index < from + 100 ? { ...row, installedAt: row.installedAt + 1 } : row)
      store.save([], now)
    }
    expect(textOf(userData).split('"future"')).toHaveLength(2)
    return { userData, store, rows, now, last }
  }

  it('keep the row that has just left as the newest when more rows than the cap were replaced in place before it, for the undo of its update', () => {
    const { userData, store, now, last } = replacedInPlace()
    store.save([], now.map((row) => row === last ? { ...row, installedAt: row.installedAt + 1 } : row))
    store.save([], now)
    expect(textOf(userData)).toContain(`${EXTRA.slice(1, -1)}`)
    expect(textOf(userData).split('"future"')).toHaveLength(2)
  })

  it('keep the row that has just left as the newest when more rows than the cap were replaced in place before it, for the undo of its removal', () => {
    const { userData, store, now, last } = replacedInPlace()
    store.save([], now.filter((row) => row !== last))
    store.save([], now)
    expect(textOf(userData)).toContain(`${EXTRA.slice(1, -1)}`)
    expect(textOf(userData).split('"future"')).toHaveLength(2)
  })

  it('keep the keys of the newest 256 rows that left, and let go of the oldest', () => {
    const { userData, store, rows } = replacedInPlace()
    store.save([], rows)
    const withKey = (JSON.parse(textOf(userData)) as { entries: Array<{ id: string, future?: unknown }> }).entries.flatMap((row, index) => row.future === undefined ? [] : [index])
    expect(withKey).toEqual([...Array.from({ length: 256 }, (_, index) => 44 + index), 300])
  })
})

describe('the principal a kept row writes', () => {
  const written = '{"id":"nothing","principal":"integration:https://other.example#held","type":"teleport"}'

  it('is named with the one its id gives, and the site it names holds the row', () => {
    const { store } = openStore(profileWith(rowOf(monero), [1, written], [2, UNREAD.replace('#future', '#both').replace('"type"', '"principal": "integration:https://site.example#spare", "type"')]))
    expect(store.unreadPrincipalsOf(OTHER_ORIGIN)).toEqual({ principals: ['integration:https://other.example#held'], unnamed: false })
    expect(store.unreadPrincipalsOf(ORIGIN).principals.toSorted()).toEqual(['integration:https://site.example#both', 'integration:https://site.example#spare'])
    expect(store.readWholeFor(OTHER_ORIGIN)).toBe(false)
    expect(store.readWholeFor('https://third.example')).toBe(true)
  })

  it('is ignored when it is not the principal of an integration', () => {
    const odd = '{"id":"nothing","principal":"https://other.example","type":"teleport"}'
    const { store } = openStore(profileWith(rowOf(monero), [1, odd]))
    expect([...store.unreadOrigins]).toEqual([])
    expect(store.unreadPrincipalsOf(OTHER_ORIGIN)).toEqual({ principals: [], unnamed: true })
  })
})

describe('a row kept beside rows that come and go', () => {
  it('stays where the last save put it when the row it followed is removed and added again across saves', () => {
    const userData = profileWith(rowOf(monero, sol), [1, UNREAD])
    const { store, rows } = openStore(userData)
    const [first, second] = rows
    if (first === undefined || second === undefined) throw new Error('rows')
    store.save([], [second])
    expect(idsOf(userData)).toEqual([FUTURE, second.id])
    store.save([], [second, first])
    expect(idsOf(userData)).toEqual([FUTURE, second.id, first.id])
    store.save([], [first])
    expect(idsOf(userData)).toEqual([FUTURE, first.id])
    expect(openStore(userData).store.readWhole).toBe(false)
  })
})

describe('a file that holds no list of rows', () => {
  it.each([
    ['no list', { version: 1 }],
    ['a text where the list goes', { version: 1, entries: 'rows' }],
    ['an object where the list goes', { version: 1, entries: { a: 1 } }]
  ])('with %s is set aside in a copy and is not read whole, and no save writes it over', (_why, file) => {
    const userData = profile()
    const text = JSON.stringify(file)
    writeInstalled(userData, text)
    const { store, rows } = openStore(userData)
    expect(rows).toEqual([])
    expect(store.readWhole).toBe(false)
    expect(readFileSync(`${pathOf(userData)}.corrupt`, 'utf8')).toBe(text)
    expect(() => { store.save([], rowOf(monero)) }).toThrow(RegistryStoreError)
    expect(textOf(userData)).toBe(text)
    expect(readFileSync(`${pathOf(userData)}.corrupt`, 'utf8')).toBe(text)
  })

  it('is not set aside when the list is empty', () => {
    const userData = profile()
    writeInstalled(userData, '{"version":1,"entries":[]}')
    expect(openStore(userData).store.readWhole).toBe(true)
    expect(existsSync(`${pathOf(userData)}.corrupt`)).toBe(false)
  })
})

describe('the text of the rows of a file', () => {
  it('is each element as it was written, whatever it holds', () => {
    const tricky = '{"a":"x],\\"}","b":[1,[2,{"c":"}"}]],"d":{"e":[]}}'
    expect(rawRows(`{ "version": 1, "entries": [ ${tricky} , 7 ,"a,b]" , null, [ ] ,\n  ${UNREAD}\n] }`)).toEqual([tricky, '7', '"a,b]"', 'null', '[ ]', UNREAD])
  })

  it('is read from the entries the parsed file has, when the key is repeated or comes after others', () => {
    expect(rawRows('{"entries":[1],"version":1,"other":{"entries":[2]},"entries":[3,4]}')).toEqual(['3', '4'])
    expect(rawRows('{"version":1,"entries":[]}')).toEqual([])
  })

  it('has the members of an object as written, the key decoded and the text of key and value kept', () => {
    expect(rawMembers('{ "a" : 1.0 , "b\\u0041":[1, 2],"a":2 }')).toEqual([
      { key: 'a', member: '"a":1.0' },
      { key: 'bA', member: '"b\\u0041":[1, 2]' },
      { key: 'a', member: '"a":2' }
    ])
    expect(rawMembers('[1]')).toBeUndefined()
  })

  it('is nothing for a file that holds no list of rows', () => {
    expect(rawRows('{"version":1}')).toBeUndefined()
    expect(rawRows('{"version":1,"entries":{"a":1}}')).toBeUndefined()
    expect(rawRows('[1]')).toBeUndefined()
  })
})
