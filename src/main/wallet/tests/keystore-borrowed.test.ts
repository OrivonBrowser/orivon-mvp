import { existsSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PHRASE_24, PHRASE_A, PHRASE_B, fakeKeyring, make, profileDir } from './keystore-support.js'

/** A profile whose keystore holds PHRASE_A and PHRASE_B, and the file of it a private session is lent. */
async function lenderWithTwo () {
  const lender = make()
  const first = await lender.keystore.importPhrase({ phrase: PHRASE_A, label: 'Main account' })
  const second = await lender.keystore.importPhrase({ phrase: PHRASE_B, label: 'Savings' })
  if (!first.ok || !second.ok) throw new Error('the lender could not be set up')
  return { ...lender, file: join(lender.walletDir, 'keystore.json'), ids: [first.account.id, second.account.id] }
}

const borrowing = (file: string, over: Parameters<typeof make>[0] = {}) => make({ privateSession: true, borrowedFrom: file, ...over })

describe('a keystore borrowed by a private session', () => {
  it('lists the lent accounts and opens their phrases with the keyring, and nothing else comes of it', async () => {
    const lender = await lenderWithTwo()
    const borrower = borrowing(lender.file, { keyring: lender.keyring })
    expect(await borrower.keystore.open()).toBe('existing')
    expect(borrower.keystore.list().map((account) => account.label)).toEqual(['Main account', 'Savings'])
    expect(await borrower.keystore.phraseToSign(lender.ids[1] ?? '')).toEqual({ ok: true, phrase: PHRASE_B })
    expect(await borrower.keystore.phraseToSign('nobody')).toEqual({ ok: false, reason: 'unknown-account' })
    expect(await borrower.keystore.phraseOf(lender.ids[1] ?? '')).toEqual({ ok: false, reason: 'private-session' })
  })

  it('writes and renames nothing: not its own folder, and not the lent file, even when the keyring asks for a re-seal', async () => {
    const lender = await lenderWithTwo()
    const before = readFileSync(lender.file, 'utf8')
    lender.keyring.rotated = true
    const borrower = borrowing(lender.file, { keyring: lender.keyring })
    expect(await borrower.keystore.phraseToSign(lender.ids[0] ?? '')).toEqual({ ok: true, phrase: PHRASE_A })
    expect(readFileSync(lender.file, 'utf8')).toBe(before)
    expect(readdirSync(lender.walletDir)).toEqual(['keystore.json'])
    expect(existsSync(borrower.walletDir)).toBe(false)
    expect(lender.keyring.encrypted.filter((text) => text === PHRASE_A)).toHaveLength(1)
  })

  it('creates and imports nothing', async () => {
    const lender = await lenderWithTwo()
    const borrower = borrowing(lender.file, { keyring: lender.keyring })
    await borrower.keystore.open()
    expect(await borrower.keystore.create({ label: 'New' })).toEqual({ ok: false, reason: 'private-session' })
    expect(await borrower.keystore.importPhrase({ phrase: PHRASE_A, label: 'Copy' })).toEqual({ ok: false, reason: 'private-session' })
    expect(await borrower.keystore.importPhrase({ phrase: PHRASE_A, label: 'Copy', memoryOnly: true })).toEqual({ ok: false, reason: 'private-session' })
    expect(borrower.keystore.list()).toHaveLength(2)
    expect(await borrower.keystore.hasKeyring()).toBe(false)
    expect(existsSync(borrower.walletDir)).toBe(false)
  })

  it('marks an account locked when the keyring will not open it, as the profile\'s own keystore does', async () => {
    const lender = await lenderWithTwo()
    const borrower = borrowing(lender.file, { keyring: lender.keyring })
    lender.keyring.locked = true
    expect(await borrower.keystore.phraseToSign(lender.ids[0] ?? '')).toEqual({ ok: false, reason: 'locked' })
    expect(borrower.keystore.list().map((account) => account.locked)).toEqual([true, false])
  })

  it('leaves a lent file it cannot read exactly where it is, and reads nothing from it', async () => {
    const lender = await lenderWithTwo()
    writeFileSync(lender.file, '{"version":9,"accounts":[]}')
    const borrower = borrowing(lender.file)
    expect(await borrower.keystore.open()).toBe('unreadable')
    expect(readdirSync(lender.walletDir)).toEqual(['keystore.json'])
    expect(readFileSync(lender.file, 'utf8')).toBe('{"version":9,"accounts":[]}')
    expect(borrower.keystore.list()).toEqual([])
    expect(borrower.logged.join('\n')).toContain('left as it is')
  })

  it('finds nothing in a lent file that is not there, and makes nothing', async () => {
    const dir = profileDir()
    const borrower = borrowing(join(dir, 'wallet', 'keystore.json'))
    expect(await borrower.keystore.open()).toBe('first-start')
    expect(borrower.keystore.list()).toEqual([])
    expect(existsSync(join(dir, 'wallet'))).toBe(false)
    expect(existsSync(borrower.walletDir)).toBe(false)
  })
})

