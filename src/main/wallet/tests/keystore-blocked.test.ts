import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ASIDE_PREFIX, KEYSTORE_FILE } from '../keystore.js'
import { asideCopies, hasAside } from '../keystore-aside.js'
import { PHRASE_A, make, walletFiles } from './keystore-support.js'

/** Whether this process can be refused a read of its own file: not on Windows, and not as root. */
const canRefuseAccess = process.platform !== 'win32' && process.getuid?.() !== 0
const asides = (walletDir: string): string[] => walletFiles(walletDir).filter((name) => name.startsWith(ASIDE_PREFIX))
const NEWER = JSON.stringify({ version: 2, accounts: [{ id: 'x', label: 'Newer', words: 12, sealed: 'AAAA', kdf: 'v2' }] })

/** A profile whose keystore file holds `text`. */
function profileWith (text: string, options: Parameters<typeof make>[0] = {}): ReturnType<typeof make> {
  const made = make(options)
  mkdirSync(made.walletDir, { recursive: true })
  writeFileSync(join(made.walletDir, KEYSTORE_FILE), text)
  return made
}

describe('a keystore file this build cannot use as a whole', () => {
  it.each([
    ['is not JSON', 'not json {'],
    ['is another version', NEWER],
    ['holds no list of accounts', JSON.stringify({ version: 1, accounts: {} })],
    ['is an array', '[]'],
    ['is past what a start reads', ' '.repeat(2 * 1024 * 1024)]
  ])('is copied beside itself and left as it is when it %s: nothing is created or imported over it', async (_name, text) => {
    const made = profileWith(text)
    expect(await made.keystore.open()).toBe('unreadable')
    expect(readFileSync(join(made.walletDir, KEYSTORE_FILE), 'utf8')).toBe(text)
    const [copy] = asides(made.walletDir)
    expect(readFileSync(join(made.walletDir, copy ?? ''), 'utf8')).toBe(text)
    expect(made.keystore.blocked()).toEqual({ cause: 'form', copy })
    expect(made.keystore.list()).toEqual([])
    expect(await made.keystore.create({ label: 'Fresh' })).toEqual({ ok: false, reason: 'unreadable-file' })
    expect(await made.keystore.importPhrase({ phrase: PHRASE_A, label: 'Imported' })).toEqual({ ok: false, reason: 'unreadable-file' })
    expect(readFileSync(join(made.walletDir, KEYSTORE_FILE), 'utf8')).toBe(text)
    expect(asides(made.walletDir)).toHaveLength(1)
    expect(made.keyring.encrypted).toEqual([])
  })

  it('is copied once, however many starts find it, and the copy is told to the report without the file\'s text', async () => {
    const notes: Array<{ summary: string, code: string, detail: string }> = []
    const made = profileWith(NEWER, { noteProblem: (problem) => { notes.push(problem) } })
    await made.keystore.open()
    for (let start = 0; start < 2; start += 1) await make({ dir: made.dir, keyring: made.keyring }).keystore.open()
    expect(asides(made.walletDir)).toHaveLength(1)
    expect(notes.map((note) => note.code)).toEqual(['accounts-unreadable'])
    expect(`${notes[0]?.summary ?? ''}${notes[0]?.detail ?? ''}`).not.toMatch(/Newer|kdf|AAAA/)
  })

  it('is not made an account over by a first start, and a file that cannot be read at all has no way to be set aside', async () => {
    const made = make()
    mkdirSync(join(made.walletDir, KEYSTORE_FILE), { recursive: true })
    expect(await made.keystore.open()).toBe('unreadable')
    expect(made.keystore.blocked()).toEqual({ cause: 'read' })
    expect(await made.keystore.create({ label: 'One' })).toEqual({ ok: false, reason: 'unreadable-file' })
    expect(await made.keystore.importPhrase({ phrase: PHRASE_A, label: 'Imported' })).toEqual({ ok: false, reason: 'unreadable-file' })
    expect(await made.keystore.startAgain()).toEqual({ ok: false, reason: 'not-blocked' })
    expect(walletFiles(made.walletDir)).toEqual([KEYSTORE_FILE])
  })

  it('still takes an account that is asked to live in memory, which writes nothing', async () => {
    const made = profileWith(NEWER)
    const imported = await made.keystore.importPhrase({ phrase: PHRASE_A, label: 'Test', memoryOnly: true })
    expect(imported).toMatchObject({ ok: true, account: { persisted: false } })
    expect(readFileSync(join(made.walletDir, KEYSTORE_FILE), 'utf8')).toBe(NEWER)
  })
})

