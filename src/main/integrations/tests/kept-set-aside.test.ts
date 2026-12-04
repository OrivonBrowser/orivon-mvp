import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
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
    forgetHeld: async () => {},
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

  it('leaves the file as it was, with no copy, and the Account use and choice untouched, when the grants of a principal cannot be taken back', async () => {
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

  it('keeps the records, takes the copy away and leaves the Account use and choice, but not the grants already taken back, when the file cannot be written', async () => {
    const { userData, integrations } = service([named(ORIGIN, 'price')])
    const path = join(userData, 'integrations', 'grants.json')
    const { seen, deps } = recording(integrations, userData)
    const breaking: KeptSetAsideDeps = { ...deps, forgetGrants: (principal) => { deps.forgetGrants(principal); rmSync(path); mkdirSync(path) } }
    expect(await setAsideKept(breaking, ORIGIN, { release: false })).toMatchObject({ ok: false, reason: 'not-saved' })
    expect(seen).toEqual([`grants ${PRICE} (copy true, file unchanged)`])
    expect(readdirSync(join(userData, 'integrations')).filter((name) => name.startsWith('grants.set-aside-'))).toEqual([])
    expect(integrations.holdsUnreadable(ORIGIN)).toBe(true)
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
  })

  it('writes a site down as owed its release when the release is refused, so that a start asks again, and says when it could not', async () => {
    const refusing = async (): Promise<Release> => { throw new Error('no') }
    const first = service([named(ORIGIN, 'price')])
    const owed: string[] = []
    const written = await setAsideKept({ ...recording(first.integrations, first.userData, { release: refusing }).deps, oweRelease: (site) => { owed.push(site); return true } }, ORIGIN, { release: true })
    expect(written).toMatchObject({ ok: true, release: 'stuck' })
    expect(owed).toEqual([ORIGIN])
    const second = service([named(ORIGIN, 'price')])
    expect(await setAsideKept({ ...recording(second.integrations, second.userData, { release: refusing }).deps, oweRelease: () => false }, ORIGIN, { release: true })).toMatchObject({ ok: true, release: 'unfinished' })
    const third = service([named(ORIGIN, 'price')])
    expect(await setAsideKept(recording(third.integrations, third.userData, { release: refusing }).deps, ORIGIN, { release: true })).toMatchObject({ ok: true, release: 'unfinished' })
  })

  it('lets go of every site whose integration the records freed, the one asked for first, and answers the one that went worst', async () => {
    const both = `{"principal":"${FAR}","origin":"${ORIGIN}","declarationId":"zzz","type":"teleport"}`
    const { userData, integrations } = service([both])
    const asked: string[] = []
    const answers: Record<string, Release> = { [ORIGIN]: 'released', [OTHER_ORIGIN]: 'stuck' }
    const { deps } = recording(integrations, userData, { release: async () => 'stays' })
    const done = await setAsideKept({ ...deps, release: async (site) => { asked.push(site); return answers[site] ?? 'stays' } }, ORIGIN, { release: true })
    expect(asked).toEqual([ORIGIN, OTHER_ORIGIN])
    expect(done).toMatchObject({ ok: true, release: 'stuck' })
  })

  it('lets go of the site of a record that names it and no principal, and of no other', async () => {
    const { userData, integrations } = service([unnamed(ORIGIN)])
    const asked: string[] = []
    const { deps } = recording(integrations, userData)
    await setAsideKept({ ...deps, release: async (site) => { asked.push(site); return 'released' } }, ORIGIN, { release: true })
    expect(asked).toEqual([ORIGIN])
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

  it('frees nothing a record that names no site holds, and leaves that record in the file with the integrations of every site it holds', async () => {
    const { userData, integrations } = service([named(ORIGIN, 'price'), named(OTHER_ORIGIN, 'far'), '{"type":"teleport"}'])
    const { seen, deps } = recording(integrations, userData)
    expect(integrations.keptHoldOf(ORIGIN).records).toBe(1)
    expect(await setAsideKept(deps, ORIGIN, { release: false })).toMatchObject({ ok: true, records: 1, freed: 0 })
    expect(seen.filter((line) => !line.startsWith('grants'))).toEqual([])
    expect(seen).toEqual([])
    expect(readFileSync(join(userData, 'integrations', 'grants.json'), 'utf8')).toContain('"type":"teleport"')
    expect(integrations.holdsUnreadable(ORIGIN)).toBe(true)
    expect(integrations.holdsUnreadable(OTHER_ORIGIN)).toBe(true)
    expect(integrations.keptHoldsAlone(`${OTHER_ORIGIN}#far`)).toBe(false)
  })

  it('has nothing to set aside for a site that only a record naming no site holds, counts none for it, and changes nothing', async () => {
    const { userData, integrations } = service(['{"type":"teleport"}'])
    expect(integrations.keptHoldOf(ORIGIN).records).toBe(0)
    expect(integrations.keptSites()).toEqual([])
    expect(integrations.keptHoldsAlone(`${ORIGIN}#price`)).toBe(false)
    expect(await setAsideKept(recording(integrations, userData).deps, ORIGIN, { release: false })).toEqual({ ok: false, reason: 'unknown-entry' })
    expect(readFileSync(join(userData, 'integrations', 'grants.json'), 'utf8')).toContain('teleport')
    expect(readdirSync(join(userData, 'integrations')).filter((name) => name.startsWith('grants.set-aside-'))).toEqual([])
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

describe('what a set-aside takes back beyond the code grants', () => {
  const OTHER_PRINCIPAL = `integration:${ORIGIN}#other`

  it('takes back what each integration it freed holds in the ledger and in its files folder, after the file is written and before the site is let go of', async () => {
    const { userData, integrations } = service([named(ORIGIN, 'price')])
    const events: string[] = []
    const { deps } = recording(integrations, userData, { release: async () => { events.push('released'); return 'released' } })
    const forgetHeld = async (principal: string): Promise<void> => { events.push(`held ${principal} (file ${readFileSync(join(userData, 'integrations', 'grants.json'), 'utf8').includes('teleport') ? 'unchanged' : 'written'})`) }
    const done = await setAsideKept({ ...deps, forgetHeld }, ORIGIN, { release: true })
    expect(done).toMatchObject({ ok: true, freed: 1, release: 'released' })
    expect(done).not.toHaveProperty('leftover')
    expect(events).toEqual([`held ${PRICE} (file written)`, 'released'])
  })

  it('still sets the records aside, and says what was not forgotten, when one integration\'s ledger or folder cannot be taken back; the others are', async () => {
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { if (problem.code !== 'kept-grants') noted.push(problem); return 'note' })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { userData, integrations } = service([named(ORIGIN, 'price'), named(ORIGIN, 'other')])
    const taken: string[] = []
    const forgetHeld = async (principal: string): Promise<void> => {
      if (principal === PRICE) throw new Error('the folder is in use')
      taken.push(principal)
    }
    const done = await setAsideKept({ ...recording(integrations, userData).deps, forgetHeld }, ORIGIN, { release: false })
    warn.mockRestore()
    expect(done).toMatchObject({ ok: true, freed: 2, leftover: expect.stringContaining(PRICE) })
    expect(done).toMatchObject({ leftover: expect.not.stringContaining(OTHER_PRINCIPAL) })
    expect(taken).toEqual([OTHER_PRINCIPAL])
    expect(integrations.holdsUnreadable(ORIGIN)).toBe(false)
    expect(noted[0]?.detail).toContain(PRICE)
  })

  it('takes back nothing of the ledger or the folder when the records could not be set aside', async () => {
    const { userData, integrations } = service([named(ORIGIN, 'price'), named(ORIGIN, 'other')])
    const forgetHeld = vi.fn(async () => {})
    const { deps } = recording(integrations, userData, { grantsFail: OTHER_PRINCIPAL })
    expect(await setAsideKept({ ...deps, forgetHeld }, ORIGIN, { release: false })).toMatchObject({ ok: false, reason: 'not-saved' })
    expect(forgetHeld).not.toHaveBeenCalled()
  })

  it('takes back nothing for a principal a record that stays still holds', async () => {
    const both = `{"principal":"${FAR}","origin":"${ORIGIN}","declarationId":"zzz","type":"teleport"}`
    const { userData, integrations } = service([both, named(OTHER_ORIGIN, 'far')])
    const forgetHeld = vi.fn(async (_principal: string) => {})
    expect(await setAsideKept({ ...recording(integrations, userData).deps, forgetHeld }, ORIGIN, { release: false })).toMatchObject({ ok: true, freed: 1 })
    expect(forgetHeld.mock.calls.map(([principal]) => principal)).toEqual([`integration:${ORIGIN}#zzz`])
    expect(forgetHeld).not.toHaveBeenCalledWith(FAR)
  })
})
