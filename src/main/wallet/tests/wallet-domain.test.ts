import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { KEYSTORE_FILE } from '../keystore.js'
import type { InternalCaller, InternalDomain } from '../../pages/internal-ipc.js'
import type { QuestionResult, QuestionSpec } from '../../shell/question/question-spec.js'
import { PHRASE_A, PHRASE_B, fakeKeyring, make } from './keystore-support.js'
import type { Made } from './keystore-support.js'
import { createAccountKeyPins } from '../account-key-pins.js'
import { PHRASE_CLEAR_MS, REVEAL_WINDOW_MS, phraseClipboard, walletDomain } from '../wallet-domain.js'
import type { WalletHost } from '../wallet-domain.js'
import type { Served } from '../account-connections.js'

const PRESSED: QuestionResult = { response: 1, checkboxChecked: false, clicked: true }
const CANCELLED: QuestionResult = { response: 0, checkboxChecked: false }
const VAULT = { id: 'saved-passwords', name: 'Saved passwords (this computer)' }

const caller = (): InternalCaller => ({ page: 'wallet', contents: {} as never })

interface Rig {
  readonly made: Made
  readonly domain: InternalDomain
  readonly asked: QuestionSpec[]
  readonly copied: string[]
  readonly forgotten: Served[][]
  readonly locks: { count: number }
  readonly tab: InternalCaller
  /** What the next question is answered with. */
  answer: QuestionResult
  clock: number
  send: (command: unknown, from?: InternalCaller) => Promise<any>
}

async function rig (options: { privateSession?: boolean, allowed?: boolean, vault?: boolean, made?: Made, serving?: readonly Served[], sparedKeys?: number, keys?: WalletHost['keys'] } = {}): Promise<Rig> {
  const made = options.made ?? make({ privateSession: options.privateSession === true })
  const asked: QuestionSpec[] = []
  const copied: string[] = []
  const forgotten: Served[][] = []
  const locks = { count: 0 }
  const state = { answer: CANCELLED, clock: 1_000_000 }
  let ids = 0
  const host: WalletHost = {
    keystore: made.keystore,
    privateSession: options.privateSession === true,
    allowedInPrivate: () => options.allowed === true,
    vault: () => options.vault === false ? undefined : VAULT,
    clipboard: { copy: async (text) => { copied.push(text); return await Promise.resolve(true) } },
    ask: async (_caller, spec) => { asked.push(spec); return await Promise.resolve(state.answer) },
    serving: async () => await Promise.resolve(options.serving ?? []),
    forget: (served) => { forgotten.push([...served]) },
    lockSigner: () => { locks.count += 1 },
    now: () => state.clock,
    newId: () => `create-${String(++ids)}`,
    ...(options.sparedKeys === undefined ? {} : { sparedKeys: () => options.sparedKeys ?? 0 }),
    ...(options.keys === undefined ? {} : { keys: options.keys })
  }
  const domain = walletDomain(host)
  const tab = caller()
  const self: Rig = {
    made, domain, asked, copied, forgotten, locks, tab,
    get answer () { return state.answer },
    set answer (value: QuestionResult) { state.answer = value },
    get clock () { return state.clock },
    set clock (value: number) { state.clock = value },
    send: async (command, from = tab) => await domain.handle(command, from)
  }
  return self
}

const accountWith = async (rigged: Rig, phrase = PHRASE_A, label = 'Main account'): Promise<string> => {
  const made = await rigged.made.keystore.importPhrase({ phrase, label })
  if (!made.ok) throw new Error(made.reason)
  return made.account.id
}

afterEach(() => { vi.restoreAllMocks() })

describe('the domain', () => {
  it('belongs to the wallet page alone', async () => {
    expect((await rig()).domain.pages).toEqual(['wallet'])
  })

  it.each([undefined, null, 'list', 7, [], {}, { type: 'nope' }])('answers nothing to %j', async (command) => {
    const rigged = await rig()
    expect(await rigged.send(command)).toBeUndefined()
  })
})

