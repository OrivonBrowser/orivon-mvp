import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PHRASE_A, PHRASE_B, fakeKeyring, make, profileDir } from './keystore-support.js'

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
