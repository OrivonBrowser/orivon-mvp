import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { appDataRoot } from '../../../broker/grants/origin-hash.js'
import type { SubsystemContext } from '../../registry.js'
import { createAccountSpecificGrants } from '../../wallet/account-specific-grant.js'
import { createIntegrationsService } from '../integrations-service.js'
import { setAsideKept } from '../kept-set-aside.js'
import { ORIGIN, profile } from './support.js'

// The set-aside as the shell wires it: the registry is the real service over a real profile, and the Account file is the real store over a real file.
const wallet = vi.hoisted(() => ({ services: undefined as { accountSpecific: unknown } | undefined }))
vi.mock('../../wallet/wallet-subsystem.js', () => ({ walletServices: () => wallet.services }))

const { keptSetAsideDeps } = await import('../kept-set-aside-deps.js')

const FUTURE = `integration:${ORIGIN}#future`
const HASH = 'a'.repeat(64)
const quiet = (): void => {}

describe('setting aside the records kept for a site, from the Health view', () => {
  it('takes from the Account file the grants of the integration the record held and the records of the file this version cannot read that name it', async () => {
    const userData = profile()
    mkdirSync(join(userData, 'integrations'), { recursive: true })
    writeFileSync(join(userData, 'integrations', 'grants.json'), `{"version":1,"grants":[{"principal":"${FUTURE}","origin":"${ORIGIN}","declarationId":"future","type":"teleport","n":1.0}]}`)
    const accountFile = join(mkdtempSync(join(tmpdir(), 'orivon-set-aside-')), 'integrations', 'account-specific.json')
    const UNREAD = `{ "principal": "${FUTURE}",  "origin": "${ORIGIN}", "declarationHash": "${HASH}", "account": { "id": 7.0 }, "scope": "all" }`
    mkdirSync(dirname(accountFile), { recursive: true })
    writeFileSync(accountFile, `{"version":1,\n "grants":[${UNREAD}]}`)
    const accounts = createAccountSpecificGrants(accountFile)
    wallet.services = { accountSpecific: accounts }
    const forgotten: string[] = []
    const ctx = { integrations: createIntegrationsService({ userData, privateSession: false, log: quiet }), app: { getPath: () => userData }, broker: { forgetOrigin: async () => {}, use: { forgetPrincipal: (principal: string) => { forgotten.push(principal) }, integrationPrincipals: () => [] } } } as unknown as SubsystemContext

    expect(await setAsideKept(keptSetAsideDeps(ctx), ORIGIN, { release: false })).toMatchObject({ ok: true, freed: 1 })
    await accounts.flush()
    expect(forgotten).toEqual([FUTURE])
    expect(readFileSync(accountFile, 'utf8')).not.toContain(FUTURE)
  })

  it('frees the integrations of the site that only a record of the Account file this version cannot read names, when the record it sets aside names the site and no integration', async () => {
    const userData = profile()
    mkdirSync(join(userData, 'integrations'), { recursive: true })
    writeFileSync(join(userData, 'integrations', 'grants.json'), `{"version":1,"grants":[{"origin":"${ORIGIN}","type":"teleport"}]}`)
    const accountFile = join(mkdtempSync(join(tmpdir(), 'orivon-set-aside-')), 'integrations', 'account-specific.json')
    const OTHER = `integration:${ORIGIN}#other`
    const ELSEWHERE = 'integration:https://elsewhere.example#other'
    const unread = (principal: string, origin: string): string => `{ "principal": "${principal}",  "origin": "${origin}", "declarationHash": "${HASH}", "account": { "id": 7.0 }, "scope": "all" }`
    mkdirSync(dirname(accountFile), { recursive: true })
    writeFileSync(accountFile, `{"version":1,\n "grants":[${unread(OTHER, ORIGIN)},${unread(ELSEWHERE, 'https://elsewhere.example')}]}`)
    const accounts = createAccountSpecificGrants(accountFile)
    wallet.services = { accountSpecific: accounts }
    const forgotten: string[] = []
    const ctx = { integrations: createIntegrationsService({ userData, privateSession: false, log: quiet }), app: { getPath: () => userData }, broker: { forgetOrigin: async () => {}, use: { forgetPrincipal: (principal: string) => { forgotten.push(principal) }, integrationPrincipals: () => [] } } } as unknown as SubsystemContext

    expect(await setAsideKept(keptSetAsideDeps(ctx), ORIGIN, { release: false })).toMatchObject({ ok: true, freed: 1 })
    await accounts.flush()
    expect(forgotten).toEqual([OTHER])
    const after = readFileSync(accountFile, 'utf8')
    expect(after).not.toContain(OTHER)
    expect(after).toContain(ELSEWHERE)
  })
})

