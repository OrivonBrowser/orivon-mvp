import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { ASIDE_PREFIX, KEYSTORE_FILE, MAX_ACCOUNTS } from '../keystore.js'
import { PHRASE_24, PHRASE_A, PHRASE_B, fakeKeyring, keystoreText, make, profileDir, sealedBytes, walletFiles } from './keystore-support.js'

const file = (walletDir: string): { version: number, accounts: Array<Record<string, unknown>> } =>
  JSON.parse(keystoreText(walletDir)) as { version: number, accounts: Array<Record<string, unknown>> }
const asides = (walletDir: string): string[] => walletFiles(walletDir).filter((name) => name.startsWith(ASIDE_PREFIX))

describe('creating an account', () => {
  it('seals a new twelve-word phrase with the keyring and writes nothing readable of it', async () => {
    const { keystore, keyring, walletDir } = make()
    expect(await keystore.open()).toBe('first-start')
    const made = await keystore.create({ label: 'Main account' })
    expect(made).toMatchObject({ ok: true, account: { label: 'Main account', words: 12, backedUp: false, locked: false, persisted: true } })

    const stored = file(walletDir)
    expect(stored.version).toBe(1)
    expect(stored.accounts).toHaveLength(1)
    expect(Object.keys(stored.accounts[0] ?? {}).sort()).toEqual(['backedUp', 'createdAt', 'id', 'label', 'sealed', 'words'])
    const phrase = keyring.encrypted[0] ?? ''
    expect(phrase.split(' ')).toHaveLength(12)
    expect(keystoreText(walletDir)).not.toContain(phrase)
    expect(keystoreText(walletDir)).not.toContain(phrase.split(' ').slice(0, 2).join(' '))
    expect(keyring.encrypted).toEqual([phrase])
  })

  it('makes twenty-four words when asked, and reads either back after a restart', async () => {
    const first = make()
    const long = await first.keystore.create({ label: 'Long', bits: 256 })
    const short = await first.keystore.create({ label: 'Short' })
    expect(long.ok && long.account.words).toBe(24)
    expect(short.ok && short.account.words).toBe(12)

    const again = make({ dir: first.dir, keyring: first.keyring })
    expect(await again.keystore.open()).toBe('existing')
    expect(again.keystore.list().map((account) => [account.label, account.words])).toEqual([['Long', 24], ['Short', 12]])
    const id = again.keystore.list()[0]?.id ?? ''
    expect(await again.keystore.phraseOf(id)).toEqual({ ok: true, phrase: first.keyring.encrypted[0] })
  })

  it('keeps the file readable by its owner alone', async () => {
    const { keystore, walletDir } = make()
    await keystore.create({ label: 'Main account' })
    if (process.platform !== 'win32') {
      const { statSync } = await import('node:fs')
      expect(statSync(join(walletDir, KEYSTORE_FILE)).mode & 0o077).toBe(0)
      expect(statSync(walletDir).mode & 0o077).toBe(0)
    }
  })

  it.each([
    ['basic_text', 'basic_text'],
    ['an unknown backend', 'unknown']
  ])('refuses on %s and writes nothing', async (_name, backend) => {
    const { keystore, walletDir, keyring } = make({ keyring: fakeKeyring(backend) })
    expect(await keystore.create({ label: 'Main account' })).toEqual({ ok: false, reason: 'no-keyring' })
    expect(existsSync(walletDir)).toBe(false)
    expect(keyring.encrypted).toEqual([])
    expect(keystore.list()).toEqual([])
  })

  it('refuses when the keyring says encryption is not available', async () => {
    const keyring = fakeKeyring()
    keyring.available = false
    const { keystore, walletDir } = make({ keyring })
    expect(await keystore.create({ label: 'Main account' })).toEqual({ ok: false, reason: 'no-keyring' })
    expect(existsSync(walletDir)).toBe(false)
  })

  it('asks the keyring again at every write, so a backend that changed stops the next one and leaves the file as it was', async () => {
    const { keystore, keyring, walletDir } = make()
    await keystore.create({ label: 'One' })
    const before = keystoreText(walletDir)
    keyring.backend = 'basic_text'
    expect(await keystore.create({ label: 'Two' })).toEqual({ ok: false, reason: 'no-keyring' })
    expect(keystoreText(walletDir)).toBe(before)
    expect(keystore.list()).toHaveLength(1)
  })

  it('refuses a label that is empty, long or holds control characters, and an account past the limit', async () => {
    const { keystore } = make()
    for (const label of ['', '   ', 'x'.repeat(101), 'bad\nname', 'nul\u0000']) {
      expect(await keystore.create({ label })).toEqual({ ok: false, reason: 'invalid-label' })
    }
    const full = make()
    for (let index = 0; index < MAX_ACCOUNTS; index++) {
      expect((await full.keystore.create({ label: `Account ${String(index)}` })).ok).toBe(true)
    }
    expect(await full.keystore.create({ label: 'One too many' })).toEqual({ ok: false, reason: 'too-many' })
    expect(full.keystore.list()).toHaveLength(MAX_ACCOUNTS)
  })

  it('reports a write the disk refused and holds no account it could not keep', async () => {
    const made = make()
    await made.keystore.open()
    writeFileSync(made.walletDir, 'a file where the folder should be')
    expect(await made.keystore.create({ label: 'Main account' })).toEqual({ ok: false, reason: 'not-saved' })
    expect(made.keystore.list()).toEqual([])
    expect(made.logged.some((line) => line.includes('could not be kept'))).toBe(true)
  })
})

