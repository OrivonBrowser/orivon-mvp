import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { KEYSTORE_FILE } from '../keystore.js'
import { accountHealth, createWalletHealth } from '../wallet-health.js'
import { make } from './keystore-support.js'
import type { AccountHealth, WalletFacts } from '../wallet-health.js'

const unlocked = { locked: false, persisted: true }
const locked = { locked: true, persisted: true }

describe('the built-in Account when the file keeps saved accounts this version cannot use', () => {
  const existing = { kind: 'existing', opening: 'existing', keyring: true } as const

  it('needs setup, saying how many are kept, when none of the saved accounts can be used', () => {
    expect(accountHealth({ outcome: existing, accounts: [], kept: 3 })).toEqual({ status: 'needs-setup', reason: 'the saved accounts could not be read by this version of Orivon (3 kept as they are)' })
  })

  it('works once one account can be used, and when nothing is kept', () => {
    expect(accountHealth({ outcome: existing, accounts: [unlocked], kept: 3 })).toEqual({ status: 'working' })
    expect(accountHealth({ outcome: existing, accounts: [], kept: 0 })).toEqual({ status: 'working' })
    expect(accountHealth({ outcome: existing, accounts: [] })).toEqual({ status: 'working' })
  })
})

describe('the built-in Account over a keystore file that holds nothing this version can use', () => {
  /** The health the wallet publishes for a keystore file with `records` in it: the keystore's own list and count, as `wallet-subsystem` reads them. */
  async function healthOver (records: readonly string[]): Promise<AccountHealth> {
    const made = make()
    mkdirSync(made.walletDir, { recursive: true })
    writeFileSync(join(made.walletDir, KEYSTORE_FILE), `{"version":1,"accounts":[${records.join(',')}]}`)
    const opening = await made.keystore.open()
    if (opening !== 'existing') throw new Error(opening)
    return accountHealth({ outcome: { kind: 'existing', opening, keyring: true }, accounts: made.keystore.list(), kept: made.keystore.unusableCount() })
  }
  const UNUSABLE = '{"id":"future","label":"Newer","words":36,"sealed":"AAAA","kdf":"v2"}'

  it('needs setup, counting the accounts in a form it cannot use, and counting none of the values that are no account', async () => {
    expect(await healthOver([UNUSABLE, 'null', '7', '"x"', '[1]'])).toEqual({ status: 'needs-setup', reason: 'the saved accounts could not be read by this version of Orivon (1 kept as they are)' })
    expect(await healthOver([UNUSABLE, UNUSABLE.replace('future', 'other')])).toEqual({ status: 'needs-setup', reason: 'the saved accounts could not be read by this version of Orivon (2 kept as they are)' })
  })

  it('does not call a value that is no account a saved account', async () => {
    expect(await healthOver(['null', '7', '"x"', '[0,0,0]'])).toEqual({ status: 'working' })
  })
})