describe('what the page learns of the accounts', () => {
  it('lists each recovery-phrase account without a seal or a phrase, then the saved-passwords card', async () => {
    const rigged = await rig()
    const id = await accountWith(rigged)
    const list = await rigged.send({ type: 'list' })
    expect(list.accounts).toEqual([
      { id, kind: 'phrase', name: 'Main account', type: 'Recovery phrase on this computer', createdAt: expect.any(Number), backedUp: false, locked: false, persisted: true },
      { id: VAULT.id, kind: 'vault', name: VAULT.name, type: 'Saved passwords', createdAt: 0, backedUp: true, locked: false, persisted: true }
    ])
    expect(JSON.stringify(list)).not.toContain('abandon')
    expect(JSON.stringify(list)).not.toContain('sealed')
  })

  it('says how many saved accounts the file keeps that this version does not use, and lists none of them', async () => {
    const made = make()
    const first = await made.keystore.create({ label: 'Main account' })
    if (!first.ok) throw new Error(first.reason)
    const file = join(made.walletDir, KEYSTORE_FILE)
    const stored = JSON.parse(readFileSync(file, 'utf8')) as { accounts: unknown[] }
    writeFileSync(file, JSON.stringify({ version: 1, accounts: [...stored.accounts, { id: 'future', words: 36, sealed: 'AAAA' }, { ...(stored.accounts[0] as object), label: 'Repeat' }] }))
    const rigged = await rig({ vault: false, made: make({ dir: made.dir, keyring: made.keyring }) })
    const list = await rigged.send({ type: 'list' })
    expect(list.accounts.map((row: { name: string }) => row.name)).toEqual(['Main account'])
    expect(list.unreadable).toBe(1)
    expect(await (await rig({ vault: false })).send({ type: 'list' })).toEqual({ accounts: [], unreadable: 0 })
  })

  it('says how many keys of Accounts that are not installed are kept for now, and nothing when none are', async () => {
    expect((await (await rig({ vault: false, sparedKeys: 2 })).send({ type: 'list' })).sparedKeys).toBe(2)
    expect(await (await rig({ vault: false, sparedKeys: 0 })).send({ type: 'list' })).toEqual({ accounts: [], unreadable: 0 })
    expect(await (await rig({ vault: false })).send({ type: 'list' })).toEqual({ accounts: [], unreadable: 0 })
  })

  it('answers a change the keystore refuses for its size in the words of the page', async () => {
    const rigged = await rig({ vault: false })
    vi.spyOn(rigged.made.keystore, 'importPhrase').mockResolvedValue({ ok: false, reason: 'too-large' })
    expect(await rigged.send({ type: 'import', words: PHRASE_B, label: 'Two' })).toEqual({ ok: false, reason: 'too-large' })
  })

  it('leaves the card out when the registry has no vault, and says whether a keyring is there', async () => {
    const rigged = await rig({ vault: false })
    expect((await rigged.send({ type: 'list' })).accounts).toEqual([])
    expect(await rigged.send({ type: 'context' })).toEqual({ isPrivate: false, available: true, keyring: true })
    const none = await rig({ vault: false, made: make({ keyring: fakeKeyring('basic_text') }) })
    expect(await none.send({ type: 'context' })).toEqual({ isPrivate: false, available: true, keyring: false })
  })
})

describe('showing a recovery phrase', () => {
  it('asks from main with a double press, and answers the words only once that question is pressed', async () => {
    const rigged = await rig()
    const id = await accountWith(rigged)
    rigged.answer = PRESSED
    const shown = await rigged.send({ type: 'reveal', id })
    expect(shown).toEqual({ ok: true, words: PHRASE_A.split(' '), hideMs: REVEAL_WINDOW_MS })
    expect(rigged.asked).toHaveLength(1)
    expect(rigged.asked[0]).toMatchObject({
      title: 'Show the recovery phrase of Main account?',
      message: 'Anyone who sees these words can take everything this account holds. Make sure nobody is watching your screen.',
      buttons: ['Cancel', 'Show phrase (press twice)'], cancelId: 0, doublePress: [1], warning: true
    })
  })

  it.each([
    ['Cancel', CANCELLED],
    ['an Escape or a closed tab', { response: 0, checkboxChecked: false }],
    ['an answer that is not a press', { response: 1, checkboxChecked: false }]
  ])('answers no word when the question ends with %s', async (_name, answer) => {
    const rigged = await rig()
    const id = await accountWith(rigged)
    rigged.answer = answer
    const reply = await rigged.send({ type: 'reveal', id })
    expect(reply).toEqual({ ok: false, reason: 'cancelled' })
    expect(JSON.stringify(reply)).not.toContain('abandon')
  })

  it('takes no confirm flag from the page: a request that says it was confirmed is asked just the same', async () => {
    const rigged = await rig()
    const id = await accountWith(rigged)
    const reply = await rigged.send({ type: 'reveal', id, confirm: true, confirmed: true, words: true })
    expect(rigged.asked).toHaveLength(1)
    expect(reply).toEqual({ ok: false, reason: 'cancelled' })
  })

  it('asks about one question at a time on a tab', async () => {
    const rigged = await rig()
    const id = await accountWith(rigged)
    let release: (result: QuestionResult) => void = () => {}
    let open = false
    const host: WalletHost = {
      keystore: rigged.made.keystore, privateSession: false, allowedInPrivate: () => false, vault: () => undefined,
      clipboard: { copy: async () => await Promise.resolve(true) }, serving: async () => await Promise.resolve([]), forget: () => {}, lockSigner: () => {},
      ask: async () => await new Promise<QuestionResult>((resolve) => { open = true; release = resolve })
    }
    const domain = walletDomain(host)
    const first = domain.handle({ type: 'reveal', id }, rigged.tab) as Promise<unknown>
    await vi.waitFor(() => { expect(open).toBe(true) })
    expect(await domain.handle({ type: 'reveal', id }, rigged.tab)).toEqual({ ok: false, reason: 'busy' })
    release(CANCELLED)
    expect(await first).toEqual({ ok: false, reason: 'cancelled' })
  })

  it.each([['an id the keystore does not hold', 'nope'], ['an id of the wrong kind', 7], ['no id', undefined], ['an id too long', 'x'.repeat(65)]])('refuses %s without asking', async (_name, id) => {
    const rigged = await rig()
    await accountWith(rigged)
    rigged.answer = PRESSED
    expect(await rigged.send({ type: 'reveal', id })).toEqual({ ok: false, reason: 'unknown-account' })
    expect(rigged.asked).toEqual([])
  })

  it('says locked when the keyring will not open the seal after the press', async () => {
    const rigged = await rig()
    const id = await accountWith(rigged)
    rigged.made.keyring.locked = true
    rigged.answer = PRESSED
    expect(await rigged.send({ type: 'reveal', id })).toEqual({ ok: false, reason: 'locked' })
  })
})

