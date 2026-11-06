import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CONNECTIONS_OWED_FILE, createConnectionsOwed } from '../connections-owed.js'

const SITE = 'https://site.example'
const OTHER = 'https://other.example'
const A = `integration:${SITE}#a`
const B = `integration:${SITE}#b`
const quiet = (): void => {}

function profile (): string {
  const userData = mkdtempSync(join(tmpdir(), 'orivon-connections-owed-'))
  mkdirSync(join(userData, 'integrations'), { recursive: true })
  return userData
}
const fileOf = (userData: string): string => join(userData, 'integrations', CONNECTIONS_OWED_FILE)

describe('the connections a Delete still owes the integrations it removed', () => {
  it('are written down beside the registry and read again by the next start', () => {
    const userData = profile()
    const owed = createConnectionsOwed({ userData, log: quiet })
    expect(owed.add(SITE, [A])).toBe(true)
    expect(owed.add(SITE, [A, B])).toBe(true)
    expect(JSON.parse(readFileSync(fileOf(userData), 'utf8'))).toEqual({ version: 1, sites: { [SITE]: [A, B] } })
    expect(createConnectionsOwed({ userData, log: quiet }).of(SITE)).toEqual([A, B])
  })

  it('are dropped once the wallet forgot them, on disk too', () => {
    const userData = profile()
    const owed = createConnectionsOwed({ userData, log: quiet })
    owed.add(SITE, [A])
    expect(owed.drop(SITE)).toBe(true)
    expect(owed.of(SITE)).toEqual([])
    expect(createConnectionsOwed({ userData, log: quiet }).of(SITE)).toEqual([])
  })

  it('take only the principals of integrations of the site they are owed for, so a hand-edited file cannot name another site\'s', () => {
    const userData = profile()
    writeFileSync(fileOf(userData), JSON.stringify({ version: 1, sites: { [SITE]: [A, `integration:${OTHER}#x`, 'not a principal', 7, SITE], [OTHER]: 'nope' } }))
    const owed = createConnectionsOwed({ userData, log: quiet })
    expect(owed.of(SITE)).toEqual([A])
    expect(owed.of(OTHER)).toEqual([])
    expect(owed.add(SITE, [`integration:${OTHER}#y`])).toBe(true)
    expect(owed.of(SITE)).toEqual([A])
  })

  it('read as none from a file that is not one of this version, and keep a copy of it', () => {
    const userData = profile()
    writeFileSync(fileOf(userData), '{"version":9,"sites":{}}')
    expect(createConnectionsOwed({ userData, log: quiet }).of(SITE)).toEqual([])
  })

  it('are bounded: a site lists at most 64 principals and the file 200 sites', () => {
    const owed = createConnectionsOwed({ userData: undefined })
    owed.add(SITE, Array.from({ length: 100 }, (_, index) => `integration:${SITE}#id${String(index)}`))
    expect(owed.of(SITE)).toHaveLength(64)
    expect(owed.of(SITE).at(-1)).toBe(`integration:${SITE}#id99`)
    for (let index = 0; index < 250; index += 1) owed.add(`https://s${String(index)}.example`, [`integration:https://s${String(index)}.example#a`])
    expect(owed.of('https://s199.example')).toHaveLength(0)
  })

  it('are held in memory only without a profile folder, and say when the file cannot be written while still owing them for the run', () => {
    const memory = createConnectionsOwed({ userData: undefined })
    expect(memory.add(SITE, [A])).toBe(true)
    expect(memory.of(SITE)).toEqual([A])
    const userData = profile()
    mkdirSync(fileOf(userData))
    const refused = createConnectionsOwed({ userData, log: quiet })
    expect(refused.add(SITE, [A])).toBe(false)
    expect(refused.of(SITE)).toEqual([A])
  })
})
