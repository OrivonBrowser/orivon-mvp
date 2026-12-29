import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { LoadChoicesStore } from '../load-choices.js'

const dirs: string[] = []
const SITE = 'https://pick.eth'
const SWARM_ROW = 'https://swarm.orivon.eth#swarm@bzz'
const OTHER = 'https://other.eth'
const noted: NewProblem[] = []
setProblemNoter((problem) => { noted.push(problem); return 'note' })
afterEach(() => { noted.length = 0; for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

/** A profile folder with a load-choices.json that holds `text`. */
function seeded (text: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-load-blocked-'))
  dirs.push(dir)
  const file = join(dir, 'verifier', 'load-choices.json')
  mkdirSync(join(dir, 'verifier'))
  writeFileSync(file, text)
  return file
}
const owedOf = (file: string): string => join(file, '..', 'load-choices-owed.json')
const open = (file: string): LoadChoicesStore => new LoadChoicesStore(file, undefined, () => {})
const textOf = (file: string): string => readFileSync(file, 'utf8')

/** What a build that wrote the file with a source, a cross-check and a confirmation for two sites left. */
const READABLE = `{"version":1,"sites":{"${SITE}":{"from":"https","crossCheck":true,"confirmedGrants":["https store"]},"${OTHER}":{"from":"${SWARM_ROW}","confirmedGrants":["https wallet"]}}}`
const NEWER = READABLE.replace('"version":1', '"version":2')

describe('a store whose file is left as it is', () => {
  it('answers from doubt for every site: no source, and the check across sources on', () => {
    const store = open(seeded(NEWER))
    for (const origin of [SITE, OTHER, 'https://never-seen.eth']) expect(store.get(origin)).toEqual({ crossCheck: true })
    expect(store.confirmedGrants(SITE, 'https')).toEqual([])
  })

  it('refuses the three forgets, so a Delete and a clear say they did not finish, and owes each', () => {
    const file = seeded(NEWER)
    const store = open(file)
    expect(() => { store.forget(SITE) }).toThrow('written down')
    expect(() => { store.forgetConfirmedGrants(SITE) }).toThrow('written down')
    expect(() => { store.forgetAll() }).toThrow('made at the first start that can read the file')
    expect(JSON.parse(textOf(owedOf(file)))).toEqual({ version: 1, origins: [SITE, '*'] })
    expect(textOf(file)).toBe(NEWER)
  })

  it('says the forget could not be written down when the list of what is owed cannot be written', () => {
    const file = seeded(NEWER)
    mkdirSync(owedOf(file))
    expect(() => { open(file).forget(SITE) }).toThrow('could not be written down either')
  })

  it('makes a forget owed for a site at the first load that reads the file: its source, its cross-check and its confirmations are gone, and no other site\'s', () => {
    const file = seeded(NEWER)
    expect(() => { open(file).forget(SITE) }).toThrow()
    expect(() => { open(file).forgetConfirmedGrants(SITE) }).toThrow()
    writeFileSync(file, READABLE)
    const next = open(file)
    expect(next.get(SITE)).toEqual({ crossCheck: false })
    expect(next.confirmedGrants(SITE, 'https')).toEqual([])
    expect(next.get(OTHER)).toEqual({ from: SWARM_ROW, crossCheck: false })
    expect(next.confirmedGrants(OTHER, 'https')).toEqual(['wallet'])
    expect(textOf(file)).not.toContain(SITE)
    expect(textOf(file)).toContain(OTHER)
    expect(JSON.parse(textOf(owedOf(file)))).toEqual({ version: 1, origins: [] })
    expect(open(file).get(SITE)).toEqual({ crossCheck: false })
  })

  it('makes a forget of every site owed at the first load that reads the file, and keeps the members of the file that name no site', () => {
    const file = seeded(NEWER)
    expect(() => { open(file).forgetAll() }).toThrow()
    writeFileSync(file, READABLE.replace('"version":1,', '"version":1,"keep":3,'))
    const next = open(file)
    expect(next.get(SITE)).toEqual({ crossCheck: false })
    expect(next.get(OTHER)).toEqual({ crossCheck: false })
    expect(JSON.parse(textOf(file))).toEqual({ version: 1, keep: 3, sites: {} })
    expect(JSON.parse(textOf(owedOf(file)))).toEqual({ version: 1, origins: [] })
  })

  it('keeps the debt when the file is still left as it is at the next start, and pays it at the one that reads it', () => {
    const file = seeded(NEWER)
    expect(() => { open(file).forget(SITE) }).toThrow()
    expect(open(file).get(SITE)).toEqual({ crossCheck: true })
    expect(JSON.parse(textOf(owedOf(file)))).toEqual({ version: 1, origins: [SITE] })
    writeFileSync(file, READABLE)
    expect(open(file).get(SITE)).toEqual({ crossCheck: false })
  })

  it('drops the forgets it owes at a start that finds bytes that are not JSON, which the store starts over once they are copied, so a choice made since is not taken back at the next', async () => {
    const file = seeded(NEWER)
    expect(() => { open(file).forget(SITE) }).toThrow()
    expect(() => { open(file).forgetAll() }).toThrow()
    writeFileSync(file, '{ not json')
    const lines: string[] = []
    const second = new LoadChoicesStore(file, undefined, (line) => { lines.push(line) })
    expect(second.setFrom(SITE, SWARM_ROW)).toBe(true)
    expect(second.setCrossCheck(SITE, true)).toBe(true)
    await second.flush()
    expect(open(file).get(SITE)).toEqual({ from: SWARM_ROW, crossCheck: true })
    expect(JSON.parse(textOf(owedOf(file)))).toEqual({ version: 1, origins: [] })
    expect(lines.join('\n')).toContain('dropped')
  })

  it('keeps the forgets it owes at a start that finds no file, and makes them at the start that reads a file put back', () => {
    const file = seeded(NEWER)
    expect(() => { open(file).forget(SITE) }).toThrow()
    expect(() => { open(file).forgetAll() }).toThrow()
    rmSync(file)
    expect(open(file).get(SITE)).toEqual({ crossCheck: false })
    expect(JSON.parse(textOf(owedOf(file)))).toEqual({ version: 1, origins: [SITE, '*'] })
    writeFileSync(file, READABLE)
    const next = open(file)
    expect(next.get(SITE)).toEqual({ crossCheck: false })
    expect(next.get(OTHER)).toEqual({ crossCheck: false })
    expect(JSON.parse(textOf(file))).toEqual({ version: 1, sites: {} })
    expect(JSON.parse(textOf(owedOf(file)))).toEqual({ version: 1, origins: [] })
  })

  it('makes the forget again before a choice is kept at a start that finds no file, so the choice made since is not taken back at the next', async () => {
    const file = seeded(NEWER)
    expect(() => { open(file).forget(SITE) }).toThrow()
    rmSync(file)
    const second = open(file)
    expect(second.setFrom(SITE, SWARM_ROW)).toBe(true)
    await second.flush()
    expect(open(file).get(SITE)).toEqual({ from: SWARM_ROW, crossCheck: false })
    expect(JSON.parse(textOf(owedOf(file)))).toEqual({ version: 1, origins: [] })
  })

  it('does not say the forgets it owes were dropped when the list of them could not be written, and keeps them on it', () => {
    const file = seeded(NEWER)
    expect(() => { open(file).forget(SITE) }).toThrow()
    writeFileSync(file, '{ not json')
    const stuck = `${owedOf(file)}.${String(process.pid)}.tmp`
    mkdirSync(stuck)
    const lines: string[] = []

    new LoadChoicesStore(file, undefined, (line) => { lines.push(line) }).get(SITE)
    rmSync(stuck, { recursive: true })

    expect(lines.join('\n')).toContain('could not be taken off the list')
    expect(lines.join('\n')).not.toContain('dropped')
    expect(JSON.parse(textOf(owedOf(file)))).toEqual({ version: 1, origins: [SITE] })
  })

  it('keeps a forget it made but could not take off the list from being made again over a choice made since: the choice is refused until the forget is finished', async () => {
    const file = seeded(NEWER)
    expect(() => { open(file).forget(SITE) }).toThrow()
    writeFileSync(file, READABLE)
    const stuck = `${owedOf(file)}.${String(process.pid)}.tmp`
    mkdirSync(stuck)
    const lines: string[] = []

    const second = new LoadChoicesStore(file, undefined, (line) => { lines.push(line) })
    expect(second.get(SITE)).toEqual({ crossCheck: false })

    expect(lines.join('\n')).toContain('could not be taken off the list')
    expect(noted).toContainEqual(expect.objectContaining({ area: 'load-choices-owed', code: 'owed-unpaid', detail: 'load-choices.json and load-choices-owed.json' }))
    expect(second.refusalOf(SITE)).toContain('could not be finished')
    expect(second.setFrom(SITE, SWARM_ROW)).toBe(false)
    expect(second.setCrossCheck(SITE, true)).toBe(false)
    expect(second.setFrom(OTHER, 'https')).toBe(true)
    expect(second.get(SITE)).toEqual({ crossCheck: false })
    expect(JSON.parse(textOf(owedOf(file)))).toEqual({ version: 1, origins: [SITE] })

    rmSync(stuck, { recursive: true })
    expect(second.setFrom(SITE, SWARM_ROW)).toBe(true)
    await second.flush()

    expect(JSON.parse(textOf(owedOf(file)))).toEqual({ version: 1, origins: [] })
    expect(open(file).get(SITE)).toEqual({ from: SWARM_ROW, crossCheck: false })
  })

  it('refuses every choice while the list of forgets it owes cannot be read, since one it holds may be for the site', () => {
    const file = seeded(READABLE)
    writeFileSync(owedOf(file), '{"version":2,"origins":[]}')
    const store = open(file)

    expect(store.refusalOf(SITE)).toContain('could not be read')
    expect(noted).toContainEqual(expect.objectContaining({ area: 'load-choices-owed', code: 'blocked', detail: 'load-choices.json and load-choices-owed.json' }))
    expect(store.setFrom(SITE, SWARM_ROW)).toBe(false)
    expect(store.get(SITE)).toEqual({ from: 'https', crossCheck: true })
  })

  it('tells the person how to get out of a refusal that lasts: restart, and move both the file of the choices and the list of forgets', () => {
    const restart = 'Restart Orivon; if this stays, move both load-choices.json and load-choices-owed.json out of your profile folder.'
    const unread = seeded(READABLE)
    writeFileSync(owedOf(unread), '{"version":2,"origins":[]}')
    expect(open(unread).refusalOf(SITE)).toContain(restart)

    const file = seeded(NEWER)
    expect(() => { open(file).forget(SITE) }).toThrow()
    writeFileSync(file, READABLE)
    mkdirSync(`${owedOf(file)}.${String(process.pid)}.tmp`)
    const unfinished = open(file).refusalOf(SITE)
    expect(unfinished).toContain('could not be finished')
    expect(unfinished).toContain(restart)
  })

  it('is not a clear that finished while the list of forgets it owes cannot be read, since every choice stays refused', () => {
    const file = seeded(READABLE)
    writeFileSync(owedOf(file), '{"version":2,"origins":[]}')
    const store = open(file)

    expect(() => { store.forgetAll() }).toThrow('still owes')

    expect(store.get(SITE)).toEqual({ crossCheck: false })
    expect(store.setFrom(SITE, SWARM_ROW)).toBe(false)
  })

  it('is not a clear that finished while a forget of every site stays on the list, and is one once the list can be cleared', () => {
    const file = seeded(NEWER)
    expect(() => { open(file).forgetAll() }).toThrow('written down')
    writeFileSync(file, READABLE)
    const stuck = `${owedOf(file)}.${String(process.pid)}.tmp`
    mkdirSync(stuck)
    const store = open(file)
    expect(store.setFrom(SITE, SWARM_ROW)).toBe(false)

    expect(() => { store.forgetAll() }).toThrow('still owes')

    rmSync(stuck, { recursive: true })
    expect(() => { store.forgetAll() }).not.toThrow()
    expect(store.setFrom(SITE, SWARM_ROW)).toBe(true)
  })

  it('leaves a store that reads its file, and a private session, with nothing owed and nothing refused', () => {
    const file = seeded(READABLE)
    const store = open(file)
    store.forget(SITE)
    store.forgetAll()
    expect(existsSync(owedOf(file))).toBe(false)
    expect(() => { new LoadChoicesStore(null).forgetAll() }).not.toThrow()
  })
})
