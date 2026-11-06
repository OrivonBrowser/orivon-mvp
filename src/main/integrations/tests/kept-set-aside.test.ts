import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { KEPT_SET_ASIDE_FAILED_NOTE, KEPT_SET_ASIDE_NOTE, setAsideKept } from '../kept-set-aside.js'
import type { KeptSetAsideDeps } from '../kept-set-aside.js'
import type { Release } from '../remove-integration.js'
import { ORIGIN, OTHER_ORIGIN, installed, nodeDeclaration, profile } from './support.js'

afterEach(() => { setProblemNoter(() => undefined) })

const named = (site: string, id: string, extra = ''): string => `{"principal":"integration:${site}#${id}","origin":"${site}","declarationId":"${id}","type":"teleport"${extra}}`
const unnamed = (site: string): string => `{"origin":"${site}","type":"teleport"}`
const PRICE = `integration:${ORIGIN}#price`
const FAR = `integration:${OTHER_ORIGIN}#far`

function service (records: readonly string[]): { userData: string, integrations: IntegrationsService } {
  const userData = profile()
  mkdirSync(join(userData, 'integrations'), { recursive: true })
  writeFileSync(join(userData, 'integrations', 'grants.json'), `{"version":1,"grants":[${records.join(',')}]}`)
  return { userData, integrations: createIntegrationsService({ userData, privateSession: false, log: () => {} }) }
}

interface Calls {
  readonly seen: string[]
  readonly deps: KeptSetAsideDeps
}

/** Deps that record what was taken back, in order, and read the file at the moment the grants go. */
function recording (integrations: IntegrationsService, userData: string, options: { choices?: readonly string[], release?: () => Promise<Release>, grantsFail?: string } = {}): Calls {
  const seen: string[] = []
  const deps: KeptSetAsideDeps = {
    integrations: () => integrations,
    forgetGrants: (principal) => {
      seen.push(`grants ${principal} (copy ${String(readdirSync(join(userData, 'integrations')).some((name) => name.startsWith('grants.set-aside-')))}, file ${readFileSync(join(userData, 'integrations', 'grants.json'), 'utf8').includes('"type":"teleport"') ? 'unchanged' : 'written'})`)
      if (principal === options.grantsFail) throw new Error('the disk refused')
    },
    dropAccountUse: (principal) => { seen.push(`account ${principal}`) },
    forgetChoice: (principal) => { seen.push(`choice ${principal}`) },
    principalsOf: () => (options.choices ?? []) as never,
    ...(options.release === undefined ? {} : { release: options.release })
  }
  return { seen, deps }
}

