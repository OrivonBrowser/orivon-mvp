import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import { MAX_ROWS } from '../entry-codec.js'
import { createInstallRunner } from '../install-runner.js'
import { movesKeptBundle } from '../kept-bundle.js'
import { RegistryStore } from '../registry-store.js'
import { ORIGIN, createRig, searchDeclaration, standardDeclaration, tradeFile } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { OTHER_ORIGIN, cryptoDeclaration, grantFor, installed, profile, seeded, widgetRows } from './support.js'
import { updatesRig } from './updates-rig.js'

// The words an add, an update and the files of a site are refused with when an entry this build does not act on is the cause: they say whether the
// entry cannot be read or is a readable one past the most this version reads, and whether the person asked to add or to update.
const rigs: Rig[] = []
afterEach(() => {
  setProblemNoter(() => undefined)
  for (const made of rigs.splice(0)) made.dispose()
})

const open = (userData: string, integrations = [searchDeclaration()], files: Record<string, string> = {}): Rig => {
  const made = createRig({ userData, site: { integrations, files } })
  rigs.push(made)
  return made
}
const grantsPath = (userData: string): string => join(userData, 'integrations', 'grants.json')
const grantsOf = (userData: string): { grants: unknown[] } => JSON.parse(readFileSync(grantsPath(userData), 'utf8')) as { grants: unknown[] }
const writeGrants = (userData: string, file: { grants: unknown[] }): void => {
  mkdirSync(join(userData, 'integrations'), { recursive: true })
  writeFileSync(grantsPath(userData), JSON.stringify({ version: 1, ...file }))
}
const noteCodes = (): Array<string | undefined> => {
  const codes: Array<string | undefined> = []
  setProblemNoter((problem) => { codes.push(problem.code); return 'note' })
  return codes
}
const fillers = (count: number): unknown[] => Array.from({ length: count }, (_, index) => grantFor(cryptoDeclaration('filler'), `https://f${String(index)}.example`))

/** A record a newer build wrote for Site search, beside the readable one of the install. */
const FUTURE_SEARCH = { principal: `integration:${ORIGIN}#search`, origin: ORIGIN, declarationId: 'search', type: 'teleport' }