describe('copying the phrase', () => {
  it('works only inside the window of a confirmed reveal, for the account shown, on the tab that asked, and puts the words on the clipboard from here', async () => {
    const rigged = await rig()
    const id = await accountWith(rigged)
    const other = await accountWith(rigged, PHRASE_B, 'Savings')
    rigged.answer = PRESSED
    await rigged.send({ type: 'reveal', id })

    expect(await rigged.send({ type: 'copy', id: other })).toEqual({ ok: false, reason: 'no-reveal' })
    expect(await rigged.send({ type: 'copy', id }, caller())).toEqual({ ok: false, reason: 'no-reveal' })
    expect(rigged.copied).toEqual([])

    expect(await rigged.send({ type: 'copy', id })).toEqual({ ok: true })
    expect(rigged.copied).toEqual([PHRASE_A])
  })

  it('takes nothing from the page but the account: words it sends are never copied', async () => {
    const rigged = await rig()
    const id = await accountWith(rigged)
    rigged.answer = PRESSED
    await rigged.send({ type: 'reveal', id })
    await rigged.send({ type: 'copy', id, words: 'their own words', phrase: PHRASE_B, text: PHRASE_B })
    expect(rigged.copied).toEqual([PHRASE_A])
  })

  it('is refused with the question unanswered or never asked, and leaves the clipboard alone', async () => {
    const rigged = await rig()
    const id = await accountWith(rigged)
    expect(await rigged.send({ type: 'copy', id })).toEqual({ ok: false, reason: 'no-reveal' })
    await rigged.send({ type: 'reveal', id })
    expect(await rigged.send({ type: 'copy', id })).toEqual({ ok: false, reason: 'no-reveal' })
    expect(rigged.copied).toEqual([])
  })

  it('is refused after Hide and after the window ends', async () => {
    const rigged = await rig()
    const id = await accountWith(rigged)
    rigged.answer = PRESSED
    await rigged.send({ type: 'reveal', id })
    expect(await rigged.send({ type: 'hide' })).toEqual({ ok: true })
    expect(await rigged.send({ type: 'copy', id })).toEqual({ ok: false, reason: 'no-reveal' })

    await rigged.send({ type: 'reveal', id })
    rigged.clock += REVEAL_WINDOW_MS - 1
    expect(await rigged.send({ type: 'copy', id })).toEqual({ ok: true })
    rigged.clock += 1
    expect(await rigged.send({ type: 'copy', id })).toEqual({ ok: false, reason: 'no-reveal' })
    expect(rigged.copied).toHaveLength(1)
  })

  it('is refused once the account is gone, whatever window is open', async () => {
    const rigged = await rig()
    const id = await accountWith(rigged)
    rigged.answer = PRESSED
    await rigged.send({ type: 'reveal', id })
    await rigged.made.keystore.remove(id)
    expect(await rigged.send({ type: 'copy', id })).toEqual({ ok: false, reason: 'unknown-account' })
    expect(rigged.copied).toEqual([])
  })

  it('clears the clipboard sooner than a password: thirty seconds', async () => {
    const scheduled: number[] = []
    const board = phraseClipboard({ write: async () => {}, read: async () => await Promise.resolve(''), clear: () => {} }, (_run, ms) => { scheduled.push(ms) })
    expect(await board.copy('twelve words')).toBe(true)
    expect(scheduled).toEqual([30_000])
    expect(PHRASE_CLEAR_MS).toBe(30_000)
    expect(REVEAL_WINDOW_MS).toBe(60_000)
  })
})

