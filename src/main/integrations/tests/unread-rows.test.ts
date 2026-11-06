import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { RegistryStore, RegistryStoreError } from '../registry-store.js'
import { rawMembers, rawRows } from '../unread-rows.js'
import { ORIGIN, OTHER_ORIGIN, cryptoDeclaration, installed, profile, resolverDeclaration, seeded } from './support.js'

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

const rowOf = (...inputs: Parameters<typeof seeded>): IntegrationEntry[] => [...seeded(...inputs)]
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
    expect(store.unreadPrincipalsOf(OTHER_ORIGIN)).toEqual({ principals: [], unnamed: false })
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
