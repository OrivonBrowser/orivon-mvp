import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { MAIN_ACCOUNT_LABEL, createFirstLaunch } from '../first-launch-account.js'
import { ASIDE_PREFIX, KEYSTORE_FILE } from '../keystore.js'
import { PHRASE_A, fakeKeyring, make, walletFiles } from './keystore-support.js'

const quiet = (): void => {}

describe('the first start of a profile', () => {
  it('creates a Main account of twelve words, silently, and says it did', async () => {
    const { keystore, walletDir } = make()
    const first = createFirstLaunch({ keystore, privateSession: false, log: quiet })
    const outcome = await first.run()
    expect(outcome.kind).toBe('created')
    expect(keystore.list()).toHaveLength(1)
    expect(keystore.list()[0]).toMatchObject({ label: MAIN_ACCOUNT_LABEL, words: 12, backedUp: false, persisted: true })
    expect(outcome.kind === 'created' && outcome.id).toBe(keystore.list()[0]?.id)
    expect(walletFiles(walletDir)).toEqual([KEYSTORE_FILE])
    expect(first.outcome()).toBe(outcome)
  })

  it('creates it exactly once however many windows ask at the same time', async () => {
    const { keystore, keyring } = make()
    const first = createFirstLaunch({ keystore, privateSession: false, log: quiet })
    const outcomes = await Promise.all([first.run(), first.run(), first.run()])
    expect(new Set(outcomes).size).toBe(1)
    expect(keystore.list()).toHaveLength(1)
    expect(keyring.encrypted).toHaveLength(1)
  })

  it('does not create a second account on the next start, and leaves the first as it was', async () => {
    const made = make()
    const id = await (async () => {
      const outcome = await createFirstLaunch({ keystore: made.keystore, privateSession: false, log: quiet }).run()
      return outcome.kind === 'created' ? outcome.id : ''
    })()

    const again = make({ dir: made.dir, keyring: made.keyring })
    const outcome = await createFirstLaunch({ keystore: again.keystore, privateSession: false, log: quiet }).run()
    expect(outcome).toEqual({ kind: 'existing', opening: 'existing', keyring: true })
    expect(again.keystore.list().map((account) => account.id)).toEqual([id])
    expect(made.keyring.encrypted).toHaveLength(1)
  })

  it('with no real keyring creates nothing, touches no folder, and says the computer needs setup', async () => {
    for (const backend of ['basic_text', 'unknown']) {
      const { keystore, walletDir, keyring } = make({ keyring: fakeKeyring(backend) })
      const outcome = await createFirstLaunch({ keystore, privateSession: false, log: quiet }).run()
      expect(outcome).toEqual({ kind: 'needs-setup', reason: 'no-keyring' })
      expect(existsSync(walletDir)).toBe(false)
      expect(keyring.encrypted).toEqual([])
      expect(keystore.list()).toEqual([])
    }
  })

  it('with a disk that refuses the write says so rather than that there is no keyring', async () => {
    const made = make()
    await made.keystore.open()
    writeFileSync(made.walletDir, 'blocked')
    expect(await createFirstLaunch({ keystore: made.keystore, privateSession: false, log: quiet }).run()).toEqual({ kind: 'needs-setup', reason: 'not-saved' })
  })
})