describe('two presses of I wrote it down at once', () => {
  it('keep one account, not two with the same phrase', async () => {
    const rigged = await rig()
    const started = await rigged.send({ type: 'createStart' })
    const [one, two] = await Promise.all([
      rigged.send({ type: 'createConfirm', createId: started.createId, label: 'Mine' }),
      rigged.send({ type: 'createConfirm', createId: started.createId, label: 'Mine' })
    ])
    expect([one.ok, two.ok].sort()).toEqual([false, true])
    expect(rigged.made.keystore.list().filter((account) => account.label === 'Mine')).toHaveLength(1)
  })
})

describe('marking an account backed up', () => {
  it('needs the phrase to have been shown on this tab a moment ago', async () => {
    const rigged = await rig()
    const id = await accountWith(rigged)
    expect(await rigged.send({ type: 'backedUp', id })).toEqual({ ok: false, reason: 'no-reveal' })
    expect(rigged.made.keystore.list()[0]?.backedUp).toBe(false)

    rigged.answer = PRESSED
    await rigged.send({ type: 'reveal', id })
    expect(await rigged.send({ type: 'backedUp', id })).toEqual({ ok: true })
    expect(rigged.made.keystore.list()[0]?.backedUp).toBe(true)
  })
})

describe('making an account', () => {
  it('generates the words here, shows them, and saves exactly those on confirm', async () => {
    const rigged = await rig()
    const started = await rigged.send({ type: 'createStart' })
    expect(started).toMatchObject({ ok: true, createId: 'create-1' })
    expect(started.words).toHaveLength(12)

    const saved = await rigged.send({ type: 'createConfirm', createId: 'create-1', label: 'Savings' })
    expect(saved).toMatchObject({ ok: true, persisted: true })
    const [account] = rigged.made.keystore.list()
    expect(account).toMatchObject({ label: 'Savings', backedUp: true, words: 12 })
    expect(await rigged.made.keystore.phraseOf(account?.id ?? '')).toEqual({ ok: true, phrase: (started.words as string[]).join(' ') })
    expect(JSON.stringify(saved)).not.toMatch(new RegExp(`\\b${(started.words as string[])[0] as string}\\b`))
  })

  it('never takes words back from the page: a confirm that carries its own is saved as the held ones', async () => {
    const rigged = await rig()
    const started = await rigged.send({ type: 'createStart' })
    await rigged.send({ type: 'createConfirm', createId: started.createId, label: 'Mine', words: PHRASE_B, phrase: PHRASE_B })
    const [account] = rigged.made.keystore.list()
    expect(await rigged.made.keystore.phraseOf(account?.id ?? '')).toEqual({ ok: true, phrase: (started.words as string[]).join(' ') })
    expect((started.words as string[]).join(' ')).not.toBe(PHRASE_B)
  })

  it('refuses an id it did not hand out, another tab\'s, and one already used', async () => {
    const rigged = await rig()
    const started = await rigged.send({ type: 'createStart' })
    expect(await rigged.send({ type: 'createConfirm', createId: 'create-9' })).toEqual({ ok: false, reason: 'unknown-create' })
    expect(await rigged.send({ type: 'createConfirm', createId: started.createId }, caller())).toEqual({ ok: false, reason: 'unknown-create' })
    expect(rigged.made.keystore.list()).toEqual([])
    expect(await rigged.send({ type: 'createConfirm', createId: started.createId })).toMatchObject({ ok: true })
    expect(await rigged.send({ type: 'createConfirm', createId: started.createId })).toEqual({ ok: false, reason: 'unknown-create' })
    expect(rigged.made.keystore.list()).toHaveLength(1)
  })

  it('forgets the words on Cancel and on a new start, which gives new words', async () => {
    const rigged = await rig()
    const first = await rigged.send({ type: 'createStart' })
    const second = await rigged.send({ type: 'createStart' })
    expect(second.words).not.toEqual(first.words)
    expect(await rigged.send({ type: 'createConfirm', createId: first.createId })).toEqual({ ok: false, reason: 'unknown-create' })
    expect(await rigged.send({ type: 'createCancel' })).toEqual({ ok: true })
    expect(await rigged.send({ type: 'createConfirm', createId: second.createId })).toEqual({ ok: false, reason: 'unknown-create' })
    expect(rigged.made.keystore.list()).toEqual([])
  })

  it('keeps the held words when the name is refused, so the person can fix it', async () => {
    const rigged = await rig()
    const started = await rigged.send({ type: 'createStart' })
    expect(await rigged.send({ type: 'createConfirm', createId: started.createId, label: 'x'.repeat(101) })).toEqual({ ok: false, reason: 'invalid-label' })
    expect(await rigged.send({ type: 'createConfirm', createId: started.createId, label: 'Fixed' })).toMatchObject({ ok: true })
  })

  it('names an account after how many there are when the page gives no name, and keeps one in memory when there is no keyring', async () => {
    const rigged = await rig({ made: make({ keyring: fakeKeyring('basic_text') }) })
    await accountWith(rigged)
    const started = await rigged.send({ type: 'createStart' })
    expect(await rigged.send({ type: 'createConfirm', createId: started.createId })).toMatchObject({ ok: true, persisted: false })
    expect(rigged.made.keystore.list().map((account) => account.label)).toEqual(['Main account', 'Account 2'])
  })
})

