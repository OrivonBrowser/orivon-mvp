import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { KEPT_SET_ASIDE_FAILED_NOTE, KEPT_SET_ASIDE_NOTE, setAsideKept } from '../kept-set-aside.js'
import type { KeptSetAsideDeps } from '../kept-set-aside.js'
import { createReleasesOwed } from '../releases-owed.js'
import type { ReleasesOwed } from '../releases-owed.js'
import type { Release } from '../remove-integration.js'
import { ORIGIN, OTHER_ORIGIN, installed, nodeDeclaration, profile } from './support.js'

// What setting aside the records and rows that name no site does beyond the files: every integration of every site that has something recorded and that nothing else holds is
// freed, as a removal frees it, and each site it belongs to is owed its release before a file is written.
afterEach(() => { setProblemNoter(() => undefined) })

const NO_SITE = '{"type":"teleport","note":"names nobody"}'
const named = (site: string, id: string): string => `{"principal":"integration:${site}#${id}","origin":"${site}","declarationId":"${id}","type":"teleport"}`
const PRICE = `integration:${ORIGIN}#price`
const HELD = `integration:${ORIGIN}#held`
const NAMED = `integration:${ORIGIN}#named`
const FAR = `integration:${OTHER_ORIGIN}#far`

function opened (records: readonly string[]): { userData: string, integrations: IntegrationsService, owed: ReleasesOwed } {
  const userData = profile()
  mkdirSync(join(userData, 'integrations'), { recursive: true })
  writeFileSync(join(userData, 'integrations', 'grants.json'), `{"version":1,"grants":[${records.join(',')}]}`)
  const integrations = createIntegrationsService({ userData, privateSession: false, log: () => {} })
  expect(integrations.install(installed(nodeDeclaration('held', ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1', ORIGIN)).ok).toBe(true)
  return { userData, integrations, owed: createReleasesOwed({ userData, log: () => {} }) }
}

/** Deps that record what was taken back; the sites with a trace and what each has recorded are given. */
function recording (integrations: IntegrationsService, owed: ReleasesOwed, seen: string[], over: Partial<KeptSetAsideDeps> = {}): KeptSetAsideDeps {
  const traces: Record<string, readonly string[]> = { [ORIGIN]: [PRICE, HELD, NAMED], [OTHER_ORIGIN]: [FAR] }
  return {
    integrations: () => integrations,
    forgetGrants: (principal) => { seen.push(`grants ${principal}`) },
    forgetHeld: async () => {},
    dropAccountUse: (principal) => { seen.push(`account ${principal}`) },
    forgetChoice: (principal) => { seen.push(`choice ${principal}`) },
    principalsOf: (site) => (traces[site] ?? []) as never,
    tracedSites: () => Object.keys(traces),
    owe: (site) => owed.holds(site) || !owed.add(site) ? undefined : () => { owed.drop(site) },
    ...over
  }
}

describe('setting aside the records and rows that name no site', () => {
  it('takes back the grants, Account use and choice of every integration nothing else holds, at every site that has a trace, and of no other', async () => {
    const { integrations, owed } = opened([NO_SITE, named(ORIGIN, 'named')])
    const seen: string[] = []
    const done = await setAsideKept(recording(integrations, owed, seen), null, { release: false })
    expect(done).toMatchObject({ ok: true, records: 1, freed: 2 })
    expect(seen.filter((line) => line.startsWith('grants')).sort()).toEqual([`grants ${FAR}`, `grants ${PRICE}`].sort())
    expect(seen.filter((line) => !line.startsWith('grants')).sort()).toEqual([`account ${FAR}`, `account ${PRICE}`, `choice ${FAR}`, `choice ${PRICE}`])
    expect(integrations.holdsUnreadable('https://third.example')).toBe(false)
  })

  it('owes the release of each site it frees before a file is written, and takes the debt back when nothing was set aside', async () => {
    const { userData, integrations, owed } = opened([NO_SITE])
    const during: Array<readonly string[]> = []
    const refusing = recording(integrations, owed, [], { forgetGrants: () => { during.push(createReleasesOwed({ userData, log: () => {} }).list()); throw new Error('the disk refused') } })
    expect(await setAsideKept(refusing, null, { release: false })).toMatchObject({ ok: false, reason: 'not-saved' })
    expect(during).toEqual([[ORIGIN, OTHER_ORIGIN]])
    expect(createReleasesOwed({ userData, log: () => {} }).list()).toEqual([])
  })

  it('lets go of each site it freed, and answers the one that went worst', async () => {
    const { integrations, owed } = opened([NO_SITE])
    const asked: string[] = []
    const answers: Record<string, Release> = { [ORIGIN]: 'released', [OTHER_ORIGIN]: 'stuck' }
    const done = await setAsideKept(recording(integrations, owed, [], { release: async (site) => { asked.push(site); return answers[site] ?? 'stays' } }), null, { release: true })
    expect(asked.sort()).toEqual([ORIGIN, OTHER_ORIGIN].sort())
    expect(done).toMatchObject({ ok: true, release: 'stuck' })
  })

  it('tells the report in words that name no site, and in the same words as a set-aside for a site', async () => {
    const noted: NewProblem[] = []
    const { integrations, owed } = opened([NO_SITE])
    setProblemNoter((problem) => { noted.push(problem); return 'note' })
    const done = await setAsideKept(recording(integrations, owed, []), null, { release: false })
    expect(noted).toHaveLength(1)
    expect(noted[0]).toMatchObject({ area: 'integration', code: 'grants-set-aside', summary: KEPT_SET_ASIDE_NOTE })
    expect(noted[0]?.detail).toContain(done.ok ? done.copy : 'no copy')
    const failing = opened([NO_SITE])
    noted.length = 0
    expect(await setAsideKept(recording(failing.integrations, failing.owed, [], { forgetGrants: () => { throw new Error('no') } }), null, { release: false })).toMatchObject({ ok: false })
    expect(noted).toHaveLength(1)
    expect(noted[0]).toMatchObject({ code: 'grants-set-aside-failed', summary: KEPT_SET_ASIDE_FAILED_NOTE })
  })

  it('frees nothing, and still sets the records aside, when no integration has anything recorded', async () => {
    const { integrations, owed } = opened([NO_SITE])
    const seen: string[] = []
    const done = await setAsideKept(recording(integrations, owed, seen, { principalsOf: () => [] }), null, { release: false })
    expect(done).toMatchObject({ ok: true, freed: 0 })
    expect(seen).toEqual([])
  })
})