describe('a profile that is not at its first start', () => {
  it('a keystore the person emptied is not a first start: nothing is created', async () => {
    const { keystore, walletDir } = make()
    mkdirSync(walletDir, { recursive: true })
    writeFileSync(join(walletDir, KEYSTORE_FILE), JSON.stringify({ version: 1, accounts: [] }))
    expect(await createFirstLaunch({ keystore, privateSession: false, log: quiet }).run()).toEqual({ kind: 'existing', opening: 'existing', keyring: true })
    expect(keystore.list()).toEqual([])
  })

  it('a keystore this build cannot use is not a first start: nothing is created, and it is left as it is', async () => {
    const made = make()
    mkdirSync(made.walletDir, { recursive: true })
    writeFileSync(join(made.walletDir, KEYSTORE_FILE), 'garbage')
    expect(await createFirstLaunch({ keystore: made.keystore, privateSession: false, log: quiet }).run()).toEqual({ kind: 'existing', opening: 'unreadable', keyring: true })
    expect(walletFiles(made.walletDir).filter((name) => name.startsWith(ASIDE_PREFIX))).toHaveLength(1)
    expect(readFileSync(join(made.walletDir, KEYSTORE_FILE), 'utf8')).toBe('garbage')

    const later = make({ dir: made.dir, keyring: made.keyring })
    expect(await createFirstLaunch({ keystore: later.keystore, privateSession: false, log: quiet }).run()).toEqual({ kind: 'existing', opening: 'unreadable', keyring: true })
    expect(later.keystore.list()).toEqual([])
    expect(made.keyring.encrypted).toEqual([])
  })

  it('a keystore the person set aside is not a first start either, on that start or the ones after', async () => {
    const made = make()
    mkdirSync(made.walletDir, { recursive: true })
    writeFileSync(join(made.walletDir, KEYSTORE_FILE), 'garbage')
    await made.keystore.open()
    await made.keystore.startAgain()
    const later = make({ dir: made.dir, keyring: made.keyring })
    expect(await createFirstLaunch({ keystore: later.keystore, privateSession: false, log: quiet }).run()).toEqual({ kind: 'existing', opening: 'set-aside', keyring: true })
    expect(later.keystore.list()).toEqual([])
    expect(made.keyring.encrypted).toEqual([])
  })

  it('a locked keyring does not look like a first start: the account stays and is never replaced', async () => {
    const made = make()
    await createFirstLaunch({ keystore: made.keystore, privateSession: false, log: quiet }).run()
    const id = made.keystore.list()[0]?.id ?? ''
    made.keyring.locked = true
    made.keyring.backend = 'basic_text'

    const again = make({ dir: made.dir, keyring: made.keyring })
    expect(await createFirstLaunch({ keystore: again.keystore, privateSession: false, log: quiet }).run()).toEqual({ kind: 'existing', opening: 'existing', keyring: false })
    expect(await again.keystore.phraseOf(id)).toEqual({ ok: false, reason: 'locked' })
    expect(again.keystore.list()).toMatchObject([{ id, locked: true }])
    expect(walletFiles(made.walletDir)).toEqual([KEYSTORE_FILE])
  })
})

describe('a private runtime', () => {
  it('is decided before the test phrase and before the keystore is looked at', async () => {
    const { keystore, walletDir, keyring } = make({ privateSession: true })
    const testPhrase = vi.fn(() => PHRASE_A)
    const open = vi.spyOn(keystore, 'open')
    const first = createFirstLaunch({ keystore, privateSession: true, testPhrase, log: quiet })
    expect(await first.run()).toEqual({ kind: 'private' })
    expect(testPhrase).not.toHaveBeenCalled()
    expect(open).not.toHaveBeenCalled()
    expect(keystore.list()).toEqual([])
    expect(keyring.encrypted).toEqual([])
    expect(existsSync(walletDir)).toBe(false)
  })

  it('creates nothing even when the keyring is real and a profile folder is there', async () => {
    const made = make()
    const private_ = make({ dir: made.dir, keyring: made.keyring, privateSession: true })
    expect(await createFirstLaunch({ keystore: private_.keystore, privateSession: true, log: quiet }).run()).toEqual({ kind: 'private' })
    expect(existsSync(private_.walletDir)).toBe(false)
  })
})

describe('the account of a test build', () => {
  it('is an account in memory, made without the keyring, and never written', async () => {
    const { keystore, walletDir, keyring } = make({ keyring: fakeKeyring('basic_text') })
    const outcome = await createFirstLaunch({ keystore, privateSession: false, testPhrase: () => PHRASE_A, log: quiet }).run()
    expect(outcome).toEqual({ kind: 'test-account' })
    expect(keystore.list()).toMatchObject([{ label: MAIN_ACCOUNT_LABEL, persisted: false, words: 12 }])
    expect(await keystore.phraseOf(keystore.list()[0]?.id ?? '')).toEqual({ ok: true, phrase: PHRASE_A })
    expect(existsSync(walletDir)).toBe(false)
    expect(keyring.encrypted).toEqual([])
  })

  it('with a phrase that is not one falls back to the ordinary start', async () => {
    const { keystore } = make({ keyring: fakeKeyring('basic_text') })
    const outcome = await createFirstLaunch({ keystore, privateSession: false, testPhrase: () => 'not a phrase', log: quiet }).run()
    expect(outcome).toEqual({ kind: 'needs-setup', reason: 'no-keyring' })
  })

  it('reports a keyring that is gone from a profile that has a keystore, without opening a seal', async () => {
    const made = make()
    await createFirstLaunch({ keystore: made.keystore, privateSession: false, log: quiet }).run()
    made.keyring.backend = 'basic_text'
    const decrypts = made.keyring.encrypted.length
    const again = make({ dir: made.dir, keyring: made.keyring })
    expect(await createFirstLaunch({ keystore: again.keystore, privateSession: false, log: quiet }).run()).toEqual({ kind: 'existing', opening: 'existing', keyring: false })
    expect(again.keystore.list()).toMatchObject([{ locked: false, persisted: true }])
    expect(made.keyring.encrypted).toHaveLength(decrypts)
  })
})