describe('importing a phrase', () => {
  it('keeps a valid phrase as backed up, under the name given, and answers no word', async () => {
    const rigged = await rig()
    const saved = await rigged.send({ type: 'import', words: `  ${PHRASE_B.toUpperCase()}  `, label: 'Old wallet' })
    expect(saved).toMatchObject({ ok: true, persisted: true })
    expect(JSON.stringify(saved)).not.toContain('legal')
    const [account] = rigged.made.keystore.list()
    expect(account).toMatchObject({ label: 'Old wallet', backedUp: true })
    expect(await rigged.made.keystore.phraseOf(account?.id ?? '')).toEqual({ ok: true, phrase: PHRASE_B })
  })

  it.each([
    ['a phrase with a wrong checksum', 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon'],
    ['words outside the list', 'hello world this is not a recovery phrase at all really truly yes ok'],
    ['text that is not text', 42],
    ['nothing', undefined],
    ['an enormous text', 'abandon '.repeat(5000)]
  ])('answers Not a valid recovery phrase for %s and saves nothing', async (_name, words) => {
    const rigged = await rig()
    expect(await rigged.send({ type: 'import', words })).toEqual({ ok: false, reason: 'invalid-phrase' })
    expect(rigged.made.keystore.list()).toEqual([])
  })

  it('ignores anything else the request carries', async () => {
    const rigged = await rig()
    await rigged.send({ type: 'import', words: PHRASE_A, label: 'Imported', backedUp: false, persisted: false, id: 'chosen' })
    expect(rigged.made.keystore.list()[0]).toMatchObject({ label: 'Imported', backedUp: true })
    expect(rigged.made.keystore.list()[0]?.id).not.toBe('chosen')
  })
})

describe('no recovery word reaches a log', () => {
  it('stays out of every console line when an import is refused and accepted and a reveal and a copy fail', async () => {
    const lines: string[] = []
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, level).mockImplementation((...parts: unknown[]) => { lines.push(parts.map(String).join(' ')) })
    const rigged = await rig()
    const invalid = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon legal'
    await rigged.send({ type: 'import', words: invalid })
    const id = (await rigged.send({ type: 'import', words: PHRASE_B, label: 'Kept' })).id as string
    rigged.made.keyring.locked = true
    rigged.answer = PRESSED
    await rigged.send({ type: 'reveal', id })
    await rigged.send({ type: 'copy', id })
    rigged.answer = CANCELLED
    await rigged.send({ type: 'reveal', id })
    await rigged.send({ type: 'createStart' })

    const everything = [...lines, ...rigged.made.logged].join('\n')
    for (const word of new Set([...invalid.split(' '), ...PHRASE_B.split(' '), ...PHRASE_A.split(' ')])) {
      expect(everything, word).not.toMatch(new RegExp(`\\b${word}\\b`))
    }
  })

  it('answers a request that throws with a fixed word and no detail', async () => {
    const lines: string[] = []
    vi.spyOn(console, 'warn').mockImplementation((...parts: unknown[]) => { lines.push(parts.map(String).join(' ')) })
    const rigged = await rig()
    const host: WalletHost = {
      keystore: { ...rigged.made.keystore, list: () => { throw new Error('legal winner thank year') } } as never,
      privateSession: false, allowedInPrivate: () => false, vault: () => undefined,
      clipboard: { copy: async () => await Promise.resolve(true) }, serving: async () => await Promise.resolve([]), forget: () => {}, lockSigner: () => {}, ask: async () => await Promise.resolve(CANCELLED)
    }
    expect(await walletDomain(host).handle({ type: 'list' }, rigged.tab)).toEqual({ ok: false, reason: 'failed' })
    expect(lines.join('\n')).not.toContain('legal')
  })
})