describe('a keystore file that cannot be copied', () => {
  const noteInto = (notes: Array<{ summary: string, code: string, detail: string }>) => ({ noteProblem: (problem: { summary: string, code: string, detail: string }) => { notes.push(problem) } })
  const unusedCopies = (walletDir: string): void => {
    mkdirSync(walletDir, { recursive: true })
    for (let n = 0; n < 64; n += 1) writeFileSync(join(walletDir, `${ASIDE_PREFIX}used-${String(n)}`), `other bytes ${String(n)}`)
  }

  it('says in the report that no copy was kept when the file is past the size a copy is made up to', async () => {
    const notes: Array<{ summary: string, code: string, detail: string }> = []
    const made = profileWith(' '.repeat(9 * 1024 * 1024), noteInto(notes))
    expect(await made.keystore.open()).toBe('unreadable')
    expect(made.keystore.blocked()).toEqual({ cause: 'form' })
    expect(asides(made.walletDir)).toEqual([])
    expect(notes.map((note) => note.code)).toEqual(['accounts-unreadable'])
    expect(notes[0]?.summary).not.toMatch(/copy was kept/)
    expect(notes[0]?.summary).toMatch(/no copy of it could be kept/)
    expect(notes[0]?.summary.length).toBeLessThanOrEqual(200)
  })

  it('says in the report that no copy was kept when the copies beside it are used up, and says a copy was kept when one was', async () => {
    const notes: Array<{ summary: string, code: string, detail: string }> = []
    const made = make(noteInto(notes))
    unusedCopies(made.walletDir)
    writeFileSync(join(made.walletDir, KEYSTORE_FILE), NEWER)
    await made.keystore.open()
    expect(made.keystore.blocked()).toEqual({ cause: 'form' })
    expect(notes[0]?.summary).not.toMatch(/copy was kept/)
    const kept: Array<{ summary: string, code: string, detail: string }> = []
    await profileWith(NEWER, noteInto(kept)).keystore.open()
    expect(kept[0]?.summary).toMatch(/a copy was kept beside it/)
  })

  it('can still be set aside by the person, under a name of its own, and then takes an account', async () => {
    const made = profileWith(' '.repeat(9 * 1024 * 1024))
    await made.keystore.open()
    const moved = await made.keystore.startAgain()
    expect(moved.ok).toBe(true)
    expect(existsSync(join(made.walletDir, KEYSTORE_FILE))).toBe(false)
    expect(asides(made.walletDir)).toHaveLength(1)
    expect((await made.keystore.create({ label: 'Fresh' })).ok).toBe(true)
  })

  it.skipIf(!canRefuseAccess)('can be set aside by the person when the file past the size a start reads cannot be read at all', async () => {
    const text = ' '.repeat(2 * 1024 * 1024)
    const made = profileWith(text)
    const path = join(made.walletDir, KEYSTORE_FILE)
    chmodSync(path, 0o000)
    try {
      expect(await made.keystore.open()).toBe('unreadable')
      expect(made.keystore.blocked()).toEqual({ cause: 'form' })
      expect(asides(made.walletDir)).toEqual([])
      const moved = await made.keystore.startAgain()
      expect(moved.ok).toBe(true)
      expect(existsSync(path)).toBe(false)
      const [kept] = asides(made.walletDir)
      expect(kept).toBeDefined()
      chmodSync(join(made.walletDir, kept ?? ''), 0o600)
      expect(readFileSync(join(made.walletDir, kept ?? ''), 'utf8')).toBe(text)
    } finally {
      if (existsSync(path)) chmodSync(path, 0o600)
    }
  })
})

