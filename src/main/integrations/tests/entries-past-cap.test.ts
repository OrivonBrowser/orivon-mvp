import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import { MAX_ROWS } from '../entry-codec.js'
import { RegistryStore } from '../registry-store.js'
import { ORIGIN, createRig, searchDeclaration } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { OTHER_ORIGIN, cryptoDeclaration, grantFor, installed, profile, seeded, widgetRows } from './support.js'
import { updatesRig } from './updates-rig.js'

// What a registry does about an entry it reads and keeps past the cap, and about a file that is full in one of its two files and not in the other: the
// words an add or an update is refused with, the rooms rows and records have apart, and an update of an integration whose record does not act.
const rigs: Rig[] = []
afterEach(() => {
  setProblemNoter(() => undefined)
  for (const made of rigs.splice(0)) made.dispose()
})

const open = (userData: string, integrations = [searchDeclaration()]): Rig => {
  const made = createRig({ userData, site: { integrations } })
  rigs.push(made)
  return made
}
const grantsPath = (userData: string): string => join(userData, 'integrations', 'grants.json')
const noteCodes = (): Array<string | undefined> => {
  const codes: Array<string | undefined> = []
  setProblemNoter((problem) => { codes.push(problem.code); return 'note' })
  return codes
}

/** `count` records of other sites, readable. */
const fillers = (count: number): unknown[] => Array.from({ length: count }, (_, index) => grantFor(cryptoDeclaration('filler'), `https://f${String(index)}.example`))

/** The records of grants.json with `before` listed ahead of them. */
function listBefore (userData: string, before: readonly unknown[]): void {
  const file = JSON.parse(readFileSync(grantsPath(userData), 'utf8')) as { grants: unknown[] }
  file.grants.unshift(...before)
  writeFileSync(grantsPath(userData), JSON.stringify(file))
}

describe('an integration whose id a readable entry past the cap holds', () => {
  it('is refused with words that say the entry is past the most this version reads, not that it cannot be read, and noted so', async () => {
    const userData = profile()
    new RegistryStore(userData, { writable: true, log: () => {} }).save([], [...seeded(installed(searchDeclaration(), 'search', ORIGIN)), ...widgetRows(MAX_ROWS, OTHER_ORIGIN)])
    const codes = noteCodes()
    const made = open(userData)
    expect(made.integrations.holdsPastCapId(`${ORIGIN}#search`)).toBe(true)
    const result = await made.runner.install({ hintedUrl: ORIGIN })
    const refusals = result.outcome === 'refused' ? result.refusals : []
    expect(refusals.map((refusal) => refusal.code)).toEqual(['entry-past-cap'])
    expect(refusals[0]?.words).toContain('past the most this version reads')
    expect(refusals[0]?.words).not.toContain('cannot read')
    expect(made.asked).toEqual([])
    expect(codes).toEqual(['rows-past-cap', 'entry-past-cap'])
  })

  it('is refused the same way when a record of grants.json past the cap holds it, and not as one that cannot be read', async () => {
    const userData = profile()
    mkdirSync(join(userData, 'integrations'), { recursive: true })
    writeFileSync(grantsPath(userData), JSON.stringify({ version: 1, grants: [grantFor(cryptoDeclaration('search'), ORIGIN), ...fillers(MAX_ROWS)] }))
    const made = open(userData)
    expect(made.integrations.holdsPastCapId(`${ORIGIN}#search`)).toBe(true)
    const result = await made.runner.install({ hintedUrl: ORIGIN })
    const refusals = result.outcome === 'refused' ? result.refusals : []
    expect(refusals.map((refusal) => refusal.code)).toEqual(['entry-past-cap'])
    expect(refusals[0]?.words).not.toContain('cannot read')
  })

  it('is told as an entry this version cannot read when one of those holds it as well', async () => {
    const userData = profile()
    mkdirSync(join(userData, 'integrations'), { recursive: true })
    const future = { principal: `integration:${ORIGIN}#search`, origin: ORIGIN, declarationId: 'search', type: 'teleport' }
    writeFileSync(grantsPath(userData), JSON.stringify({ version: 1, grants: [grantFor(cryptoDeclaration('search'), ORIGIN), future, ...fillers(MAX_ROWS)] }))
    const made = open(userData)
    expect(made.integrations.holdsPastCapId(`${ORIGIN}#search`)).toBe(false)
    expect(made.integrations.holdsUnreadableId(`${ORIGIN}#search`)).toBe(true)
    const result = await made.runner.install({ hintedUrl: ORIGIN })
    expect(result.outcome === 'refused' ? result.refusals.map((refusal) => refusal.code) : []).toEqual(['unreadable-entry'])
  })
})

