// A removal while the wallet is not running writes down what the wallet holds under the principal, and the wallet's first start makes it before it answers anything: what the
// removed install held is forgotten, what an install added again makes afterwards is not.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { allocateGroup, setSiteChoice } from '../../../wallet/address-groups.js'
import type { TriageEdit } from '../../../wallet/address-groups.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { ACCOUNT_SPECIFIC_OWED_FAILED_NOTE, ACCOUNT_SPECIFIC_OWED_FILE } from '../../wallet/account-specific-owed.js'
import { accountSpecificFileOf, createAccountSpecificGrants } from '../../wallet/account-specific-grant.js'
import { CONNECTIONS_FILE, createConnections, walletDirOf } from '../../wallet/connections.js'
import { CONNECTIONS_OWED_FILE, forgetOf } from '../../wallet/connections-owed.js'
import { createTriageStore } from '../../wallet/triage-store.js'
import { WALLET_DOWN_OWED_WORDS, forgetWalletOf, walletOwing } from '../principal-wallet.js'

const SITE = 'https://site.example'
const SOL = integrationPrincipal(SITE, 'sol') ?? ''
const MOON = integrationPrincipal(SITE, 'moon') ?? ''
const REMOVED_AT = 1_000
const BEFORE = 100
const AFTER = 5_000
const HASH = 'a'.repeat(64)

const noted: NewProblem[] = []
setProblemNoter((problem) => { noted.push(problem); return 'id' })
const folders: string[] = []
afterEach(() => { noted.length = 0; vi.restoreAllMocks(); for (const made of folders.splice(0)) rmSync(made, { recursive: true, force: true }) })

const grantOf = (principal: string, givenAt: number): Record<string, unknown> => ({ principal, origin: SITE, declarationHash: HASH, account: { entryId: 'builtin:account', accountId: 'a1', label: 'Main' }, givenAt })
const recordOf = (principal: string, code: string, connectedAt: number): Record<string, unknown> => ({ principal, code, connectedAt, how: 'asked', switchedOff: [] })

/**
 * A profile the wallet last ran in: connections for the two integrations (`solAt` is when the first was made, which an install added again may have made later), an
 * address choice for each, and an Account grant for each (`solGrantAt` says when the first was given).
 */
function profile (solAt = BEFORE, solGrantAt = BEFORE): string {
  const userData = mkdtempSync(join(tmpdir(), 'orivon-wallet-down-'))
  folders.push(userData)
  const dir = walletDirOf(userData)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, CONNECTIONS_FILE), JSON.stringify({ version: 1, records: [recordOf(SOL, 'ETH_0_1', solAt), recordOf(MOON, 'ETH_0_1', BEFORE), recordOf(SITE, 'ETH_0_1', BEFORE)] }))
  const triage = createTriageStore({ dir, log: () => {} })
  for (const principal of [SOL, MOON]) {
    const edit = triage.edit((state): TriageEdit => {
      const group = allocateGroup(state, { id: principal === SOL ? 'sol-group' : 'moon-group', label: 'Separate', codes: ['ETH_0_1'] })
      return group.ok ? setSiteChoice(group.state, { principal, code: 'ETH_0_1', groupId: principal === SOL ? 'sol-group' : 'moon-group' }) : group
    })
    expect(edit.ok).toBe(true)
  }
  mkdirSync(dirname(accountSpecificFileOf(userData)), { recursive: true })
  writeFileSync(accountSpecificFileOf(userData), JSON.stringify({ version: 1, grants: [grantOf(SOL, solGrantAt), grantOf(MOON, BEFORE)] }))
  return userData
}

/** The start of the wallet's stores over a profile: they pay what was written down before they answer. */
function wallet (userData: string) {
  const dir = walletDirOf(userData)
  const triage = createTriageStore({ dir, log: () => {} })
  const connections = createConnections({ dir, triage, now: () => AFTER, log: () => {} })
  const accountSpecific = createAccountSpecificGrants(accountSpecificFileOf(userData), { now: () => AFTER })
  return {
    connected: (): string[] => connections.list().map((record) => `${record.principal} ${record.code} ${String(record.connectedAt)}`).sort(),
    granted: (): string[] => accountSpecific.all().map((grant) => grant.principal).sort(),
    choices: (): string[] => triage.state().choices.map((choice) => choice.principal).sort()
  }
}

const down = (): undefined => undefined
const owedFile = (userData: string, file: string): string => file === ACCOUNT_SPECIFIC_OWED_FILE ? join(dirname(accountSpecificFileOf(userData)), file) : join(walletDirOf(userData), file)
const entriesIn = (path: string): string[] => (JSON.parse(readFileSync(path, 'utf8')) as { origins: string[] }).origins