describe('a keystore borrowed while the profile goes on changing its own', () => {
  it('stops listing and signing for an account the profile removed after the private session opened', async () => {
    const lender = await lenderWithTwo()
    const [gone, kept] = lender.ids as [string, string]
    const borrower = borrowing(lender.file, { keyring: lender.keyring })
    await borrower.keystore.open()
    expect(await borrower.keystore.phraseToSign(gone)).toEqual({ ok: true, phrase: PHRASE_A })
    expect(await lender.keystore.remove(gone)).toEqual({ ok: true })
    expect(borrower.keystore.list().map((account) => account.id)).toEqual([kept])
    expect(await borrower.keystore.phraseToSign(gone)).toEqual({ ok: false, reason: 'unknown-account' })
    expect(await borrower.keystore.phraseToSign(kept)).toEqual({ ok: true, phrase: PHRASE_B })
  })

  it('drops the account at the next signature, even when nothing listed the accounts in between', async () => {
    const lender = await lenderWithTwo()
    const borrower = borrowing(lender.file, { keyring: lender.keyring })
    await borrower.keystore.open()
    await lender.keystore.remove(lender.ids[0] ?? '')
    expect(await borrower.keystore.phraseToSign(lender.ids[0] ?? '')).toEqual({ ok: false, reason: 'unknown-account' })
  })

  it('tells its listeners when an account goes, once', async () => {
    const lender = await lenderWithTwo()
    const borrower = borrowing(lender.file, { keyring: lender.keyring })
    await borrower.keystore.open()
    let heard = 0
    borrower.keystore.onChange(() => { heard += 1 })
    borrower.keystore.list()
    expect(heard).toBe(0)
    await lender.keystore.remove(lender.ids[0] ?? '')
    borrower.keystore.list()
    borrower.keystore.list()
    expect(heard).toBe(1)
  })

  it('lists nothing while the lent file is missing or is not a keystore, and finds the accounts again when it is one', async () => {
    const lender = await lenderWithTwo()
    const borrower = borrowing(lender.file, { keyring: lender.keyring })
    await borrower.keystore.open()
    const text = readFileSync(lender.file, 'utf8')
    rmSync(lender.file)
    expect(borrower.keystore.list()).toEqual([])
    expect(await borrower.keystore.phraseToSign(lender.ids[0] ?? '')).toEqual({ ok: false, reason: 'unknown-account' })
    writeFileSync(lender.file, '{"version":9,"accounts":[]}')
    expect(borrower.keystore.list()).toEqual([])
    writeFileSync(lender.file, text)
    expect(borrower.keystore.list().map((account) => account.id)).toEqual(lender.ids)
  })

  it('does not take an account the profile made after the session opened: it is lent what the profile held then', async () => {
    const lender = await lenderWithTwo()
    const borrower = borrowing(lender.file, { keyring: lender.keyring })
    await borrower.keystore.open()
    const added = await lender.keystore.importPhrase({ phrase: PHRASE_24, label: 'Later' })
    if (!added.ok) throw new Error('the lender could not add an account')
    expect(borrower.keystore.list().map((account) => account.id)).toEqual(lender.ids)
    expect(await borrower.keystore.phraseToSign(added.account.id)).toEqual({ ok: false, reason: 'unknown-account' })
  })

  it('follows a rename the profile made, and still writes and renames nothing itself', async () => {
    const lender = await lenderWithTwo()
    const borrower = borrowing(lender.file, { keyring: lender.keyring })
    await borrower.keystore.open()
    await lender.keystore.rename(lender.ids[1] ?? '', 'Rainy day')
    const before = readFileSync(lender.file, 'utf8')
    expect(borrower.keystore.list().map((account) => account.label)).toEqual(['Main account', 'Rainy day'])
    expect(readFileSync(lender.file, 'utf8')).toBe(before)
    expect(readdirSync(lender.walletDir)).toEqual(['keystore.json'])
  })

  it('follows the file when the profile replaces it by a new one in place', async () => {
    const lender = await lenderWithTwo()
    const borrower = borrowing(lender.file, { keyring: lender.keyring })
    await borrower.keystore.open()
    const only = JSON.parse(readFileSync(lender.file, 'utf8')) as { accounts: Array<{ id: string }> }
    writeFileSync(`${lender.file}.next`, JSON.stringify({ ...only, accounts: only.accounts.slice(1) }))
    renameSync(`${lender.file}.next`, lender.file)
    expect(borrower.keystore.list().map((account) => account.id)).toEqual([lender.ids[1]])
  })
})

describe('a private session that was lent nothing', () => {
  it('reads no file and reveals no phrase, as before', async () => {
    const lender = await lenderWithTwo()
    const own = make({ privateSession: true, keyring: lender.keyring })
    expect(await own.keystore.open()).toBe('private')
    expect(own.keystore.list()).toEqual([])
    expect(await own.keystore.phraseOf(lender.ids[0] ?? '')).toEqual({ ok: false, reason: 'private-session' })
  })

  it('and a normal profile ignores a lent file it is given', async () => {
    const lender = await lenderWithTwo()
    const normal = make({ borrowedFrom: lender.file })
    expect(await normal.keystore.open()).toBe('first-start')
    expect(normal.keystore.list()).toEqual([])
    expect(await normal.keystore.phraseOf(lender.ids[0] ?? '')).toEqual({ ok: false, reason: 'unknown-account' })
  })

  it('has a keyring the test can share', () => {
    expect(fakeKeyring().available).toBe(true)
  })
})