describe('an update of an integration whose id an entry this build cannot read holds', () => {
  async function held (): Promise<Rig> {
    const userData = profile()
    expect(await updatesRig(open(userData)).runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    const file = grantsOf(userData)
    file.grants.push(FUTURE_SEARCH)
    writeGrants(userData, file)
    return open(userData, [searchDeclaration({ background: true })])
  }

  it('is refused with words that say it does not update, and noted so, not as an integration that was not added', async () => {
    const made = await held()
    const codes = noteCodes()
    const outcome = await updatesRig(made).updates.check(ORIGIN)
    expect(outcome).toMatchObject({ outcome: 'refused' })
    const words = outcome.outcome === 'refused' ? outcome.words.join(' ') : ''
    expect(words).toContain('cannot read the entry it holds for Site search')
    expect(words).toContain('does not update Site search')
    expect(words).not.toContain('does not add')
    expect(codes).toContain('update-unreadable-entry')
    expect(codes).not.toContain('unreadable-entry')
    expect(made.asked).toEqual([])
  })

  it('refuses the add of another integration of the site, which asks for the update first, with the same words', async () => {
    const made = await held()
    const codes = noteCodes()
    const outcome = await updatesRig(made).updates.beforeInstall(ORIGIN)
    expect(outcome).toMatchObject({ refused: { code: 'update-unreadable-entry' } })
    expect(outcome === 'none' || typeof outcome === 'string' ? '' : outcome.refused.words).toContain('does not update Site search')
    expect(codes).not.toContain('unreadable-entry')
  })
})

describe('what a site is held by when its entries are past the cap', () => {
  const past = (userData: string): void => {
    new RegistryStore(userData, { writable: true, log: () => {} }).save([], [...seeded(installed(searchDeclaration(), 'search', ORIGIN)), ...widgetRows(MAX_ROWS, OTHER_ORIGIN)])
  }

  it('is held by readable entries past the cap alone, and by an entry this build cannot read when one of those names it too', () => {
    const userData = profile()
    past(userData)
    const readable = open(userData)
    expect(readable.integrations.holdsUnreadable(ORIGIN)).toBe(true)
    expect(readable.integrations.holdsPastCapOrigin(ORIGIN)).toBe(true)
    expect(readable.integrations.holdsPastCapOrigin(OTHER_ORIGIN)).toBe(false)
    expect(readable.integrations.holdsPastCapOrigin('https://nobody.example')).toBe(false)
    const both = profile()
    past(both)
    const file = JSON.parse(readFileSync(join(both, 'integrations', 'installed.json'), 'utf8')) as { entries: unknown[] }
    file.entries.push({ id: `${ORIGIN}#future`, origin: ORIGIN, type: 'teleport' })
    writeFileSync(join(both, 'integrations', 'installed.json'), JSON.stringify(file))
    const mixed = open(both)
    expect(mixed.integrations.holdsUnreadable(ORIGIN)).toBe(true)
    expect(mixed.integrations.holdsPastCapOrigin(ORIGIN)).toBe(false)
  })

  it('is held the same way by a record of grants.json past the cap', () => {
    const userData = profile()
    writeGrants(userData, { grants: [grantFor(cryptoDeclaration('search'), ORIGIN), ...fillers(MAX_ROWS)] })
    const made = open(userData)
    expect(made.integrations.holdsUnreadable(ORIGIN)).toBe(true)
    expect(made.integrations.holdsPastCapOrigin(ORIGIN)).toBe(true)
  })
})

describe('the files of a site that a record past the cap runs from', () => {
  const file = tradeFile()
  const files = { 'trade.json': file }
  const integrations = [standardDeclaration(file), searchDeclaration()]
  const OLD = { ...grantFor(cryptoDeclaration('old'), ORIGIN), bundleHash: 'sha256:feed' }

  it('are told by the guard that moves them as a hold of their own: past the cap, or one this build cannot read', async () => {
    const userData = profile()
    writeGrants(userData, { grants: [OLD, ...fillers(MAX_ROWS)] })
    const grants = open(userData, integrations, files).integrations.grants
    const deps = { integrations: { grants }, bundles: { pinnedHash: async () => 'sha256:pinned' } }
    expect(await movesKeptBundle(deps, ORIGIN, 'sha256:other')).toBe('past-cap')
    expect(await movesKeptBundle(deps, ORIGIN, 'sha256:feed')).toBeUndefined()
    expect(await movesKeptBundle(deps, OTHER_ORIGIN, 'sha256:other')).toBeUndefined()
    const unreadable = profile()
    writeGrants(unreadable, { grants: [{ ...FUTURE_SEARCH, bundleHash: 'sha256:feed' }] })
    expect(await movesKeptBundle({ ...deps, integrations: { grants: open(unreadable).integrations.grants } }, ORIGIN, 'sha256:other')).toBe('unreadable')
    const both = profile()
    writeGrants(both, { grants: [{ ...FUTURE_SEARCH, bundleHash: 'sha256:feed' }, OLD, ...fillers(MAX_ROWS)] })
    expect(await movesKeptBundle({ ...deps, integrations: { grants: open(both).integrations.grants } }, ORIGIN, 'sha256:other')).toBe('unreadable')
  })

  it('are not moved by an update either, and the person is told so in the same words', async () => {
    const userData = profile()
    expect((await updatesRig(open(userData, integrations, files)).runner.install({ hintedUrl: ORIGIN })).outcome).toBe('installed')
    const stored = grantsOf(userData)
    writeGrants(userData, { grants: [OLD, ...fillers(MAX_ROWS - 2), ...stored.grants] })
    const made = open(userData, integrations, files)
    const up = updatesRig(made)
    made.serve({ version: '2.0.0', integrations: [standardDeclaration(file), searchDeclaration({ background: true })] })
    const outcome = await up.updates.check(ORIGIN)
    const words = outcome.outcome === 'refused' ? outcome.words.join(' ') : ''
    expect(words).toContain('past the most this version reads')
    expect(words).not.toContain('cannot read')
    expect(up.updates.heldBack(ORIGIN)).toContain('past the most this version reads')
  })
})

describe('an add the registry refuses as a duplicate because a hold appeared after the plan', () => {
  /** The install service as the plan saw it: the id was free until the question was put, and the add is refused as the registry refuses an id an entry holds. */
  function holdAfterPlan (made: Rig, pastCap: boolean): ReturnType<typeof createInstallRunner> {
    let holds = false
    const integrations = {
      ...made.integrations,
      holdsUnreadableId: () => holds,
      holdsPastCapId: () => holds && pastCap,
      change: (edit: Parameters<typeof made.integrations.change>[0]) => holds ? { ok: false as const, reason: 'duplicate' as const } : made.integrations.change(edit)
    }
    return createInstallRunner({ ...made.deps, integrations, ask: async (...args) => { holds = true; return await made.deps.ask(...args) } })
  }

  it('is told as the entry that holds the id and not as an integration added already', async () => {
    const made = open(profile())
    const result = await holdAfterPlan(made, false).install({ hintedUrl: ORIGIN })
    const refusals = result.outcome === 'refused' ? result.refusals : []
    expect(refusals.map((refusal) => refusal.code)).toEqual(['unreadable-entry'])
    expect(refusals[0]?.words).toContain('cannot read the entry it holds for Site search')
  })

  it('is told as an entry past the cap when that is what holds the id', async () => {
    const made = open(profile())
    const result = await holdAfterPlan(made, true).install({ hintedUrl: ORIGIN })
    const refusals = result.outcome === 'refused' ? result.refusals : []
    expect(refusals.map((refusal) => refusal.code)).toEqual(['entry-past-cap'])
    expect(refusals[0]?.words).toContain('past the most this version reads')
  })

  it('is still told as added already when nothing holds the id', async () => {
    const made = open(profile())
    expect(await made.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    const racing = createInstallRunner({ ...made.deps, integrations: { ...made.integrations, entries: () => [], change: () => ({ ok: false as const, reason: 'duplicate' as const }) } })
    const result = await racing.install({ hintedUrl: ORIGIN })
    expect(result.outcome === 'refused' ? result.refusals.map((refusal) => refusal.code) : []).toEqual(['already-added'])
  })
})
