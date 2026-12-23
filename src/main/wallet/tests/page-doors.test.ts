import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { checkedDoor, createDoorBook, declaredDoors, drawnDoor, holderOf, readDoorFile } from '../page-doors.js'
import { FIXTURE_DOOR, row } from './page-door-support.js'
import type { Integration, PageDoor } from '../../../contracts/index.js'

const ICON = 'data:image/png;base64,AAAA'
let userData: string
beforeEach(() => { userData = mkdtempSync(join(tmpdir(), 'orivon-doors-')) })
afterEach(() => { rmSync(userData, { recursive: true, force: true }) })
const file = () => join(userData, 'integrations', 'page-doors.json')
const stored = (doors: unknown[]) => { mkdirSync(join(userData, 'integrations'), { recursive: true }); writeFileSync(file(), JSON.stringify({ version: 1, doors })) }

describe('the doors of the active Cryptos', () => {
  it('are those of an installed Crypto that is on, and only the first of two of one name', () => {
    expect(declaredDoors([row()], () => ICON)).toEqual([{ door: FIXTURE_DOOR, icon: ICON, codes: ['COIN_0_1'] }])
    const twice = row(FIXTURE_DOOR, { declaration: { type: 'crypto', id: 'coin', codes: ['COIN_0_1'], page: [FIXTURE_DOOR, FIXTURE_DOOR] } })
    expect(declaredDoors([twice], () => undefined)).toHaveLength(1)
    expect(declaredDoors([row(FIXTURE_DOOR, { state: 'off' })], () => undefined)).toEqual([])
    expect(declaredDoors([row(FIXTURE_DOOR, { builtIn: true })], () => undefined)).toEqual([])
  })

  it('draws no picture that is not a data image', () => {
    for (const bad of ['https://x.example/a.png', 'data:text/html;base64,AAAA', `data:image/png;base64,${'A'.repeat(20_000)}`]) expect(declaredDoors([row()], () => bad)[0]?.icon).toBe('')
  })

  it('answers a call with the Crypto active now, not with the one the list was made from', () => {
    expect(holderOf([row()], FIXTURE_DOOR.name, ['COIN_0_1' as never])?.code).toBe('COIN_0_1')
    expect(holderOf([row(FIXTURE_DOOR, { state: 'off' })], FIXTURE_DOOR.name, ['COIN_0_1' as never])).toBeUndefined()
    expect(holderOf([row()], 'other', ['COIN_0_1' as never])).toBeUndefined()
  })
})

describe('how much every page is handed', () => {
  const many = (count: number, of: (at: string) => string): string[] => Array.from({ length: count }, (_, at) => of(String(at).padStart(2, '0')))
  /** A door at every limit of the manifest reader, in letters of three bytes where it takes any. */
  const largest = (at: number): PageDoor => ({
    ...FIXTURE_DOOR,
    name: `L${String(at).padEnd(31, 'a')}Providers.${'A'.repeat(64)}`,
    title: '\u6c34'.repeat(60),
    methods: many(16, (n) => `m${n}${'a'.repeat(61)}.${'b'.repeat(64)}`),
    constants: Object.fromEntries(many(16, (n) => `c${n}${'a'.repeat(61)}.${'b'.repeat(64)}`).map((name) => [name, '\u6c34'.repeat(200)])),
    events: many(16, (n) => `e${n}${'a'.repeat(61)}`),
    announce: { event: `${'a'.repeat(32)}:announceProvider`, asks: `${'a'.repeat(32)}:requestProvider`, rdns: many(4, (n) => `${n}${'a'.repeat(60)}`).join('.') },
    asks: many(32, (n) => `a${n}${'a'.repeat(61)}`),
    quiet: { answers: Object.fromEntries(many(4, (n) => `q${n}`).map((name) => [name, { value: 'x'.repeat(3_900) }])), left: { events: [{ name: `e00${'a'.repeat(61)}`, value: 1 }], told: {} } }
  })
  const crypto = (code: string, doors: readonly PageDoor[]) => row(FIXTURE_DOOR, { id: code, principal: code, key: code, declaration: { type: 'crypto', id: 'coin', codes: [code], page: doors } })
  const PICTURE = `data:image/png;base64,${'A'.repeat(9_000)}`

  it('is at most eight doors, and one picture\'s worth of pictures: a picture is given up, never its door', () => {
    const doors = (first: string, count: number): PageDoor[] => Array.from({ length: count }, (_, at) => ({ ...FIXTURE_DOOR, name: `CoinProviders.${first}${String(at)}` }))
    const found = declaredDoors([crypto('COIN_0_1', doors('A', 4))], () => PICTURE)
    expect(found.map((held) => held.door.name)).toEqual(doors('A', 4).map((door) => door.name))
    expect(found.map((held) => held.icon !== '')).toEqual([true, false, false, false])
    const three = ['COIN_0_1', 'OTHER_0_1', 'THIRD_0_1'].map((code, at) => crypto(code, doors('ABC'.charAt(at), 4)))
    expect(declaredDoors(three, () => undefined)).toHaveLength(8)
  })

  it('leaves out no door for its length, and a private window reads the largest eight from the file as a normal one offers them', async () => {
    const doors = [0, 1, 2, 3].map(largest)
    // The reader takes them as they are.
    for (const door of doors) expect(checkedDoor(door, ['COIN_0_1'] as never)).toBeDefined()
    const rows = [crypto('COIN_0_1', doors), crypto('OTHER_0_1', doors.map((door, at) => ({ ...door, name: `M${String(at)}Providers.A` })))]
    const book = createDoorBook({ userData, isPrivate: false, entries: () => rows })
    await book.refresh()
    expect(book.doors()).toHaveLength(8)
    expect(createDoorBook({ userData, isPrivate: true, entries: () => [] }).doors()).toEqual(book.doors())
  })

  it('holds nothing of a door that a page is not drawn', () => {
    expect(Object.keys(drawnDoor({ door: { ...FIXTURE_DOOR, accountless: true }, icon: '', codes: ['COIN_0_1'] as never })).sort()).toEqual(['absent', 'constants', 'declined', 'events', 'failure', 'icon', 'methods', 'name', 'title'])
  })
})

