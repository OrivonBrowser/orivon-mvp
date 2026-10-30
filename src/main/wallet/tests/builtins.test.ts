import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { add, setState } from '../../../integrations/registry-edit.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { describeBuiltins } from '../../integrations/builtins/index.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import type { IntegrationsService } from '../../integrations/integrations-service.js'
import { profile } from '../../integrations/tests/support.js'
import { HELIOS_ID } from '../../integrations/builtins/network-nodes.js'
import { MNEMONIC_ACCOUNT_ID, MNEMONIC_ACCOUNT_NAME, accountSource } from '../builtins.js'

const open = (userData: string, privateSession = false): IntegrationsService => createIntegrationsService({ userData, privateSession, log: () => {} })
const env = { modules: OFFICIAL_MODULES }
const accountRows = (service: IntegrationsService): string[] => service.entries().filter((entry) => entry.type === 'account').map((entry) => entry.id)

describe('the built-in Account row', () => {
  it('is one valid row of the Account type, named for the person, listed once among what the build ships', () => {
    const rows = accountSource()
    expect(rows).toEqual([{ builtIn: true, id: 'builtin:orivon-mnemonic', type: 'account', key: 'account', name: 'Main account (this computer)', installedAt: 0 }])
    expect(MNEMONIC_ACCOUNT_ID).toBe('builtin:orivon-mnemonic')
    expect(MNEMONIC_ACCOUNT_NAME).toBe('Main account (this computer)')
    expect(add([], rows[0] as (typeof rows)[number]).ok).toBe(true)
    expect(describeBuiltins(env).filter((row) => row.id === MNEMONIC_ACCOUNT_ID)).toHaveLength(1)
  })

  it('is on in a normal session, and seeding again changes nothing', () => {
    const service = open(profile())
    service.seedBuiltIns(describeBuiltins(env))
    const row = service.entries().find((entry) => entry.id === MNEMONIC_ACCOUNT_ID)
    expect(row).toMatchObject({ builtIn: true, type: 'account', state: 'on', name: MNEMONIC_ACCOUNT_NAME })
    expect(row?.privateWindows).toBeUndefined()
    const before = JSON.stringify(service.entries())
    service.seedBuiltIns(describeBuiltins(env))
    expect(JSON.stringify(service.entries())).toBe(before)
  })
})

describe('a private session', () => {
  /** A profile that has been through a start and a change, so `builtins.json` lists every built-in, the Account among them. */
  function listed (): string {
    const userData = profile()
    const normal = open(userData)
    normal.seedBuiltIns(describeBuiltins(env))
    expect(normal.change((entries) => setState(entries, { id: HELIOS_ID, key: 'ETH_NET_0_1_READONLY' }, 'off')).ok).toBe(true)
    return userData
  }

  it('holds no Account row, although the file it was copied holds one, and keeps every other built-in', () => {
    const userData = listed()
    expect(readFileSync(join(userData, 'integrations', 'builtins.json'), 'utf8')).toContain(MNEMONIC_ACCOUNT_ID)
    const session = open(userData, true)
    session.seedBuiltIns(describeBuiltins(env))
    expect(accountRows(session)).toEqual([])
    expect(session.entries().some((entry) => entry.id === HELIOS_ID)).toBe(true)
    expect(session.entries().length).toBeGreaterThan(5)
  })

  it('holds no Account row from a profile that never saved one', () => {
    const session = open(profile(), true)
    session.seedBuiltIns(describeBuiltins(env))
    expect(accountRows(session)).toEqual([])
  })

  it('holds the row when the person turned on Allow in private windows in a normal window, and drops it again when they turn it off', () => {
    const userData = listed()
    const normal = open(userData)
    normal.seedBuiltIns(describeBuiltins(env))
    expect(normal.setPrivateWindows(MNEMONIC_ACCOUNT_ID, true).ok).toBe(true)
    const allowed = open(userData, true)
    allowed.seedBuiltIns(describeBuiltins(env))
    expect(accountRows(allowed)).toEqual([MNEMONIC_ACCOUNT_ID])

    expect(normal.setPrivateWindows(MNEMONIC_ACCOUNT_ID, false).ok).toBe(true)
    const refused = open(userData, true)
    refused.seedBuiltIns(describeBuiltins(env))
    expect(accountRows(refused)).toEqual([])
  })

  it('cannot turn the row on itself', () => {
    const session = open(listed(), true)
    session.seedBuiltIns(describeBuiltins(env))
    expect(session.setPrivateWindows(MNEMONIC_ACCOUNT_ID, true)).toEqual({ ok: false, reason: 'private-session' })
    expect(accountRows(session)).toEqual([])
  })
})
