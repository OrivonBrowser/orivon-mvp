import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { InternalCaller, InternalDomain } from '../../pages/internal-ipc.js'
import type { QuestionResult, QuestionSpec } from '../../shell/question/question-spec.js'
import { createAccountKeyPins } from '../account-key-pins.js'
import { walletDomain } from '../wallet-domain.js'
import type { WalletHost } from '../wallet-domain.js'

const PRESSED: QuestionResult = { response: 1, checkboxChecked: false, clicked: true }
const CANCELLED: QuestionResult = { response: 0, checkboxChecked: false }
const VAULT = { id: 'saved-passwords', name: 'Saved passwords (this computer)' }

const caller = (): InternalCaller => ({ page: 'wallet', contents: {} as never })

interface Rig {
  readonly domain: InternalDomain
  readonly asked: QuestionSpec[]
  readonly tab: InternalCaller
  /** What the next question is answered with. */
  answer: QuestionResult
  send: (command: unknown, from?: InternalCaller) => Promise<any>
}

function rig (options: { privateSession?: boolean, vault?: boolean, sparedKeys?: number, keys?: WalletHost['keys'] } = {}): Rig {
  const asked: QuestionSpec[] = []
  const state = { answer: CANCELLED }
  const host: WalletHost = {
    privateSession: options.privateSession === true,
    vault: () => options.vault === false ? undefined : VAULT,
    ask: async (_caller, spec) => { asked.push(spec); return await Promise.resolve(state.answer) },
    ...(options.sparedKeys === undefined ? {} : { sparedKeys: () => options.sparedKeys ?? 0 }),
    ...(options.keys === undefined ? {} : { keys: options.keys })
  }
  const domain = walletDomain(host)
  const tab = caller()
  return {
    domain, asked, tab,
    get answer () { return state.answer },
    set answer (value: QuestionResult) { state.answer = value },
    send: async (command, from = tab) => await domain.handle(command, from)
  }
}

afterEach(() => { vi.restoreAllMocks() })

describe('the domain', () => {
  it('belongs to the wallet page alone', () => {
    expect(rig().domain.pages).toEqual(['wallet'])
  })

  it.each([undefined, null, 'list', 7, [], {}, { type: 'nope' }])('answers nothing to %j', async (command) => {
    expect(await rig().send(command)).toBeUndefined()
  })

  it.each(['createStart', 'createConfirm', 'import', 'reveal', 'copy', 'backedUp', 'rename', 'remove', 'startAgain'])('answers nothing to the removed request %s: phrases are kept by an Account, never asked of the wallet page', async (type) => {
    const rigged = rig()
    rigged.answer = PRESSED
    expect(await rigged.send({ type, id: 'a1', words: 'abandon' })).toBeUndefined()
    expect(rigged.asked).toEqual([])
  })
})

describe('what the page learns of the accounts', () => {
  it('lists the saved-passwords card and nothing else of its own: the recovery-phrase accounts are an Account integration\'s', async () => {
    const list = await rig().send({ type: 'list' })
    expect(list).toEqual({ accounts: [{ id: VAULT.id, kind: 'vault', name: VAULT.name, type: 'Saved passwords', createdAt: 0 }] })
    expect(JSON.stringify(list)).not.toContain('abandon')
  })

  it('says how many keys of Accounts that are not installed are kept for now, and nothing when none are', async () => {
    expect((await rig({ vault: false, sparedKeys: 2 }).send({ type: 'list' })).sparedKeys).toBe(2)
    expect(await rig({ vault: false, sparedKeys: 0 }).send({ type: 'list' })).toEqual({ accounts: [] })
    expect(await rig({ vault: false }).send({ type: 'list' })).toEqual({ accounts: [] })
  })

  it('leaves the card out when the registry has no vault, and says whether the window is private', async () => {
    const rigged = rig({ vault: false })
    expect((await rigged.send({ type: 'list' })).accounts).toEqual([])
    expect(await rigged.send({ type: 'context' })).toEqual({ isPrivate: false })
    expect(await rig({ privateSession: true }).send({ type: 'context' })).toEqual({ isPrivate: true })
  })
})

