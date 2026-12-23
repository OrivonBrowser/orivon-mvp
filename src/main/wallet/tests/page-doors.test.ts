import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createDoorBook, declaredDoors, holderOf, readDoorFile } from '../page-doors.js'
import { FIXTURE_DOOR, row } from './page-door-support.js'
import type { Integration } from '../../../contracts/index.js'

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