describe('the file of a profile', () => {
  it('holds only doors the manifest reader would take', () => {
    stored([{ door: FIXTURE_DOOR, icon: ICON, codes: ['COIN_0_1'] }, { door: { ...FIXTURE_DOOR, name: '__proto__' }, codes: ['COIN_0_1'] }, { door: { name: 'x' }, codes: ['COIN_0_1'] }, { door: FIXTURE_DOOR, codes: 'COIN_0_1' }, null])
    expect(readDoorFile(userData)?.map((each) => each.door.name)).toEqual([FIXTURE_DOOR.name])
    writeFileSync(file(), '{ not json')
    expect(readDoorFile(userData)).toBeUndefined()
  })

  it('is what a private session offers, though its own registry has no Crypto, and it writes none', async () => {
    stored([{ door: FIXTURE_DOOR, icon: ICON, codes: ['COIN_0_1'] }])
    const before = readFileSync(file(), 'utf8')
    const book = createDoorBook({ userData, isPrivate: true, entries: () => [] })
    await book.refresh()
    expect(book.doors().map((each) => each.door.name)).toEqual([FIXTURE_DOOR.name])
    expect(readFileSync(file(), 'utf8')).toBe(before)
  })

  it('offers the doors of the packages the build carries in a private session with no profile behind it, as a first normal window does', () => {
    const carried = [row().declaration as Integration]
    const names = (isPrivate: boolean): string[] => createDoorBook({ userData, isPrivate, entries: () => isPrivate ? [] : [row()], carried: () => carried }).doors().map((each) => each.door.name)
    expect(names(true)).toEqual([FIXTURE_DOOR.name])
    expect(names(true)).toEqual(names(false))
  })

  it('gives those doors the pictures the packages carry, as an install draws them, once they are read', async () => {
    const declaration = row().declaration as Integration
    const book = createDoorBook({ userData, isPrivate: true, entries: () => [], carried: () => [declaration], carriedIcons: () => async (each) => each === declaration ? ICON : undefined })
    expect(book.doors().map((held) => held.icon)).toEqual([''])
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(book.doors().map((held) => held.icon)).toEqual([ICON])
  })

  it('is written by a normal session with the pictures, and not before there is a door', async () => {
    let rows = [] as ReturnType<typeof row>[]
    const book = createDoorBook({ userData, isPrivate: false, entries: () => rows, icons: async () => new Map([[row().id, ICON]]) })
    await book.refresh()
    expect(existsSync(file())).toBe(false)
    rows = [row()]
    await book.refresh()
    expect(readDoorFile(userData)).toEqual([{ door: FIXTURE_DOOR, icon: ICON, codes: ['COIN_0_1'] }])
    rows = []
    await book.refresh()
    expect(readDoorFile(userData)).toEqual([])
  })
})
