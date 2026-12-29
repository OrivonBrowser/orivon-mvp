import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { blockedWords } from '../blocked-lists.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { setAsideKept } from '../kept-set-aside.js'
import type { KeptSetAsideDeps } from '../kept-set-aside.js'
import { createReleasesOwed } from '../releases-owed.js'
import type { ReleasesOwed } from '../releases-owed.js'
import type { Release } from '../remove-integration.js'
import { ORIGIN, OTHER_ORIGIN, profile } from './support.js'

// The debt of a release a set-aside owes, and the refusal that comes before anything of it is touched: written for every site the set-aside frees and before the file is written,
// taken back when nothing was set aside, and kept only for a site the set-aside leaves free.
afterEach(() => { setProblemNoter(() => undefined) })

const dirOf = (userData: string): string => join(userData, 'integrations')
const write = (userData: string, name: string, text: string): void => {
  mkdirSync(dirOf(userData), { recursive: true })
  writeFileSync(join(dirOf(userData), name), text)
}
const record = (site: string, id: string): string => `{"principal":"integration:${site}#${id}","origin":"${site}","declarationId":"${id}","type":"teleport"}`
/** A record that names two sites: the far site's integration with this site's as its origin. */
const BOTH = `{"principal":"integration:${OTHER_ORIGIN}#far","origin":"${ORIGIN}","declarationId":"zzz","type":"teleport"}`
const NO_SITE = '{"type":"teleport"}'
const rows = (...items: string[]): string => `{"version":1,"entries":[${items.join(',')}]}`
const row = (site: string, id: string): string => `{"id":"${site}#${id}","origin":"${site}","type":"teleport"}`
const BLOCKED = '{"version":2,"entries":[]}'

function open (files: Record<string, string>): { userData: string, integrations: IntegrationsService, owed: ReleasesOwed } {
  const userData = profile()
  for (const [name, text] of Object.entries(files)) write(userData, name, text)
  return { userData, integrations: createIntegrationsService({ userData, privateSession: false, log: () => {} }), owed: createReleasesOwed({ userData, log: () => {} }) }
}

/** The deps the browser builds: the debt is written the way the install writes it, and the release answers as given. */
function depsOf (integrations: IntegrationsService, owed: ReleasesOwed, over: Partial<KeptSetAsideDeps> = {}): KeptSetAsideDeps {
  return {
    integrations: () => integrations,
    forgetGrants: () => {},
    forgetHeld: async () => {},
    dropAccountUse: () => {},
    forgetChoice: () => {},
    principalsOf: () => [],
    owe: (site) => owed.holds(site) || !owed.add(site) ? undefined : () => { owed.drop(site) },
    ...over
  }
}

const owedOnDisk = (userData: string): readonly string[] => createReleasesOwed({ userData, log: () => {} }).list()

describe('the refusal that comes before a set-aside touches anything', () => {
  it('is answered first, with the way out, when a row is kept for the site and a file of the registry cannot be used', async () => {
    const { userData, integrations, owed } = open({ 'builtins.json': BLOCKED, 'installed.json': rows(row(ORIGIN, 'lib')), 'grants.json': `{"version":1,"grants":[${record(ORIGIN, 'g')}]}` })
    expect(integrations.blockedFiles()).toEqual(['builtins.json'])
    const before = readFileSync(join(dirOf(userData), 'grants.json'), 'utf8')
    const freeing = vi.fn()
    expect(integrations.setAsideKept(ORIGIN, { freeing })).toEqual({ ok: false, reason: 'list-unreadable' })
    expect(freeing).not.toHaveBeenCalled()
    const forgetGrants = vi.fn()
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { if (problem.code !== 'grants-kept') noted.push(problem); return 'note' })
    expect(await setAsideKept(depsOf(integrations, owed, { forgetGrants }), ORIGIN, { release: true })).toEqual({ ok: false, reason: 'list-unreadable', detail: blockedWords(['builtins.json']) })
    expect(forgetGrants).not.toHaveBeenCalled()
    expect(noted).toHaveLength(1)
    expect(noted[0]).toMatchObject({ code: 'grants-set-aside-failed' })
    expect(readFileSync(join(dirOf(userData), 'grants.json'), 'utf8')).toBe(before)
    expect(owedOnDisk(userData)).toEqual([])
  })

  it('does not stop a set-aside of records only, which writes no row', () => {
    const { integrations } = open({ 'builtins.json': BLOCKED, 'grants.json': `{"version":1,"grants":[${record(ORIGIN, 'g')}]}` })
    expect(integrations.setAsideKept(ORIGIN)).toMatchObject({ ok: true, records: 1 })
  })
})

