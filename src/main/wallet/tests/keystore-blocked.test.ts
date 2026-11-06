import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ASIDE_PREFIX, KEYSTORE_FILE } from '../keystore.js'
import { PHRASE_A, make, walletFiles } from './keystore-support.js'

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

  it('is refused for a keystore that is not blocked, and in a private window', async () => {
    const plain = make()
    await plain.keystore.create({ label: 'One' })
    expect(await plain.keystore.startAgain()).toEqual({ ok: false, reason: 'not-blocked' })
    expect(await make({ privateSession: true }).keystore.startAgain()).toEqual({ ok: false, reason: 'not-blocked' })
    expect(asides(plain.walletDir)).toEqual([])
  })
})