describe('which integrations a set-aside frees through the stores other than the records', () => {
  const OTHER_SITE = 'https://elsewhere.example'
  const unread = (principal: string, origin: string): string => `{ "principal": "${principal}",  "origin": "${origin}", "declarationHash": "${HASH}", "account": { "id": 7.0 }, "scope": "all" }`

  /** The registry over a profile whose grants.json holds `records`, the Account file over `accountRecords`, and a broker that holds code grants for `ledger`. */
  function wired (records: string, accountRecords: readonly string[], ledger: readonly string[]) {
    const userData = profile()
    mkdirSync(join(userData, 'integrations'), { recursive: true })
    writeFileSync(join(userData, 'integrations', 'grants.json'), `{"version":1,"grants":[${records}]}`)
    const accountFile = join(mkdtempSync(join(tmpdir(), 'orivon-set-aside-')), 'integrations', 'account-specific.json')
    mkdirSync(dirname(accountFile), { recursive: true })
    writeFileSync(accountFile, `{"version":1,\n "grants":[${accountRecords.join(',')}]}`)
    const accounts = createAccountSpecificGrants(accountFile)
    wallet.services = { accountSpecific: accounts }
    const seen = { forgotten: [] as string[], owed: [] as string[], released: [] as string[] }
    const ctx = {
      integrations: createIntegrationsService({ userData, privateSession: false, log: quiet }),
      app: { getPath: () => userData },
      broker: { forgetOrigin: async () => {}, use: { forgetPrincipal: (principal: string) => { seen.forgotten.push(principal) }, integrationPrincipals: () => ledger } },
      integrationInstall: {
        oweBeforeSetAside: (site: string) => { seen.owed.push(site); return () => {} },
        releaseIfLast: async (site: string) => { seen.released.push(site); return 'released' }
      }
    } as unknown as SubsystemContext
    return { ctx, seen, accounts }
  }

  it('frees no integration of another site because an Account record this version cannot read, kept for this site, names it', async () => {
    const T = `integration:${OTHER_SITE}#other`
    const { ctx, seen, accounts } = wired(`{"origin":"${ORIGIN}","type":"teleport"}`, [unread(T, ORIGIN)], [T])

    expect(await setAsideKept(keptSetAsideDeps(ctx), ORIGIN, { release: true })).toMatchObject({ ok: true, freed: 0 })
    await accounts.flush()
    expect(seen.forgotten).toEqual([])
    expect(seen.owed).toEqual([ORIGIN])
    expect(seen.released).toEqual([ORIGIN])
  })

  it('takes the code grants of an integration of the site that only the broker holds, when the record it sets aside names the site and no integration', async () => {
    const CODE = `integration:${ORIGIN}#code-only`
    const { ctx, seen } = wired(`{"origin":"${ORIGIN}","type":"teleport"}`, [], [CODE, `integration:${OTHER_SITE}#far`])

    expect(await setAsideKept(keptSetAsideDeps(ctx), ORIGIN, { release: true })).toMatchObject({ ok: true, freed: 1 })
    expect(seen.forgotten).toEqual([CODE])
  })

  it('frees, for records that name no site, the integration only a code grant traces, owes its site and lets go of it', async () => {
    const CODE = `integration:${OTHER_SITE}#code-only`
    const { ctx, seen } = wired('{"type":"teleport","note":"names nobody"}', [], [CODE])

    expect(await setAsideKept(keptSetAsideDeps(ctx), null, { release: true })).toMatchObject({ ok: true, freed: 1, release: 'released' })
    expect(seen.forgotten).toEqual([CODE])
    expect(seen.owed).toEqual([OTHER_SITE])
    expect(seen.released).toEqual([OTHER_SITE])
  })

  it('refuses the set-aside, with the records as they were, when the broker cannot say which integrations hold code grants', async () => {
    const { ctx, seen } = wired('{"type":"teleport","note":"names nobody"}', [], [])
    const broker = ctx.broker as unknown as { use: { integrationPrincipals: () => never } }
    broker.use.integrationPrincipals = () => { throw new Error('the stored code grants could not be listed') }

    expect(await setAsideKept(keptSetAsideDeps(ctx), null, { release: false })).toMatchObject({ ok: false, reason: 'not-saved' })
    expect(seen.forgotten).toEqual([])
    expect(ctx.integrations?.keptHoldOf(null).records).toBe(1)
  })
})

