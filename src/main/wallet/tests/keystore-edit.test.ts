import { existsSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { PHRASE_A, PHRASE_B, fakeKeyring, keystoreText, make } from './keystore-support.js'

const file = (walletDir: string): { version: number, accounts: Array<Record<string, unknown>> } =>
  JSON.parse(keystoreText(walletDir)) as { version: number, accounts: Array<Record<string, unknown>> }

describe('importing with a backed-up mark', () => {
  it('keeps the mark the caller gives, and defaults to not backed up', async () => {
    const { keystore } = make()
    const plain = await keystore.importPhrase({ phrase: PHRASE_A, label: 'Plain' })
    const marked = await keystore.importPhrase({ phrase: PHRASE_B, label: 'Marked', backedUp: true })
    expect(plain.ok && plain.account.backedUp).toBe(false)
    expect(marked.ok && marked.account.backedUp).toBe(true)
  })

  it('writes the mark into the file', async () => {
    const { keystore, walletDir } = make()
    await keystore.importPhrase({ phrase: PHRASE_A, label: 'Marked', backedUp: true })
    expect(file(walletDir).accounts[0]?.backedUp).toBe(true)
  })
})

describe('renaming', () => {
  it('changes the label in the list and the file, keeping the seal byte for byte', async () => {
    const { keystore, walletDir } = make()
    const made = await keystore.create({ label: 'Main account' })
    const id = made.ok ? made.account.id : ''
    const sealed = file(walletDir).accounts[0]?.sealed
    let announced = 0
    keystore.onChange(() => { announced += 1 })

    expect(await keystore.rename(id, '  Savings  ')).toMatchObject({ ok: true, account: { id, label: 'Savings' } })
    expect(keystore.list()[0]?.label).toBe('Savings')
    expect(file(walletDir).accounts[0]).toMatchObject({ label: 'Savings', sealed })
    expect(announced).toBe(1)
  })

  it.each([['', 'invalid-label'], ['   ', 'invalid-label'], ['a\nb', 'invalid-label'], ['x'.repeat(101), 'invalid-label']])('refuses the label %j', async (label, reason) => {
    const { keystore, walletDir } = make()
    const made = await keystore.create({ label: 'Main account' })
    const before = keystoreText(walletDir)
    expect(await keystore.rename(made.ok ? made.account.id : '', label)).toEqual({ ok: false, reason })
    expect(keystoreText(walletDir)).toBe(before)
  })

  it('refuses an account it does not hold', async () => {
    const { keystore } = make()
    await keystore.create({ label: 'Main account' })
    expect(await keystore.rename('nope', 'Savings')).toEqual({ ok: false, reason: 'unknown-account' })
  })

  it('renames an account that lives in memory, writing no file', async () => {
    const { keystore, walletDir } = make({ keyring: fakeKeyring('basic_text') })
    const made = await keystore.importPhrase({ phrase: PHRASE_A, label: 'Memory' })
    expect(made.ok && made.account.persisted).toBe(false)
    expect(await keystore.rename(made.ok ? made.account.id : '', 'Still memory')).toMatchObject({ ok: true, account: { label: 'Still memory', persisted: false } })
    expect(existsSync(walletDir)).toBe(false)
  })
})

describe('an edit of a sealed account when the keyring is no longer real', () => {
  it('refuses a rename and a backed-up mark, and leaves the file as it was', async () => {
    const { keystore, keyring, walletDir } = make()
    const made = await keystore.create({ label: 'Main account' })
    const id = made.ok ? made.account.id : ''
    const before = keystoreText(walletDir)
    keyring.backend = 'basic_text'
    expect(await keystore.rename(id, 'Savings')).toEqual({ ok: false, reason: 'no-keyring' })
    expect(await keystore.markBackedUp(id)).toEqual({ ok: false, reason: 'no-keyring' })
    expect(keystoreText(walletDir)).toBe(before)
  })
})

describe('marking an account backed up', () => {
  it('sets the mark in the list and the file, and is a no-op when it is already set', async () => {
    const { keystore, walletDir } = make()
    const made = await keystore.create({ label: 'Main account' })
    const id = made.ok ? made.account.id : ''
    let announced = 0
    keystore.onChange(() => { announced += 1 })

    expect(await keystore.markBackedUp(id)).toMatchObject({ ok: true, account: { id, backedUp: true } })
    expect(file(walletDir).accounts[0]?.backedUp).toBe(true)
    expect(announced).toBe(1)
    expect(await keystore.markBackedUp(id)).toMatchObject({ ok: true, account: { backedUp: true } })
    expect(announced).toBe(1)
  })

  it('refuses an account it does not hold', async () => {
    const { keystore } = make()
    expect(await keystore.markBackedUp('nope')).toEqual({ ok: false, reason: 'unknown-account' })
  })
})

describe('removing an account', () => {
  it('drops it from the list and the file and leaves the others sealed as they were', async () => {
    const { keystore, walletDir } = make()
    const first = await keystore.create({ label: 'One' })
    const second = await keystore.create({ label: 'Two' })
    const secondSeal = file(walletDir).accounts[1]?.sealed
    let announced = 0
    keystore.onChange(() => { announced += 1 })

    expect(await keystore.remove(first.ok ? first.account.id : '')).toEqual({ ok: true })
    expect(keystore.list().map((account) => account.label)).toEqual(['Two'])
    expect(file(walletDir).accounts).toHaveLength(1)
    expect(file(walletDir).accounts[0]).toMatchObject({ id: second.ok ? second.account.id : '', sealed: secondSeal })
    expect(announced).toBe(1)
  })

  it('leaves a keystore with no accounts when the last one goes, so the next start is not a first start', async () => {
    const first = make()
    const made = await first.keystore.create({ label: 'Main account' })
    expect(await first.keystore.remove(made.ok ? made.account.id : '')).toEqual({ ok: true })
    expect(file(first.walletDir)).toEqual({ version: 1, accounts: [] })

    const again = make({ dir: first.dir, keyring: first.keyring })
    expect(await again.keystore.open()).toBe('existing')
    expect(again.keystore.list()).toEqual([])
  })

  it('removes an account that lives in memory without writing a file', async () => {
    const { keystore, walletDir } = make({ keyring: fakeKeyring('basic_text') })
    const made = await keystore.importPhrase({ phrase: PHRASE_A, label: 'Memory' })
    expect(await keystore.remove(made.ok ? made.account.id : '')).toEqual({ ok: true })
    expect(keystore.list()).toEqual([])
    expect(existsSync(walletDir)).toBe(false)
  })

  it('keeps the account when the file cannot be written', async () => {
    const { keystore, walletDir } = make()
    const made = await keystore.create({ label: 'Main account' })
    const id = made.ok ? made.account.id : ''
    const before = keystoreText(walletDir)
    const { rmSync, writeFileSync } = await import('node:fs')
    rmSync(walletDir, { recursive: true })
    writeFileSync(walletDir, 'a file where the folder was')

    expect(await keystore.remove(id)).toEqual({ ok: false, reason: 'not-saved' })
    expect(keystore.list().map((account) => account.id)).toEqual([id])
    expect(before).toContain(id)
  })

  it('refuses an account it does not hold', async () => {
    const { keystore } = make()
    expect(await keystore.remove('nope')).toEqual({ ok: false, reason: 'unknown-account' })
  })
})

describe('a private runtime changes nothing', () => {
  it.each(['rename', 'markBackedUp', 'remove'] as const)('refuses %s', async (change) => {
    const { keystore, walletDir } = make({ privateSession: true })
    await keystore.open()
    const refusal = { ok: false, reason: 'private-session' }
    expect(await (change === 'rename' ? keystore.rename('a1', 'Savings') : keystore[change]('a1'))).toEqual(refusal)
    expect(existsSync(walletDir)).toBe(false)
  })
})