describe('setting aside the records kept for a site', () => {
  it('takes back the grants of what the record names before the file is written, and the Account use and choice after', async () => {
    const { userData, integrations } = service([named(ORIGIN, 'price')])
    const { seen, deps } = recording(integrations, userData)
    const done = await setAsideKept(deps, ORIGIN, { release: false })
    expect(done).toMatchObject({ ok: true, records: 1, freed: 1 })
    expect(seen).toEqual([`grants ${PRICE} (copy true, file unchanged)`, `account ${PRICE}`, `choice ${PRICE}`])
    expect(readFileSync(join(userData, 'integrations', 'grants.json'), 'utf8')).not.toContain('teleport')
    expect(integrations.holdsUnreadable(ORIGIN)).toBe(false)
  })

  it('frees each integration of the site something has a trace of when the record names none, and not one an installed row holds', async () => {
    const { userData, integrations } = service([unnamed(ORIGIN)])
    expect(integrations.install(installed(nodeDeclaration('held', ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1')).ok).toBe(true)
    const traces = [PRICE, `integration:${ORIGIN}#held`]
    const { seen, deps } = recording(integrations, userData, { choices: traces })
    expect(await setAsideKept(deps, ORIGIN, { release: false })).toMatchObject({ ok: true, freed: 1 })
    expect(seen.filter((line) => !line.startsWith('grants'))).toEqual([`account ${PRICE}`, `choice ${PRICE}`])
  })

  it('leaves everything as it was, with no copy, when the grants of the principal cannot be taken back', async () => {
    const { userData, integrations } = service([named(ORIGIN, 'price'), named(ORIGIN, 'other')])
    const before = readFileSync(join(userData, 'integrations', 'grants.json'), 'utf8')
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { if (problem.code !== 'kept-grants') noted.push(problem); return 'note' })
    const { seen, deps } = recording(integrations, userData, { grantsFail: `integration:${ORIGIN}#other` })
    const done = await setAsideKept(deps, ORIGIN, { release: false })
    expect(done).toMatchObject({ ok: false, reason: 'not-saved' })
    expect(seen.filter((line) => !line.startsWith('grants'))).toEqual([])
    expect(readFileSync(join(userData, 'integrations', 'grants.json'), 'utf8')).toBe(before)
    expect(readdirSync(join(userData, 'integrations')).filter((name) => name.startsWith('grants.set-aside-'))).toEqual([])
    expect(integrations.holdsUnreadable(ORIGIN)).toBe(true)
    expect(noted).toHaveLength(1)
    expect(noted[0]).toMatchObject({ area: 'integration', code: 'grants-set-aside-failed', summary: KEPT_SET_ASIDE_FAILED_NOTE })
  })

  it('tells the report of each set-aside in words that name no site, and logs the copy', async () => {
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { if (problem.code !== 'kept-grants') noted.push(problem); return 'note' })
    const { userData, integrations } = service([named(ORIGIN, 'price')])
    const done = await setAsideKept(recording(integrations, userData).deps, ORIGIN, { release: false })
    expect(noted).toHaveLength(1)
    expect(noted[0]).toMatchObject({ area: 'integration', code: 'grants-set-aside', summary: KEPT_SET_ASIDE_NOTE })
    expect(noted[0]?.summary).not.toContain('site.example')
    expect(noted[0]?.detail).toContain(done.ok ? done.copy : 'no copy')
  })

  it('lets go of what the site left behind when asked to, and says when that was cut short', async () => {
    const { userData, integrations } = service([named(ORIGIN, 'price')])
    const asked: string[] = []
    const done = await setAsideKept(recording(integrations, userData, { release: async () => { asked.push('released'); return 'stuck' } }).deps, ORIGIN, { release: true })
    expect(done).toMatchObject({ ok: true, release: 'stuck' })
    expect(asked).toEqual(['released'])
    const second = service([named(ORIGIN, 'price')])
    const rejected = await setAsideKept(recording(second.integrations, second.userData, { release: async () => { throw new Error('no') } }).deps, ORIGIN, { release: true })
    expect(rejected).toMatchObject({ ok: true, release: 'unfinished' })
  })

  it('does not release when the caller does that itself', async () => {
    const { userData, integrations } = service([named(ORIGIN, 'price')])
    const asked: string[] = []
    await setAsideKept(recording(integrations, userData, { release: async () => { asked.push('released'); return 'released' } }).deps, ORIGIN, { release: false })
    expect(asked).toEqual([])
  })

  it('refuses a site no record is kept for, a private window and a registry that is not there, and changes nothing', async () => {
    const { userData, integrations } = service([named(ORIGIN, 'price')])
    expect(await setAsideKept(recording(integrations, userData).deps, OTHER_ORIGIN, { release: false })).toEqual({ ok: false, reason: 'unknown-entry' })
    const priv = createIntegrationsService({ userData, privateSession: true, log: () => {} })
    expect(await setAsideKept(recording(priv, userData).deps, ORIGIN, { release: false })).toEqual({ ok: false, reason: 'private-session' })
    expect(await setAsideKept({ ...recording(integrations, userData).deps, integrations: () => undefined }, ORIGIN, { release: false })).toEqual({ ok: false, reason: 'unavailable' })
    expect(readFileSync(join(userData, 'integrations', 'grants.json'), 'utf8')).toContain('teleport')
    expect(existsSync(join(userData, 'integrations', 'grants.json'))).toBe(true)
  })

  it('frees the principal another site\'s record names with this site\'s, which the other site\'s card loses with it', async () => {
    const both = `{"principal":"${FAR}","origin":"${ORIGIN}","declarationId":"zzz","type":"teleport"}`
    const { userData, integrations } = service([both])
    const { seen, deps } = recording(integrations, userData)
    expect(await setAsideKept(deps, ORIGIN, { release: false })).toMatchObject({ ok: true, records: 1, freed: 2 })
    expect(seen.filter((line) => line.startsWith('grants')).map((line) => line.split(' ')[1]).sort()).toEqual([FAR, `integration:${ORIGIN}#zzz`].sort())
    expect(integrations.holdsUnreadable(OTHER_ORIGIN)).toBe(false)
  })

  it('keeps a principal another record that does not name the site still holds', async () => {
    const both = `{"principal":"${FAR}","origin":"${ORIGIN}","declarationId":"zzz","type":"teleport"}`
    const { userData, integrations } = service([both, named(OTHER_ORIGIN, 'far')])
    const { seen, deps } = recording(integrations, userData)
    expect(await setAsideKept(deps, ORIGIN, { release: false })).toMatchObject({ ok: true, freed: 1 })
    expect(seen.filter((line) => line.startsWith('grants')).map((line) => line.split(' ')[1])).toEqual([`integration:${ORIGIN}#zzz`])
    expect(integrations.holdsUnreadable(OTHER_ORIGIN)).toBe(true)
  })
})