describe('a private window', () => {
  it('refuses to set the saved keys aside, asks nothing, and lists no card', async () => {
    const rigged = rig({ privateSession: true })
    rigged.answer = PRESSED
    expect(await rigged.send({ type: 'startKeysAgain' })).toEqual({ ok: false, reason: 'private' })
    expect(rigged.asked).toEqual([])
    expect(await rigged.send({ type: 'list' })).toEqual({ accounts: [] })
  })
})

describe('a file of saved Account keys this version cannot use', () => {
  const NEWER = '{"version":2,"pins":{}}'
  const folders: string[] = []
  afterEach(() => { for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true }) })

  function blockedKeys (options: { privateSession?: boolean } = {}): Rig & { readonly dir: string } {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-wallet-keys-'))
    folders.push(dir)
    writeFileSync(join(dir, 'account-keys.json'), NEWER)
    const pins = createAccountKeyPins({ dir, writable: options.privateSession !== true, log: () => {} })
    return Object.assign(rig({ vault: false, keys: pins, ...(options.privateSession === true ? { privateSession: true } : {}) }), { dir })
  }

  it('is told to the page with the copy that was kept', async () => {
    const rigged = blockedKeys()
    expect(await rigged.send({ type: 'list' })).toEqual({ accounts: [], keysBlocked: { cause: 'form', copy: expect.stringMatching(/^account-keys\.json\.unreadable-/) } })
  })

  it('is set aside only after a question with a double press says what follows and where it will be kept, and nothing moves when the person cancels', async () => {
    const rigged = blockedKeys()
    expect(await rigged.send({ type: 'startKeysAgain' })).toEqual({ ok: false, reason: 'cancelled' })
    expect(rigged.asked[0]).toMatchObject({ title: 'Set the saved Account keys aside and start again?', buttons: ['Cancel', 'Set aside and start again (press twice)'], cancelId: 0, doublePress: [1], warning: true })
    expect(rigged.asked[0]?.message).toMatch(/account-keys\.json\.unreadable-.*first key it answers.*nothing warns you/)
    expect(readFileSync(join(rigged.dir, 'account-keys.json'), 'utf8')).toBe(NEWER)
    rigged.answer = PRESSED
    const moved = await rigged.send({ type: 'startKeysAgain' }) as { ok: true, copy: string }
    expect(moved).toEqual({ ok: true, copy: expect.stringMatching(/^account-keys\.json\.unreadable-/) })
    expect(existsSync(join(rigged.dir, 'account-keys.json'))).toBe(false)
    expect(readFileSync(join(rigged.dir, moved.copy), 'utf8')).toBe(NEWER)
    expect(await rigged.send({ type: 'list' })).toEqual({ accounts: [], keyAsides: [moved.copy] })
  })

  it('has nothing to set aside when nothing blocks or no keys are kept, and is not asked about then', async () => {
    const plain = rig({ vault: false, keys: createAccountKeyPins({ log: () => {} }) })
    plain.answer = PRESSED
    expect(await plain.send({ type: 'startKeysAgain' })).toEqual({ ok: false, reason: 'nothing-to-set-aside' })
    const none = rig({ vault: false })
    none.answer = PRESSED
    expect(await none.send({ type: 'startKeysAgain' })).toEqual({ ok: false, reason: 'nothing-to-set-aside' })
    expect(plain.asked).toEqual([])
    expect(none.asked).toEqual([])
  })

  it('is told in a private window, which cannot set it aside, and moves nothing', async () => {
    const rigged = blockedKeys({ privateSession: true })
    rigged.answer = PRESSED
    expect(await rigged.send({ type: 'list' })).toMatchObject({ keysBlocked: { cause: 'form' } })
    expect(await rigged.send({ type: 'startKeysAgain' })).toEqual({ ok: false, reason: 'private' })
    expect(rigged.asked).toEqual([])
    expect(readFileSync(join(rigged.dir, 'account-keys.json'), 'utf8')).toBe(NEWER)
  })
})