describe('a private window', () => {
  const mutating: Array<[string, Record<string, unknown>]> = [
    ['createStart', {}], ['createConfirm', { createId: 'create-1' }], ['import', { words: PHRASE_A }], ['reveal', { id: 'a1' }],
    ['copy', { id: 'a1' }], ['backedUp', { id: 'a1' }], ['rename', { id: 'a1', label: 'New' }], ['remove', { id: 'a1' }], ['startAgain', {}], ['startKeysAgain', {}]
  ]

  it.each(mutating)('refuses %s, whatever the switch says', async (type, rest) => {
    for (const allowed of [false, true]) {
      const rigged = await rig({ privateSession: true, allowed })
      rigged.answer = PRESSED
      expect(await rigged.send({ type, ...rest })).toEqual({ ok: false, reason: 'private' })
      expect(rigged.asked).toEqual([])
      expect(rigged.made.keystore.list()).toEqual([])
    }
  })

  it('lists no account and says the wallet is unavailable while the switch is off, and lists read-only once it is on', async () => {
    const off = await rig({ privateSession: true })
    expect(await off.send({ type: 'context' })).toEqual({ isPrivate: true, available: false, keyring: false })
    expect(await off.send({ type: 'list' })).toEqual({ accounts: [] })
    const on = await rig({ privateSession: true, allowed: true })
    expect(await on.send({ type: 'context' })).toEqual({ isPrivate: true, available: true, keyring: false })
  })
})

describe('an account that holds no recovery phrase', () => {
  it.each([
    ['reveal', {}], ['copy', {}], ['backedUp', {}], ['rename', { label: 'Mine' }], ['remove', {}]
  ])('refuses %s for the saved-passwords card, whatever the page sends', async (type, rest) => {
    const rigged = await rig()
    await accountWith(rigged)
    rigged.answer = PRESSED
    expect(await rigged.send({ type, id: VAULT.id, ...rest })).toEqual({ ok: false, reason: 'no-phrase' })
    expect(rigged.asked).toEqual([])
    expect(rigged.copied).toEqual([])
    expect(rigged.made.keystore.list()).toHaveLength(1)
  })
})

describe('renaming', () => {
  it('changes the name the keystore shows', async () => {
    const rigged = await rig()
    const id = await accountWith(rigged)
    expect(await rigged.send({ type: 'rename', id, label: ' Savings ' })).toEqual({ ok: true })
    expect(rigged.made.keystore.list()[0]?.label).toBe('Savings')
  })

  it.each([[''], ['   '], ['line\nbreak'], ['x'.repeat(101)], [7], [undefined]])('refuses the name %j', async (label) => {
    const rigged = await rig()
    const id = await accountWith(rigged)
    expect(await rigged.send({ type: 'rename', id, label })).toEqual({ ok: false, reason: 'invalid-label' })
    expect(rigged.made.keystore.list()[0]?.label).toBe('Main account')
  })
})