describe('a removal while the wallet is not running', () => {
  it('writes the forget of the connections and of the Account grants down, forgets the address choices now, and touches nothing the wallet keeps', () => {
    const userData = profile()
    const filesBefore = [join(walletDirOf(userData), CONNECTIONS_FILE), accountSpecificFileOf(userData)].map((path) => readFileSync(path, 'utf8'))
    expect(forgetWalletOf(SOL, down, walletOwing(userData, () => REMOVED_AT))).toBe('owed')
    expect(entriesIn(owedFile(userData, CONNECTIONS_OWED_FILE)).map(forgetOf)).toEqual([{ kind: 'principals', principals: [SOL], at: REMOVED_AT }])
    expect(entriesIn(owedFile(userData, ACCOUNT_SPECIFIC_OWED_FILE))).toEqual([`principal @${String(REMOVED_AT)} ${SOL}`])
    expect([join(walletDirOf(userData), CONNECTIONS_FILE), accountSpecificFileOf(userData)].map((path) => readFileSync(path, 'utf8'))).toEqual(filesBefore)
    // The choices carry no time, so they go now, while they can only be the removed integration's.
    const triage = createTriageStore({ dir: walletDirOf(userData), log: () => {} })
    expect(triage.state().choices.map((choice) => choice.principal)).toEqual([MOON])
    expect(noted).toEqual([expect.objectContaining({ area: 'wallet', summary: WALLET_DOWN_OWED_WORDS, code: 'wallet-down-forget-owed' })])
  })

  it('has the wallet\'s first start make the forget before it answers: the principal\'s connections and Account grants are gone, the site\'s and the other declaration\'s stay', () => {
    const userData = profile()
    forgetWalletOf(SOL, down, walletOwing(userData, () => REMOVED_AT))
    const started = wallet(userData)
    expect(started.connected()).toEqual([`${MOON} ETH_0_1 ${String(BEFORE)}`, `${SITE} ETH_0_1 ${String(BEFORE)}`].sort())
    expect(started.granted()).toEqual([MOON])
    expect(started.choices()).toEqual([MOON])
    expect(entriesIn(owedFile(userData, CONNECTIONS_OWED_FILE))).toEqual([])
    expect(entriesIn(owedFile(userData, ACCOUNT_SPECIFIC_OWED_FILE))).toEqual([])
  })

  it('forgets only what the removed install held when the integration was added again before the start: what the new install made afterwards stays', () => {
    const userData = profile(BEFORE, AFTER)
    const owing = walletOwing(userData, () => REMOVED_AT)
    forgetWalletOf(SOL, down, owing)
    // The new install's connection, made after the removal, sits in the file beside the old one.
    const file = join(walletDirOf(userData), CONNECTIONS_FILE)
    const held = JSON.parse(readFileSync(file, 'utf8')) as { records: unknown[] }
    writeFileSync(file, JSON.stringify({ ...held, records: [...held.records, recordOf(SOL, 'BTC_0_1', AFTER)] }))
    const started = wallet(userData)
    expect(started.connected()).toEqual([`${SOL} BTC_0_1 ${String(AFTER)}`, `${MOON} ETH_0_1 ${String(BEFORE)}`, `${SITE} ETH_0_1 ${String(BEFORE)}`].sort())
    expect(started.granted()).toEqual([MOON, SOL].sort())
  })

  it('writes one list entry for a removal that is made twice, the newest, so a later payment takes nothing made between', () => {
    const userData = profile()
    forgetWalletOf(SOL, down, walletOwing(userData, () => REMOVED_AT))
    forgetWalletOf(SOL, down, walletOwing(userData, () => REMOVED_AT + 10))
    expect(entriesIn(owedFile(userData, CONNECTIONS_OWED_FILE))).toHaveLength(1)
    expect(entriesIn(owedFile(userData, ACCOUNT_SPECIFIC_OWED_FILE))).toEqual([`principal @${String(REMOVED_AT + 10)} ${SOL}`])
  })

  it('throws, and writes nothing else, when the forget of the connections cannot be written down, and a retry finishes', () => {
    const userData = profile()
    // The list's temporary file is a folder, so nothing can be written beside the connections until it is taken away.
    const stuck = `${owedFile(userData, CONNECTIONS_OWED_FILE)}.${String(process.pid)}.tmp`
    mkdirSync(stuck)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(() => forgetWalletOf(SOL, down, walletOwing(userData, () => REMOVED_AT))).toThrow('could not be written down')
    expect(existsSync(owedFile(userData, ACCOUNT_SPECIFIC_OWED_FILE))).toBe(false)
    expect(createTriageStore({ dir: walletDirOf(userData), log: () => {} }).state().choices).toHaveLength(2)
    expect(noted).toEqual([])
    rmSync(stuck, { recursive: true })
    expect(forgetWalletOf(SOL, down, walletOwing(userData, () => REMOVED_AT))).toBe('owed')
  })

  it('goes on, and tells a report, when only the forget of the Account grants cannot be written down', () => {
    const userData = profile()
    // The grants' folder holds a file where the list's temporary file would go, so the write fails.
    mkdirSync(`${owedFile(userData, ACCOUNT_SPECIFIC_OWED_FILE)}.${String(process.pid)}.tmp`)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(forgetWalletOf(SOL, down, walletOwing(userData, () => REMOVED_AT))).toBe('owed')
    expect(noted.map((problem) => problem.code)).toEqual(['wallet-down-forget-owed', 'account-specific-owed-failed'])
    expect(noted[1]).toMatchObject({ summary: ACCOUNT_SPECIFIC_OWED_FAILED_NOTE, detail: ACCOUNT_SPECIFIC_OWED_FILE })
    expect(entriesIn(owedFile(userData, CONNECTIONS_OWED_FILE))).toHaveLength(1)
  })

  it('writes nothing for a wallet that is running, or when nothing is to write it down', () => {
    const userData = profile()
    const owing = vi.fn()
    const stores = { connections: { forgetPrincipals: vi.fn() }, accountSpecific: { forgetPrincipal: vi.fn() } }
    expect(forgetWalletOf(SOL, () => stores, owing)).toBe('forgotten')
    expect(owing).not.toHaveBeenCalled()
    expect(forgetWalletOf(SOL, down)).toBe('not-running')
    expect(existsSync(owedFile(userData, CONNECTIONS_OWED_FILE))).toBe(false)
  })
})