describe('a keyring that fails while sealing', () => {
  it('reports the account as not saved and holds nothing', async () => {
    const made = make()
    made.keyring.encryptStringAsync = async () => { throw new Error('the keyring refused') }
    expect(await made.keystore.create({ label: 'Main account' })).toEqual({ ok: false, reason: 'not-saved' })
    expect(made.keystore.list()).toEqual([])
    expect(existsSync(made.walletDir)).toBe(false)
  })
})

describe('a private runtime', () => {
  it('refuses create, import and reveal alike, holds nothing and never touches the keyring or the disk', async () => {
    const { keystore, keyring, walletDir } = make({ privateSession: true })
    expect(await keystore.open()).toBe('private')
    expect(await keystore.create({ label: 'Main account' })).toEqual({ ok: false, reason: 'private-session' })
    expect(await keystore.importPhrase({ phrase: PHRASE_A, label: 'Imported' })).toEqual({ ok: false, reason: 'private-session' })
    expect(await keystore.importPhrase({ phrase: PHRASE_A, label: 'Imported', memoryOnly: true })).toEqual({ ok: false, reason: 'private-session' })
    expect(await keystore.phraseOf('a1')).toEqual({ ok: false, reason: 'private-session' })
    expect(keystore.list()).toEqual([])
    expect(await keystore.hasKeyring()).toBe(false)
    expect(keyring.encrypted).toEqual([])
    expect(existsSync(walletDir)).toBe(false)
  })

  it('does not read a keystore that is in the folder it was given', async () => {
    const made = make()
    await made.keystore.create({ label: 'Main account' })
    const private_ = make({ dir: made.dir, keyring: made.keyring, privateSession: true })
    expect(await private_.keystore.open()).toBe('private')
    expect(private_.keystore.list()).toEqual([])
  })
})

