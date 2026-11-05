import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { RegistryStore } from '../registry-store.js'
import { MAX_UNREAD_BYTES, MAX_UNREAD_ROWS, rawRows } from '../unread-rows.js'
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

  it('does not keep a row past the rows a file may hold', () => {
    const userData = profile()
    writeInstalled(userData, `{"version":1,"entries":[${[...Array.from({ length: 1024 }, () => '7'), UNREAD].join(',')}]}`)
    const { store } = openStore(userData)
    store.save([], rowOf(monero))
    expect(idsOf(userData)).toHaveLength(1)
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

  it('leaves a file that is not usable as a whole to the copy beside it, as before', () => {
    const userData = profile()
    writeInstalled(userData, '{ not json')
    const { store } = openStore(userData)
    expect([...store.unreadOrigins]).toEqual([])
    store.save([], rowOf(monero))
    expect(readFileSync(`${pathOf(userData)}.corrupt`, 'utf8')).toBe('{ not json')
    expect(idsOf(userData)).toHaveLength(1)
  })
})

describe('the limits on what is kept', () => {
  const row = (index: number, pad = 0): string => `{"id":"https://many.example#r${String(index)}","origin":"https://many.example","pad":"${'x'.repeat(pad)}"}`
  const manyIds = (userData: string): string[] => idsOf(userData).filter((id) => id.startsWith('https://many.example'))

  it('are a number of rows: the first are kept, and the rest are logged', () => {
    const userData = profile()
    writeInstalled(userData, `{"version":1,"entries":[${Array.from({ length: MAX_UNREAD_ROWS + 3 }, (_, index) => row(index)).join(',')}]}`)
    const messages: string[] = []
    openStore(userData, (message) => messages.push(message)).store.save([], rowOf(sol))
    const kept = manyIds(userData)
    expect(kept).toHaveLength(MAX_UNREAD_ROWS)
    expect(kept[0]).toBe('https://many.example#r0')
    expect(kept.at(-1)).toBe(`https://many.example#r${String(MAX_UNREAD_ROWS - 1)}`)
    expect(messages.join('\n')).toContain(`${String(MAX_UNREAD_ROWS)} installed rows this build cannot read are kept`)
    expect(messages.join('\n')).toContain('3 installed rows this build cannot read are past')
  })

  it('are a number of bytes: the first rows that fit are kept, and the rest are logged', () => {
    const userData = profile()
    const fat = Math.floor(MAX_UNREAD_BYTES / 3)
    writeInstalled(userData, `{"version":1,"entries":[${[0, 1, 2, 3, 4].map((index) => row(index, fat)).join(',')}]}`)
    const messages: string[] = []
    openStore(userData, (message) => messages.push(message)).store.save([], rowOf(sol))
    expect(manyIds(userData)).toEqual(['https://many.example#r0', 'https://many.example#r1'])
    expect(messages.join('\n')).toContain('3 installed rows this build cannot read are past')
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

  it('is nothing for a file that holds no list of rows', () => {
    expect(rawRows('{"version":1}')).toBeUndefined()
    expect(rawRows('{"version":1,"entries":{"a":1}}')).toBeUndefined()
    expect(rawRows('[1]')).toBeUndefined()
  })
})