describe('an update of an integration whose record stands past the cap', () => {
  it('is refused and noted, and the row stays at the declaration the person accepted', async () => {
    const userData = profile()
    const first = open(userData)
    expect(await first.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    const accepted = first.integrations.entries().find((entry) => entry.id === `${ORIGIN}#search`)?.declaration
    const file = JSON.parse(readFileSync(grantsPath(userData), 'utf8')) as { grants: unknown[] }
    file.grants.push(...fillers(MAX_ROWS))
    writeFileSync(grantsPath(userData), JSON.stringify(file))
    const codes = noteCodes()
    const made = open(userData, [searchDeclaration({ background: true })])
    expect(made.integrations.grants.get(`integration:${ORIGIN}#search`)).toBeUndefined()
    const outcome = await updatesRig(made).updates.check(ORIGIN)
    expect(outcome).toMatchObject({ outcome: 'refused' })
    expect(outcome.outcome === 'refused' ? outcome.words.join(' ') : '').toContain('past the most this version reads')
    expect(codes).toEqual(['grants-past-cap', 'entry-past-cap'])
    expect(made.integrations.entries().find((entry) => entry.id === `${ORIGIN}#search`)?.declaration).toEqual(accepted)
  })
})

describe('a profile whose grants.json is full and whose installed.json is not', () => {
  const handler = (schemes: readonly string[]) => ({ type: 'link-scheme', id: 'torrents', name: 'Torrent handler', schemes }) as never

  /** A profile where a link-scheme handler is installed, its record is the newest of 1024 and installed.json holds the one row. */
  async function crowded (): Promise<Rig> {
    const userData = profile()
    const first = createRig({ userData, site: { integrations: [handler(['magnet'])] } })
    rigs.push(first)
    expect(await updatesRig(first, { skipRunnableGate: true }).runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    listBefore(userData, fillers(MAX_ROWS - 1))
    const made = createRig({ userData, site: { integrations: [handler(['magnet'])] } })
    rigs.push(made)
    return made
  }

  it('has room for rows and none for records', async () => {
    const made = await crowded()
    expect(made.integrations.roomForRecords()).toBe(0)
    expect(made.integrations.roomForRows()).toBe(MAX_ROWS - 1)
  })

  it('takes an update that adds a key, which needs a row and no record', async () => {
    const made = await crowded()
    made.serve({ integrations: [handler(['magnet', 'web+orivon'])] })
    const outcome = await updatesRig(made, { skipRunnableGate: true }).updates.check(ORIGIN)
    expect(outcome).toMatchObject({ outcome: 'updated' })
    expect(made.integrations.entries().filter((entry) => entry.id === `${ORIGIN}#torrents`)).toHaveLength(2)
  })

  it('refuses an install, which needs a record, with the words of a registry that is full', async () => {
    const made = await crowded()
    made.serve({ integrations: [handler(['magnet']), searchDeclaration()] })
    const result = await made.runner.install({ hintedUrl: ORIGIN, ids: ['search'] })
    expect(result.outcome === 'refused' ? result.refusals.map((refusal) => refusal.code) : []).toEqual(['too-many-rows'])
  })
})