describe('importing a phrase', () => {
  it('stores the canonical phrase whatever the spelling it came in', async () => {
    const { keystore, keyring } = make()
    const spelled = `  ${PHRASE_A.toUpperCase().replace(/ /g, '   ')}\n`
    const result = await keystore.importPhrase({ phrase: spelled, label: 'Imported' })
    expect(result).toMatchObject({ ok: true, account: { words: 12, persisted: true } })
    expect(keyring.encrypted).toEqual([PHRASE_A])
  })

  it('accepts every size BIP-39 defines and refuses a phrase with a wrong word or checksum', async () => {
    const { keystore } = make()
    expect((await keystore.importPhrase({ phrase: PHRASE_24, label: 'Long' })).ok).toBe(true)
    expect(await keystore.importPhrase({ phrase: PHRASE_A.replace('about', 'abandon'), label: 'Bad' })).toEqual({ ok: false, reason: 'invalid-phrase' })
    expect(await keystore.importPhrase({ phrase: 'abandon abandon', label: 'Short' })).toEqual({ ok: false, reason: 'invalid-phrase' })
    expect(await keystore.importPhrase({ phrase: 'x'.repeat(5000), label: 'Huge' })).toEqual({ ok: false, reason: 'invalid-phrase' })
    expect(keystore.list()).toHaveLength(1)
  })

  it('with no keyring keeps the account in memory only, writes nothing, and says so', async () => {
    const { keystore, dir, walletDir, keyring } = make({ keyring: fakeKeyring('basic_text') })
    const result = await keystore.importPhrase({ phrase: PHRASE_A, label: 'Imported' })
    expect(result).toMatchObject({ ok: true, account: { label: 'Imported', persisted: false } })
    expect(existsSync(walletDir)).toBe(false)
    expect(keyring.encrypted).toEqual([])
    const id = keystore.list()[0]?.id ?? ''
    expect(await keystore.phraseOf(id)).toEqual({ ok: true, phrase: PHRASE_A })
    const next = make({ dir, keyring })
    await next.keystore.open()
    expect(next.keystore.list()).toEqual([])
  })

  it('with a keyring and memoryOnly set keeps it in memory too', async () => {
    const { keystore, walletDir } = make()
    const result = await keystore.importPhrase({ phrase: PHRASE_B, label: 'Test account', memoryOnly: true })
    expect(result).toMatchObject({ ok: true, account: { persisted: false } })
    expect(existsSync(walletDir)).toBe(false)
  })

  it('keeps a memory-only account out of the file the next persisted write makes', async () => {
    const { keystore, walletDir } = make()
    await keystore.importPhrase({ phrase: PHRASE_B, label: 'Memory', memoryOnly: true })
    await keystore.create({ label: 'Kept' })
    expect(file(walletDir).accounts.map((account) => account['label'])).toEqual(['Kept'])
    expect(keystore.list().map((account) => account.label)).toEqual(['Memory', 'Kept'])
  })
})

describe('a file the keystore cannot use', () => {
  it.each([
    ['is not JSON', 'not json {'],
    ['is another version', JSON.stringify({ version: 2, accounts: [] })],
    ['has no accounts list', JSON.stringify({ version: 1 })],
    ['holds an account with a missing field', JSON.stringify({ version: 1, accounts: [{ id: 'x', label: 'y' }] })],
    ['holds an account with a bad size', JSON.stringify({ version: 1, accounts: [{ id: 'x', label: 'y', createdAt: 1, words: 13, backedUp: false, sealed: 'AA==' }] })],
    ['is an array', '[]']
  ])('moves a file that %s aside under a name of its own, and does not call that a first start', async (_name, text) => {
    const made = make()
    mkdirSync(made.walletDir, { recursive: true })
    writeFileSync(join(made.walletDir, KEYSTORE_FILE), text)

    expect(await made.keystore.open()).toBe('set-aside')
    expect(existsSync(join(made.walletDir, KEYSTORE_FILE))).toBe(false)
    const [aside] = asides(made.walletDir)
    expect(aside).toBeDefined()
    expect(readFileSync(join(made.walletDir, aside ?? ''), 'utf8')).toBe(text)
    expect(made.keystore.list()).toEqual([])

    const later = make({ dir: made.dir, keyring: made.keyring })
    expect(await later.keystore.open()).toBe('set-aside')
  })

  it('never overwrites an earlier set-aside copy: a second unreadable file gets a name of its own', async () => {
    const made = make()
    mkdirSync(made.walletDir, { recursive: true })
    writeFileSync(join(made.walletDir, KEYSTORE_FILE), 'first')
    await made.keystore.open()
    writeFileSync(join(made.walletDir, KEYSTORE_FILE), 'second')
    const again = make({ dir: made.dir, keyring: made.keyring })
    await again.keystore.open()
    const names = asides(made.walletDir)
    expect(names).toHaveLength(2)
    expect(names.map((name) => readFileSync(join(made.walletDir, name), 'utf8')).sort()).toEqual(['first', 'second'])
  })

  it('lets the person create a new account afterwards, beside the copy', async () => {
    const made = make()
    mkdirSync(made.walletDir, { recursive: true })
    writeFileSync(join(made.walletDir, KEYSTORE_FILE), 'garbage')
    await made.keystore.open()
    expect((await made.keystore.create({ label: 'Fresh' })).ok).toBe(true)
    expect(file(made.walletDir).accounts).toHaveLength(1)
    expect(asides(made.walletDir)).toHaveLength(1)
  })

  it('leaves a file it cannot read where it is, refuses to write over it, and still takes an import in memory', async () => {
    const made = make()
    mkdirSync(join(made.walletDir, KEYSTORE_FILE), { recursive: true })
    expect(await made.keystore.open()).toBe('unreadable')
    expect(await made.keystore.create({ label: 'Main account' })).toEqual({ ok: false, reason: 'unreadable-file' })
    expect(await made.keystore.importPhrase({ phrase: PHRASE_A, label: 'Imported' })).toMatchObject({ ok: true, account: { persisted: false } })
    expect(readdirSync(made.walletDir)).toEqual([KEYSTORE_FILE])
  })

  it('treats a file far past any real size as unusable', async () => {
    const made = make()
    mkdirSync(made.walletDir, { recursive: true })
    writeFileSync(join(made.walletDir, KEYSTORE_FILE), ' '.repeat(2 * 1024 * 1024))
    expect(await made.keystore.open()).toBe('set-aside')
  })
})

