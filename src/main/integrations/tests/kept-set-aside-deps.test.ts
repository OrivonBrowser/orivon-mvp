import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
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
    const ctx = { integrations: createIntegrationsService({ userData, privateSession: false, log: quiet }), broker: { use: { forgetPrincipal: (principal: string) => { forgotten.push(principal) } } } } as unknown as SubsystemContext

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
    const ctx = { integrations: createIntegrationsService({ userData, privateSession: false, log: quiet }), broker: { use: { forgetPrincipal: (principal: string) => { forgotten.push(principal) } } } } as unknown as SubsystemContext

    expect(await setAsideKept(keptSetAsideDeps(ctx), ORIGIN, { release: false })).toMatchObject({ ok: true, freed: 1 })
    await accounts.flush()
    expect(forgotten).toEqual([OTHER])
    const after = readFileSync(accountFile, 'utf8')
    expect(after).not.toContain(OTHER)
    expect(after).toContain(ELSEWHERE)
  })
})