describe('removing an account', () => {
  const served: Served[] = [{ principal: 'https://shop.example', code: 'ETH_0_1' }]

  it('asks first, in the words of the page, and removes nothing when the person cancels', async () => {
    const rigged = await rig({ serving: served })
    const id = await accountWith(rigged)
    expect(await rigged.send({ type: 'remove', id })).toEqual({ ok: false, reason: 'cancelled' })
    expect(rigged.asked[0]).toMatchObject({
      title: 'Remove Main account from this browser?',
      message: 'Sites connected to it are disconnected. Without its recovery phrase, what it holds is lost.',
      buttons: ['Cancel', 'Remove account (press twice)'], cancelId: 0, doublePress: [1], warning: true
    })
    expect(rigged.made.keystore.list()).toHaveLength(1)
    expect(rigged.forgotten).toEqual([])
  })

  it('says plainly that a record of the account that another version of Orivon wrote stays, and says nothing of it when there is none', async () => {
    const rigged = await rig()
    const id = await accountWith(rigged)
    await rigged.send({ type: 'remove', id })
    expect(rigged.asked[0]?.message).not.toMatch(/another version/)
    const file = join(rigged.made.walletDir, KEYSTORE_FILE)
    const stored = JSON.parse(readFileSync(file, 'utf8')) as { accounts: unknown[] }
    writeFileSync(file, JSON.stringify({ version: 1, accounts: [...stored.accounts, { id, words: 36, sealed: 'AAAA', kdf: 'v2' }] }))
    const newer = await rig({ made: make({ dir: rigged.made.dir, keyring: rigged.made.keyring }) })
    await newer.send({ type: 'remove', id })
    expect(newer.asked[0]?.message).toMatch(/record of this account that another version of Orivon wrote and this one cannot read\. It stays in the file, and can be removed with that version/)
    expect(newer.asked[0]?.message).toMatch(/^Sites connected to it are disconnected/)
    newer.answer = PRESSED
    expect(await newer.send({ type: 'remove', id })).toEqual({ ok: true })
    expect(readFileSync(file, 'utf8')).toContain('"kdf":"v2"')
  })

  it('needs one press only for an account the person has backed up', async () => {
    const rigged = await rig()
    const id = await accountWith(rigged)
    await rigged.made.keystore.markBackedUp(id)
    await rigged.send({ type: 'remove', id })
    expect(rigged.asked[0]).toMatchObject({ buttons: ['Cancel', 'Remove account'] })
    expect(rigged.asked[0]?.doublePress ?? []).toEqual([])
  })

  it('removes the account, then forgets the sites it served as they were found before it went', async () => {
    const rigged = await rig({ serving: served })
    const id = await accountWith(rigged)
    const order: string[] = []
    const keystore = rigged.made.keystore
    const remove = keystore.remove.bind(keystore)
    vi.spyOn(keystore, 'remove').mockImplementation(async (which) => { order.push('removed'); return await remove(which) })
    const host: WalletHost = {
      keystore, privateSession: false, allowedInPrivate: () => false, vault: () => undefined,
      clipboard: { copy: async () => await Promise.resolve(true) },
      ask: async () => await Promise.resolve(PRESSED),
      serving: async () => { order.push('found'); return await Promise.resolve(served) },
      forget: () => { order.push('forgotten') },
      lockSigner: () => { order.push('locked') }
    }
    expect(await walletDomain(host).handle({ type: 'remove', id }, rigged.tab)).toEqual({ ok: true })
    expect(order).toEqual(['found', 'removed', 'forgotten', 'locked'])
    expect(keystore.list()).toEqual([])
  })

  it('forgets nothing when the keystore keeps the account', async () => {
    const rigged = await rig({ serving: served })
    const id = await accountWith(rigged)
    rigged.answer = PRESSED
    vi.spyOn(rigged.made.keystore, 'remove').mockResolvedValue({ ok: false, reason: 'not-saved' })
    expect(await rigged.send({ type: 'remove', id })).toEqual({ ok: false, reason: 'not-saved' })
    expect(rigged.forgotten).toEqual([])
    expect(rigged.locks.count).toBe(0)
    expect(rigged.made.keystore.list()).toHaveLength(1)
  })

  it('hands the sites to forget to the host', async () => {
    const rigged = await rig({ serving: served })
    const id = await accountWith(rigged)
    rigged.answer = PRESSED
    expect(await rigged.send({ type: 'remove', id })).toEqual({ ok: true })
    expect(rigged.forgotten).toEqual([served])
  })
})

describe('a keystore file this version cannot use', () => {
  const NEWER = JSON.stringify({ version: 2, accounts: [{ id: 'x', label: 'Newer', words: 12, sealed: 'AAAA' }] })

  async function blocked (): Promise<Rig> {
    const made = make()
    mkdirSync(made.walletDir, { recursive: true })
    writeFileSync(join(made.walletDir, KEYSTORE_FILE), NEWER)
    return await rig({ vault: false, made })
  }

  it('is told to the page with the copy that was kept, and no account can be started, created or imported over it', async () => {
    const rigged = await blocked()
    const list = await rigged.send({ type: 'list' })
    expect(list).toEqual({ accounts: [], unreadable: 0, blocked: { cause: 'form', copy: expect.stringMatching(/^keystore\.json\.unreadable-/) } })
    expect(await rigged.send({ type: 'createStart' })).toEqual({ ok: false, reason: 'unreadable-file' })
    expect(await rigged.send({ type: 'import', words: PHRASE_A })).toEqual({ ok: false, reason: 'unreadable-file' })
    expect(readFileSync(join(rigged.made.walletDir, KEYSTORE_FILE), 'utf8')).toBe(NEWER)
  })

  it('is set aside only after a question with a double press names where it will be kept, and nothing moves when the person cancels', async () => {
    const rigged = await blocked()
    expect(await rigged.send({ type: 'startAgain' })).toEqual({ ok: false, reason: 'cancelled' })
    expect(rigged.asked[0]).toMatchObject({ title: 'Set the saved accounts aside and start again?', buttons: ['Cancel', 'Set aside and start again (press twice)'], cancelId: 0, doublePress: [1], warning: true })
    expect(rigged.asked[0]?.message).toMatch(/kept beside the new one.*wallet folder.*keystore\.json\.unreadable-/)
    expect(existsSync(join(rigged.made.walletDir, KEYSTORE_FILE))).toBe(true)
    rigged.answer = PRESSED
    const moved = await rigged.send({ type: 'startAgain' }) as { ok: true, copy: string }
    expect(moved).toEqual({ ok: true, copy: expect.stringMatching(/^keystore\.json\.unreadable-/) })
    expect(existsSync(join(rigged.made.walletDir, KEYSTORE_FILE))).toBe(false)
    expect(readFileSync(join(rigged.made.walletDir, moved.copy), 'utf8')).toBe(NEWER)
    expect(await rigged.send({ type: 'list' })).toEqual({ accounts: [], unreadable: 0, asides: [moved.copy] })
    expect((await rigged.send({ type: 'import', words: PHRASE_A })).ok).toBe(true)
  })

  it('has nothing to set aside when the file is fine, and is not asked about then', async () => {
    const rigged = await rig({ vault: false })
    rigged.answer = PRESSED
    expect(await rigged.send({ type: 'startAgain' })).toEqual({ ok: false, reason: 'nothing-to-set-aside' })
    expect(rigged.asked).toEqual([])
  })
})