describe('a keystore that is there', () => {
  it('with no accounts is not a first start', async () => {
    const made = make()
    mkdirSync(made.walletDir, { recursive: true })
    writeFileSync(join(made.walletDir, KEYSTORE_FILE), JSON.stringify({ version: 1, accounts: [] }))
    expect(await made.keystore.open()).toBe('existing')
    expect(made.keystore.list()).toEqual([])
  })

  it('is listed without opening a single seal', async () => {
    const first = make()
    await first.keystore.create({ label: 'Main account' })
    const decrypt = vi.spyOn(first.keyring, 'decryptStringAsync')
    const again = make({ dir: first.dir, keyring: first.keyring })
    await again.keystore.open()
    expect(again.keystore.list()).toHaveLength(1)
    expect(decrypt).not.toHaveBeenCalled()
  })

  it('marks an account locked when the keyring will not open it, leaves the file alone, and unmarks it when the keyring answers again', async () => {
    const first = make()
    await first.keystore.create({ label: 'Main account' })
    const before = keystoreText(first.walletDir)

    const again = make({ dir: first.dir, keyring: first.keyring })
    const changes: number[] = []
    again.keystore.onChange(() => { changes.push(1) })
    await again.keystore.open()
    const id = again.keystore.list()[0]?.id ?? ''
    first.keyring.locked = true
    expect(await again.keystore.phraseOf(id)).toEqual({ ok: false, reason: 'locked' })
    expect(again.keystore.list()[0]).toMatchObject({ locked: true, persisted: true })
    expect(changes.length).toBeGreaterThan(0)
    expect(keystoreText(first.walletDir)).toBe(before)
    expect(asides(first.walletDir)).toEqual([])

    const third = make({ dir: first.dir, keyring: first.keyring })
    expect(await third.keystore.open()).toBe('existing')

    first.keyring.locked = false
    expect((await again.keystore.phraseOf(id)).ok).toBe(true)
    expect(again.keystore.list()[0]?.locked).toBe(false)
  })

  it('reports an account that decrypts to something that is not a phrase as locked, and keeps its bytes', async () => {
    const first = make()
    await first.keystore.create({ label: 'Main account' })
    const stored = file(first.walletDir)
    const account = stored.accounts[0] as Record<string, unknown>
    account['sealed'] = sealedBytes('not a phrase')
    writeFileSync(join(first.walletDir, KEYSTORE_FILE), JSON.stringify(stored))
    const again = make({ dir: first.dir, keyring: first.keyring })
    await again.keystore.open()
    expect(await again.keystore.phraseOf(String(account['id']))).toEqual({ ok: false, reason: 'locked' })
    expect(JSON.parse(keystoreText(first.walletDir))).toEqual(stored)
  })

  it('says unknown-account for an id it does not hold', async () => {
    const { keystore } = make()
    expect(await keystore.phraseOf('nope')).toEqual({ ok: false, reason: 'unknown-account' })
  })

  it('re-seals an account the keyring says is under a rotated key, and the phrase still reads', async () => {
    const first = make()
    await first.keystore.create({ label: 'Main account' })
    const id = first.keystore.list()[0]?.id ?? ''
    const sealedBefore = file(first.walletDir).accounts[0]?.['sealed']
    first.keyring.rotated = true
    const phrase = await first.keystore.phraseOf(id)
    expect(phrase.ok).toBe(true)
    expect(first.keyring.encrypted).toHaveLength(2)
    expect(file(first.walletDir).accounts).toHaveLength(1)
    expect(file(first.walletDir).accounts[0]?.['sealed']).not.toBe(sealedBefore)
    expect(first.logged).toEqual([])
    first.keyring.rotated = false
    expect(await first.keystore.phraseOf(id)).toEqual({ ok: true, phrase: first.keyring.encrypted[0] })
  })
})