describe('the release a set-aside owes', () => {
  it('is written down for every site the set-aside frees before the file is written, and taken off again when nothing was set aside', async () => {
    const { userData, integrations, owed } = open({ 'grants.json': `{"version":1,"grants":[${BOTH}]}` })
    const during: Array<readonly string[]> = []
    const refusing = depsOf(integrations, owed, { forgetGrants: () => { during.push(owedOnDisk(userData)); throw new Error('the disk refused') } })
    expect(await setAsideKept(refusing, ORIGIN, { release: true })).toMatchObject({ ok: false, reason: 'not-saved' })
    expect(during).toEqual([[ORIGIN, OTHER_ORIGIN]])
    expect(owedOnDisk(userData)).toEqual([])
  })

  it('is kept for every site a Delete\'s set-aside frees, though the Delete releases only the one it was asked about', async () => {
    const { userData, integrations, owed } = open({ 'grants.json': `{"version":1,"grants":[${BOTH}]}` })
    expect(await setAsideKept(depsOf(integrations, owed), ORIGIN, { release: false })).toMatchObject({ ok: true, freed: 2 })
    expect(owedOnDisk(userData)).toEqual([ORIGIN, OTHER_ORIGIN])
  })

  it.each([
    ['a record that names no site', { 'grants.json': `{"version":1,"grants":[${record(ORIGIN, 'g')},${NO_SITE}]}` }],
    ['a row that names no site', { 'grants.json': `{"version":1,"grants":[${record(ORIGIN, 'g')}]}`, 'installed.json': rows(NO_SITE) }],
    ['a list of rows this build cannot use', { 'grants.json': `{"version":1,"grants":[${record(ORIGIN, 'g')}]}`, 'installed.json': BLOCKED }]
  ])('is not kept for a site that %s still holds, whether the release is made here or left to the Delete', async (_name, files) => {
    for (const release of [true, false]) {
      const { userData, integrations, owed } = open(files)
      const answers = vi.fn(async (): Promise<Release> => 'stays')
      const done = await setAsideKept(depsOf(integrations, owed, { release: answers }), ORIGIN, { release })
      expect(done).toMatchObject({ ok: true, records: 1 })
      expect(integrations.holdsUnreadable(ORIGIN) || integrations.blockedFiles().length > 0).toBe(true)
      expect(owedOnDisk(userData)).toEqual([])
    }
  })

  it('is not kept while a file of the registry cannot be used, though the set-aside took records only', async () => {
    const { userData, integrations, owed } = open({ 'builtins.json': BLOCKED, 'grants.json': `{"version":1,"grants":[${record(ORIGIN, 'g')}]}` })
    expect(await setAsideKept(depsOf(integrations, owed), ORIGIN, { release: false })).toMatchObject({ ok: true })
    expect(owedOnDisk(userData)).toEqual([])
  })

  it('leaves a debt that was there before alone, whatever the set-aside leaves of the site', async () => {
    const { userData, integrations, owed } = open({ 'grants.json': `{"version":1,"grants":[${record(ORIGIN, 'g')},${NO_SITE}]}` })
    expect(owed.add(ORIGIN)).toBe(true)
    expect(await setAsideKept(depsOf(integrations, owed), ORIGIN, { release: false })).toMatchObject({ ok: true })
    expect(owedOnDisk(userData)).toEqual([ORIGIN])
  })

  it('stays written for a site the set-aside leaves free, and the files it holds are asked about', async () => {
    const { userData, integrations, owed } = open({ 'grants.json': `{"version":1,"grants":[${record(ORIGIN, 'g')}]}` })
    const asked: string[] = []
    const done = await setAsideKept(depsOf(integrations, owed, { release: async (site) => { asked.push(site); return 'stuck' } }), ORIGIN, { release: true })
    expect(done).toMatchObject({ ok: true, release: 'stuck' })
    expect(asked).toEqual([ORIGIN])
    expect(owedOnDisk(userData)).toEqual([ORIGIN])
    expect(readdirSync(dirOf(userData)).filter((name) => name.startsWith('grants.set-aside-'))).toHaveLength(1)
  })
})