describe('a file of saved Account keys this version cannot use', () => {
  const NEWER = '{"version":2,"pins":{}}'
  const folders: string[] = []
  afterEach(() => { for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true }) })

  async function blockedKeys (options: { privateSession?: boolean } = {}): Promise<Rig & { readonly dir: string }> {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-wallet-keys-'))
    folders.push(dir)
    writeFileSync(join(dir, 'account-keys.json'), NEWER)
    const pins = createAccountKeyPins({ dir, writable: options.privateSession !== true, log: () => {} })
    return Object.assign(await rig({ vault: false, keys: pins, ...(options.privateSession === true ? { privateSession: true, allowed: true } : {}) }), { dir })
  }

  it('is told to the page with the copy that was kept', async () => {
    const rigged = await blockedKeys()
    expect(await rigged.send({ type: 'list' })).toEqual({ accounts: [], unreadable: 0, keysBlocked: { cause: 'form', copy: expect.stringMatching(/^account-keys\.json\.unreadable-/) } })
  })

  it('is set aside only after a question with a double press says what follows and where it will be kept, and nothing moves when the person cancels', async () => {
    const rigged = await blockedKeys()
    expect(await rigged.send({ type: 'startKeysAgain' })).toEqual({ ok: false, reason: 'cancelled' })
    expect(rigged.asked[0]).toMatchObject({ title: 'Set the saved Account keys aside and start again?', buttons: ['Cancel', 'Set aside and start again (press twice)'], cancelId: 0, doublePress: [1], warning: true })
    expect(rigged.asked[0]?.message).toMatch(/account-keys\.json\.unreadable-.*first key it answers.*nothing warns you/)
    expect(readFileSync(join(rigged.dir, 'account-keys.json'), 'utf8')).toBe(NEWER)
    rigged.answer = PRESSED
    const moved = await rigged.send({ type: 'startKeysAgain' }) as { ok: true, copy: string }
    expect(moved).toEqual({ ok: true, copy: expect.stringMatching(/^account-keys\.json\.unreadable-/) })
    expect(existsSync(join(rigged.dir, 'account-keys.json'))).toBe(false)
    expect(readFileSync(join(rigged.dir, moved.copy), 'utf8')).toBe(NEWER)
    expect(await rigged.send({ type: 'list' })).toEqual({ accounts: [], unreadable: 0, keyAsides: [moved.copy] })
  })

  it('has nothing to set aside when nothing blocks or no keys are kept, and is not asked about then', async () => {
    const plain = await rig({ vault: false, keys: createAccountKeyPins({ log: () => {} }) })
    plain.answer = PRESSED
    expect(await plain.send({ type: 'startKeysAgain' })).toEqual({ ok: false, reason: 'nothing-to-set-aside' })
    const none = await rig({ vault: false })
    none.answer = PRESSED
    expect(await none.send({ type: 'startKeysAgain' })).toEqual({ ok: false, reason: 'nothing-to-set-aside' })
    expect(plain.asked).toEqual([])
    expect(none.asked).toEqual([])
  })

  it('is told in a private window, which cannot set it aside, and moves nothing', async () => {
    const rigged = await blockedKeys({ privateSession: true })
    rigged.answer = PRESSED
    expect(await rigged.send({ type: 'list' })).toMatchObject({ keysBlocked: { cause: 'form' } })
    expect(await rigged.send({ type: 'startKeysAgain' })).toEqual({ ok: false, reason: 'private' })
    expect(rigged.asked).toEqual([])
    expect(readFileSync(join(rigged.dir, 'account-keys.json'), 'utf8')).toBe(NEWER)
  })
})