describe('the one writer', () => {
  it('keeps every account of a create, an import and a re-seal started in one tick', async () => {
    const first = make()
    await first.keystore.create({ label: 'First' })
    const firstId = first.keystore.list()[0]?.id ?? ''
    const sealedFirst = file(first.walletDir).accounts[0]?.['sealed']
    first.keyring.rotated = true

    const [created, imported, read] = await Promise.all([
      first.keystore.create({ label: 'Second' }),
      first.keystore.importPhrase({ phrase: PHRASE_A, label: 'Third' }),
      first.keystore.phraseOf(firstId)
    ])
    expect(created.ok && imported.ok && read.ok).toBe(true)
    expect(file(first.walletDir).accounts.map((account) => account['label'])).toEqual(['First', 'Second', 'Third'])
    expect(file(first.walletDir).accounts[0]?.['sealed']).not.toBe(sealedFirst)

    const again = make({ dir: first.dir, keyring: first.keyring })
    await again.keystore.open()
    expect(again.keystore.list().map((account) => account.label)).toEqual(['First', 'Second', 'Third'])
    const phrases = await Promise.all(again.keystore.list().map(async (account) => await again.keystore.phraseOf(account.id)))
    expect(phrases.every((each) => each.ok)).toBe(true)
  })

  it('copies the sealed bytes of the other accounts verbatim and seals only the new one', async () => {
    const made = make()
    await made.keystore.create({ label: 'First' })
    const sealed = file(made.walletDir).accounts[0]?.['sealed']
    made.keyring.encrypted.length = 0
    await made.keystore.importPhrase({ phrase: PHRASE_B, label: 'Second' })
    expect(file(made.walletDir).accounts[0]?.['sealed']).toBe(sealed)
    expect(made.keyring.encrypted).toEqual([PHRASE_B])
  })

  it('runs two creates started together one after the other, with two ids', async () => {
    const made = make()
    const [one, two] = await Promise.all([made.keystore.create({ label: 'One' }), made.keystore.create({ label: 'Two' })])
    expect(one.ok && two.ok).toBe(true)
    expect(new Set(file(made.walletDir).accounts.map((account) => account['id'])).size).toBe(2)
  })

  it('does not stop the queue when one write fails: the next still runs', async () => {
    const made = make()
    await made.keystore.open()
    writeFileSync(made.walletDir, 'blocked')
    const [failed, other] = await Promise.all([made.keystore.create({ label: 'Blocked' }), made.keystore.importPhrase({ phrase: PHRASE_A, label: 'Memory', memoryOnly: true })])
    expect(failed).toEqual({ ok: false, reason: 'not-saved' })
    expect(other.ok).toBe(true)
    rmSync(made.walletDir)
    expect((await made.keystore.create({ label: 'Now it works' })).ok).toBe(true)
  })

  it('skips a re-seal for an account that was removed or a keyring that is gone, without writing', async () => {
    const made = make()
    await made.keystore.create({ label: 'Main account' })
    const id = made.keystore.list()[0]?.id ?? ''
    const before = keystoreText(made.walletDir)
    made.keyring.rotated = true
    const read = made.keystore.phraseOf(id)
    made.keyring.backend = 'basic_text'
    expect((await read).ok).toBe(true)
    expect(keystoreText(made.walletDir)).toBe(before)
  })
})

describe('where the folder is', () => {
  it('is made on the first write, below a profile folder that exists', async () => {
    const dir = profileDir()
    const made = make({ dir })
    expect(existsSync(join(dir, 'wallet'))).toBe(false)
    await made.keystore.open()
    expect(existsSync(join(dir, 'wallet'))).toBe(false)
    await made.keystore.create({ label: 'Main account' })
    expect(walletFiles(join(dir, 'wallet'))).toEqual([KEYSTORE_FILE])
  })
})