describe('what the shell takes back of an integration a set-aside freed beyond its code grants', () => {
  const folderOf = (userData: string, key: string): string => join(appDataRoot(userData, key), 'files', 'note.txt')
  function writeFolder (userData: string, key: string): void {
    mkdirSync(join(appDataRoot(userData, key), 'files'), { recursive: true })
    writeFileSync(folderOf(userData, key), key)
  }

  function started (forgetOrigin: (principal: string) => Promise<void>) {
    const userData = profile()
    mkdirSync(join(userData, 'integrations'), { recursive: true })
    writeFileSync(join(userData, 'integrations', 'grants.json'), `{"version":1,"grants":[{"principal":"${FUTURE}","origin":"${ORIGIN}","declarationId":"future","type":"teleport","n":1.0}]}`)
    wallet.services = { accountSpecific: createAccountSpecificGrants(null) }
    const ctx = {
      integrations: createIntegrationsService({ userData, privateSession: false, log: quiet }),
      app: { getPath: () => userData },
      broker: { forgetOrigin, use: { forgetPrincipal: () => {}, integrationPrincipals: () => [] } }
    } as unknown as SubsystemContext
    return { ctx, userData }
  }

  it('forgets its ledger through the broker and deletes its files folder, and no other folder', async () => {
    const forgotten: string[] = []
    const { ctx, userData } = started(async (principal) => { forgotten.push(principal) })
    for (const key of [FUTURE, ORIGIN, `integration:${ORIGIN}#other`]) writeFolder(userData, key)
    expect(await setAsideKept(keptSetAsideDeps(ctx), ORIGIN, { release: false })).toMatchObject({ ok: true, freed: 1 })
    expect(forgotten).toEqual([FUTURE])
    expect(existsSync(folderOf(userData, FUTURE))).toBe(false)
    expect(existsSync(folderOf(userData, ORIGIN))).toBe(true)
    expect(existsSync(folderOf(userData, `integration:${ORIGIN}#other`))).toBe(true)
  })

  it('deletes the folder all the same when the ledger cannot be forgotten, and says what was not forgotten', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { ctx, userData } = started(async () => { throw new Error('the ledger could not be written') })
    writeFolder(userData, FUTURE)
    const done = await setAsideKept(keptSetAsideDeps(ctx), ORIGIN, { release: false })
    warn.mockRestore()
    expect(done).toMatchObject({ ok: true, freed: 1, leftover: expect.stringContaining(FUTURE) })
    expect(existsSync(folderOf(userData, FUTURE))).toBe(false)
  })
})