describe('setting a keystore aside to start again', () => {
  it('moves the file onto its copy, keeps that copy, and then takes a new account beside it', async () => {
    const made = profileWith(NEWER)
    await made.keystore.open()
    const copy = made.keystore.blocked()?.copy ?? ''
    let told = 0
    made.keystore.onChange(() => { told += 1 })
    expect(await made.keystore.startAgain()).toEqual({ ok: true, copy })
    expect(told).toBe(1)
    expect(existsSync(join(made.walletDir, KEYSTORE_FILE))).toBe(false)
    expect(readFileSync(join(made.walletDir, copy), 'utf8')).toBe(NEWER)
    expect(asides(made.walletDir)).toEqual([copy])
    expect(made.keystore.blocked()).toBeUndefined()
    expect(made.keystore.asides()).toEqual([copy])
    expect((await made.keystore.create({ label: 'Fresh' })).ok).toBe(true)
    expect(JSON.parse(readFileSync(join(made.walletDir, KEYSTORE_FILE), 'utf8'))).toMatchObject({ version: 1 })
    expect(readFileSync(join(made.walletDir, copy), 'utf8')).toBe(NEWER)
    const later = make({ dir: made.dir, keyring: made.keyring })
    expect(await later.keystore.open()).toBe('existing')
  })

  it('keeps the file under a name of its own when it is no longer the one that was copied', async () => {
    const made = profileWith(NEWER)
    await made.keystore.open()
    const copy = made.keystore.blocked()?.copy ?? ''
    writeFileSync(join(made.walletDir, KEYSTORE_FILE), 'edited since')
    const result = await made.keystore.startAgain()
    expect(result.ok).toBe(true)
    expect(asides(made.walletDir)).toHaveLength(2)
    expect(readFileSync(join(made.walletDir, copy), 'utf8')).toBe(NEWER)
    expect(asides(made.walletDir).map((name) => readFileSync(join(made.walletDir, name), 'utf8')).sort()).toEqual(['edited since', NEWER].sort())
  })

  it('moves nothing when the file was mended meanwhile, and lists its accounts instead', async () => {
    const ok = make()
    await ok.keystore.create({ label: 'Mended' })
    const good = readFileSync(join(ok.walletDir, KEYSTORE_FILE), 'utf8')
    const made = profileWith(NEWER, { keyring: ok.keyring })
    await made.keystore.open()
    writeFileSync(join(made.walletDir, KEYSTORE_FILE), good)
    expect(await made.keystore.startAgain()).toEqual({ ok: false, reason: 'not-blocked' })
    expect(readFileSync(join(made.walletDir, KEYSTORE_FILE), 'utf8')).toBe(good)
    expect(made.keystore.blocked()).toBeUndefined()
    expect(made.keystore.list().map((account) => account.label)).toEqual(['Mended'])
  })

  it('keeps the file under a name of its own when the copy that was made of it has been removed', async () => {
    const made = profileWith(NEWER)
    await made.keystore.open()
    const copy = made.keystore.blocked()?.copy ?? ''
    rmSync(join(made.walletDir, copy))
    const result = await made.keystore.startAgain()
    expect(result.ok).toBe(true)
    expect(existsSync(join(made.walletDir, KEYSTORE_FILE))).toBe(false)
    expect(asides(made.walletDir).map((name) => readFileSync(join(made.walletDir, name), 'utf8'))).toEqual([NEWER])
    expect(made.keystore.blocked()).toBeUndefined()
    expect((await made.keystore.create({ label: 'Fresh' })).ok).toBe(true)
  })

  it('no longer blocks when the file was moved out by hand, and keeps its copy', async () => {
    const made = profileWith(NEWER)
    await made.keystore.open()
    const copy = made.keystore.blocked()?.copy ?? ''
    rmSync(join(made.walletDir, KEYSTORE_FILE))
    let told = 0
    made.keystore.onChange(() => { told += 1 })
    expect(await made.keystore.startAgain()).toEqual({ ok: false, reason: 'not-blocked' })
    expect(told).toBe(1)
    expect(made.keystore.blocked()).toBeUndefined()
    expect(asides(made.walletDir)).toEqual([copy])
    expect((await made.keystore.create({ label: 'Fresh' })).ok).toBe(true)
    expect(readFileSync(join(made.walletDir, copy), 'utf8')).toBe(NEWER)
  })

  it('keeps the accounts imported into memory while the file was blocked when it is mended', async () => {
    const ok = make()
    await ok.keystore.create({ label: 'Mended' })
    const good = readFileSync(join(ok.walletDir, KEYSTORE_FILE), 'utf8')
    const made = profileWith(NEWER, { keyring: ok.keyring })
    await made.keystore.open()
    const memory = await made.keystore.importPhrase({ phrase: PHRASE_A, label: 'In memory', memoryOnly: true })
    expect(memory.ok).toBe(true)
    writeFileSync(join(made.walletDir, KEYSTORE_FILE), good)
    expect(await made.keystore.startAgain()).toEqual({ ok: false, reason: 'not-blocked' })
    expect(made.keystore.list().map((account) => [account.label, account.persisted])).toEqual([['Mended', true], ['In memory', false]])
    expect(made.keystore.list()).toHaveLength(2)
  })

  it('keeps the accounts imported into memory while the file was blocked when it is moved out by hand', async () => {
    const made = profileWith(NEWER)
    await made.keystore.open()
    await made.keystore.importPhrase({ phrase: PHRASE_A, label: 'In memory', memoryOnly: true })
    rmSync(join(made.walletDir, KEYSTORE_FILE))
    await made.keystore.startAgain()
    expect(made.keystore.list().map((account) => account.label)).toEqual(['In memory'])
  })

  it('is refused for a keystore that is not blocked, and in a private window', async () => {
    const plain = make()
    await plain.keystore.create({ label: 'One' })
    expect(await plain.keystore.startAgain()).toEqual({ ok: false, reason: 'not-blocked' })
    expect(await make({ privateSession: true }).keystore.startAgain()).toEqual({ ok: false, reason: 'not-blocked' })
    expect(asides(plain.walletDir)).toEqual([])
  })
})

describe('the copies of a keystore that are listed', () => {
  it('are the finished ones: a copy a stop cut short is neither listed nor a reason this is no first start', () => {
    const made = make()
    mkdirSync(made.walletDir, { recursive: true })
    writeFileSync(join(made.walletDir, `${ASIDE_PREFIX}1000-ab12cd34.partial`), 'cut')
    expect(asideCopies(made.walletDir)).toEqual([])
    expect(hasAside(made.walletDir)).toBe(false)

    writeFileSync(join(made.walletDir, `${ASIDE_PREFIX}1000-ab12cd34`), 'a copy')

    expect(asideCopies(made.walletDir)).toEqual([`${ASIDE_PREFIX}1000-ab12cd34`])
    expect(hasAside(made.walletDir)).toBe(true)
  })
})