describe('the built-in Account', () => {
  it('is starting until the first start has been decided', () => {
    expect(accountHealth({ outcome: undefined, accounts: [] })).toEqual({ status: 'starting' })
  })

  it('works in a private runtime, where there is nothing to report', () => {
    expect(accountHealth({ outcome: { kind: 'private' }, accounts: [] })).toEqual({ status: 'working' })
  })

  it('works in a private runtime that was lent accounts and can open some, and needs the keyring unlocked when it can open none', () => {
    expect(accountHealth({ outcome: { kind: 'private' }, accounts: [{ locked: false, persisted: true }, { locked: true, persisted: true }] })).toEqual({ status: 'working' })
    expect(accountHealth({ outcome: { kind: 'private' }, accounts: [{ locked: true, persisted: true }] })).toEqual({ status: 'needs-setup', reason: 'the OS keyring is locked' })
  })

  it('needs setup with the words "no OS keyring" when the first start could not make an account', () => {
    expect(accountHealth({ outcome: { kind: 'needs-setup', reason: 'no-keyring' }, accounts: [] })).toEqual({ status: 'needs-setup', reason: 'no OS keyring' })
  })

  it('says the account could not be saved when the keyring was there and the disk refused', () => {
    expect(accountHealth({ outcome: { kind: 'needs-setup', reason: 'not-saved' }, accounts: [] })).toEqual({ status: 'needs-setup', reason: 'the account could not be saved' })
  })

  it('works once there is an account to use, even one imported in memory after the first start found no keyring', () => {
    expect(accountHealth({ outcome: { kind: 'needs-setup', reason: 'no-keyring' }, accounts: [unlocked] })).toEqual({ status: 'working' })
  })

  it.each([
    [{ kind: 'created', id: 'a' } as const],
    [{ kind: 'test-account' } as const],
    [{ kind: 'existing', opening: 'existing', keyring: true } as const]
  ])('works for an account that was made, found or given by a test build (%j)', (outcome) => {
    expect(accountHealth({ outcome, accounts: [unlocked] })).toEqual({ status: 'working' })
  })

  it('needs setup when every account is locked by the keyring, and works when one still opens', () => {
    const outcome: WalletFacts['outcome'] = { kind: 'existing', opening: 'existing', keyring: true }
    expect(accountHealth({ outcome, accounts: [locked, locked] })).toEqual({ status: 'needs-setup', reason: 'the OS keyring is locked' })
    expect(accountHealth({ outcome, accounts: [locked, unlocked] })).toEqual({ status: 'working' })
  })

  it('needs setup, saying so, when the saved accounts could not be read', () => {
    expect(accountHealth({ outcome: { kind: 'existing', opening: 'set-aside', keyring: true }, accounts: [] })).toEqual({ status: 'needs-setup', reason: 'the saved accounts could not be read' })
    expect(accountHealth({ outcome: { kind: 'existing', opening: 'unreadable', keyring: true }, accounts: [] })).toEqual({ status: 'needs-setup', reason: 'the saved accounts could not be read' })
  })

  it('says what to do when the file of saved accounts is left as it is: set it aside from the Wallet page when it is not a file this version reads, restart when it could not be read', () => {
    const outcome: WalletFacts['outcome'] = { kind: 'existing', opening: 'unreadable', keyring: true }
    const form = accountHealth({ outcome, accounts: [], blocked: 'form', copied: true })
    expect(form).toMatchObject({ status: 'needs-setup' })
    expect((form as { reason: string }).reason).toMatch(/not one this version of Orivon can read.*a copy was kept.*Wallet page.*set it aside/)
    const uncopied = (accountHealth({ outcome, accounts: [], blocked: 'form', copied: false }) as { reason: string }).reason
    expect(uncopied).toMatch(/not one this version of Orivon can read.*no copy of it could be kept.*Wallet page.*set it aside/)
    expect(uncopied).not.toMatch(/a copy was kept/)
    expect(uncopied).toMatch(/if setting it aside fails, check that the wallet folder of your profile can be written/)
    expect((accountHealth({ outcome, accounts: [], blocked: 'form' }) as { reason: string }).reason).not.toMatch(/a copy was kept/)
    const read = accountHealth({ outcome, accounts: [], blocked: 'read' })
    expect((read as { reason: string }).reason).toMatch(/could not be read.*Restart Orivon/)
    expect(accountHealth({ outcome: { kind: 'existing', opening: 'set-aside', keyring: true }, accounts: [] })).toEqual({ status: 'needs-setup', reason: 'the saved accounts could not be read' })
  })

  it('needs setup with the words "no OS keyring" when saved accounts remain but the computer no longer has a keyring', () => {
    const outcome: WalletFacts['outcome'] = { kind: 'existing', opening: 'existing', keyring: false }
    expect(accountHealth({ outcome, accounts: [unlocked] })).toEqual({ status: 'needs-setup', reason: 'no OS keyring' })
    expect(accountHealth({ outcome, accounts: [{ locked: false, persisted: false }] })).toEqual({ status: 'working' })
    expect(accountHealth({ outcome, accounts: [] })).toEqual({ status: 'working' })
  })

  it('works with no accounts when the person removed the last one', () => {
    expect(accountHealth({ outcome: { kind: 'existing', opening: 'existing', keyring: true }, accounts: [] })).toEqual({ status: 'working' })
  })
})

describe('what the registry reads', () => {
  it('works until a source is published, then follows it, and tells its listeners when told it changed', () => {
    const health = createWalletHealth()
    expect(health.account()).toEqual({ status: 'working' })

    let facts: WalletFacts = { outcome: { kind: 'needs-setup', reason: 'no-keyring' }, accounts: [] }
    health.publish(() => facts)
    expect(health.account()).toEqual({ status: 'needs-setup', reason: 'no OS keyring' })

    let heard = 0
    const stop = health.onChange(() => { heard += 1 })
    facts = { outcome: { kind: 'needs-setup', reason: 'no-keyring' }, accounts: [unlocked] }
    health.changed()
    expect(heard).toBe(1)
    expect(health.account()).toEqual({ status: 'working' })
    stop()
    health.changed()
    expect(heard).toBe(1)
  })

  it('does not let one failing listener keep the others from hearing', () => {
    const health = createWalletHealth()
    let heard = 0
    health.onChange(() => { throw new Error('a listener failed') })
    health.onChange(() => { heard += 1 })
    health.changed()
    expect(heard).toBe(1)
  })
})
