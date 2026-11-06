// The built-in wallet's recovery phrases, sealed by the OS keyring and kept in <userData>/wallet/keystore.json.
// Electron-free: the keyring comes in as a SafeStorageLike. README.md's Design notes say why each rule below holds.
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { canonicalPhrase, newPhrase } from '../../wallet/keys/mnemonic.js'
import type { EntropyBits } from '../../wallet/keys/mnemonic.js'
import { countPastLimit, countRepeats, countUnusableObjects, dropKept, keepsName, keepsUnreadable } from '../integrations/kept-list.js'
import type { KeptLayout } from '../integrations/kept-list.js'
import type { StoreProblem } from '../integrations/stored-file.js'
import { hasRealKeyring } from '../keyring/seed-store.js'
import type { SafeStorageLike } from '../keyring/seed-store.js'
import { ASIDE_PREFIX, KEYSTORE_FILE, asideCopies, hasAside, keepCopy, moveAside, readsAsKeystore } from './keystore-aside.js'
import { EMPTY_KEYSTORE, MAX_ACCOUNTS, MAX_LABEL, composeKeystore, readKeystore } from './keystore-file.js'
import type { StoredAccount } from './keystore-file.js'

export { ASIDE_PREFIX, KEYSTORE_FILE, MAX_ACCOUNTS }
const MAX_FILE_BYTES = 1024 * 1024
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/

/** An account as this process holds it: sealed on disk, or, with no `sealed`, a phrase that lives in memory until the process ends. */
type Held = Omit<StoredAccount, 'sealed'> & { readonly sealed?: string, readonly phrase?: string }

/** What a caller may know of an account: never the seal and never the phrase. */
export interface KeystoreAccountInfo {
  readonly id: string
  readonly label: string
  readonly createdAt: number
  readonly words: number
  readonly backedUp: boolean
  /** The keyring would not open it the last time it was asked. */
  readonly locked: boolean
  /** Kept in the file; false for an account that lives in memory until the process ends. */
  readonly persisted: boolean
}

/** What opening found: nothing yet, a keystore, a copy of one that was set aside earlier (the file itself is gone), or a file it could not use and left alone. */
export type KeystoreOpening = 'private' | 'first-start' | 'existing' | 'set-aside' | 'unreadable'

/**
 * Why the file is left as it is. `form`: it is there and is not one this version reads (a newer version wrote it, a cut or an edit left it); `copy` names the
 * copy kept beside it, and is missing when none could be made. `read`: it could not be read at all.
 */
export interface KeystoreBlock {
  readonly cause: 'form' | 'read'
  readonly copy?: string
}

/** The one move the person may ask for: the file out of the way, so that a new account can be made. `copy` is where the file is kept now. */
export type StartAgainResult = { readonly ok: true, readonly copy: string } | { readonly ok: false, readonly reason: 'not-blocked' | 'not-moved' }

export type KeystoreRefusal = 'private-session' | 'no-keyring' | 'unreadable-file' | 'too-many' | 'too-many-kept' | 'too-large' | 'invalid-phrase' | 'invalid-label' | 'not-saved' | 'unknown-account'
export type CreateResult = { readonly ok: true, readonly account: KeystoreAccountInfo } | { readonly ok: false, readonly reason: KeystoreRefusal }
export type RemoveOutcome = { readonly ok: true } | { readonly ok: false, readonly reason: KeystoreRefusal }
export type PhraseResult = { readonly ok: true, readonly phrase: string } | { readonly ok: false, readonly reason: 'private-session' | 'unknown-account' | 'locked' }

export interface KeystoreOptions {
  /** `<userData>/wallet`. */
  readonly dir: string
  readonly storage: SafeStorageLike
  /** A private runtime creates and imports nothing and copies no key material into its directory: it refuses every change. With no `borrowedFrom` it reads no file and reveals nothing. */
  readonly privateSession: boolean
  /** A private runtime's way to sign: the opening profile's keystore file, handed over by the process that opened it. It is read and never written, set aside or sealed anew, and only a private runtime may be given one. It is read again whenever the profile changes it, and holds no account the profile no longer does. */
  readonly borrowedFrom?: string
  readonly platform?: NodeJS.Platform
  readonly log?: (message: string) => void
  /** Told, for a report, when the file keeps accounts this build does not list. Fixed words and a code; the counts are in `detail`, which reaches the log only. */
  readonly noteProblem?: (problem: StoreProblem) => void
  readonly now?: () => number
  readonly newId?: () => string
  readonly newPhrase?: (bits: EntropyBits) => string
}

/** What a file looks like from outside, so that a rewrite of it (an atomic one included) is told from no change. */
const stampOf = (info: { readonly size: number, readonly mtimeMs: number, readonly ino: number }): string => `${String(info.size)}:${String(info.mtimeMs)}:${String(info.ino)}`

/** The file would be larger than a start reads, so the next start would set the whole keystore aside. */
class KeystoreTooLarge extends Error {}

const UNUSABLE_REPORT = 'The file that holds your wallet accounts is not one this version of Orivon can read. It was left as it is, a copy was kept beside it, and no account is created or imported until it is settled.'
const UNREADABLE_REPORT = 'The file that holds your wallet accounts could not be read. It was left as it is, and no account is created or imported until it can be read.'

const validLabel = (label: unknown): label is string => typeof label === 'string' && label.trim() !== '' && label.length <= MAX_LABEL && !CONTROL_CHARACTERS.test(label)

export class Keystore {
  readonly #options: KeystoreOptions
  readonly #path: string
  readonly #borrowed: boolean
  readonly #listeners = new Set<() => void>()
  readonly #locked = new Set<string>()
  #opening: Promise<KeystoreOpening> | undefined
  /** Set while the file is there and cannot be used: nothing is created, imported or written until it can be. */
  #blocked: KeystoreBlock | undefined
  #held: readonly Held[] = []
  /** Where the accounts this build cannot read stand among the ones it can, and the keys of the file it does not know: written back with every save. */
  #layout: KeptLayout = EMPTY_KEYSTORE.layout
  /** A borrowed keystore: the ids the lent file held when it was read, which are all it will ever hold, and the look of the file then (`#follow`). */
  #lent: ReadonlySet<string> = new Set()
  #stamp: string | undefined
  /** Every change to the file or to the accounts goes through this chain, one after another. */
  #queue: Promise<unknown> = Promise.resolve()

  constructor (options: KeystoreOptions) {
    this.#options = options
    this.#borrowed = options.privateSession && options.borrowedFrom !== undefined
    this.#path = this.#borrowed ? options.borrowedFrom as string : join(options.dir, KEYSTORE_FILE)
  }

  /** Reads the file once. Idempotent. */
  async open (): Promise<KeystoreOpening> {
    this.#opening ??= Promise.resolve(this.#read())
    return await this.#opening
  }

  list (): readonly KeystoreAccountInfo[] {
    this.#follow()
    return this.#held.map((account) => ({
      id: account.id,
      label: account.label,
      createdAt: account.createdAt,
      words: account.words,
      backedUp: account.backedUp,
      locked: this.#locked.has(account.id),
      persisted: account.sealed !== undefined
    }))
  }

  /** Why the file is left as it is, or undefined when it can be used (or there is none). */
  blocked (): KeystoreBlock | undefined {
    return this.#blocked
  }

  /** The copies of an unusable keystore that stand beside the file, by name. */
  asides (): readonly string[] {
    return this.#borrowed ? [] : asideCopies(this.#options.dir)
  }

  /** How many accounts of the file are in a form this build cannot use. They are kept as the file has them and never listed; a repeat of an id, an account past the limit and a value that is no account are not among them. */
  unusableCount (): number {
    return countUnusableObjects(this.#layout)
  }

  /** Whether the file holds a record of the account `id` that this build cannot read: it stays when the account is removed, since what it holds under that id cannot be told. */
  keepsRecordOf (id: string): boolean {
    return keepsUnreadable(this.#layout, id)
  }

  onChange (listener: () => void): () => void {
    this.#listeners.add(listener)
    return () => { this.#listeners.delete(listener) }
  }

  /** Whether a real OS keyring is behind the storage now. Asked after the app is ready: before it Electron names no backend. */
  async hasKeyring (): Promise<boolean> {
    if (this.#options.privateSession) return false
    try {
      return await this.#options.storage.isAsyncEncryptionAvailable() && hasRealKeyring(this.#options.storage, this.#options.platform)
    } catch (error) {
      this.#log(`[wallet] the keyring could not be asked: ${String(error)}`)
      return false
    }
  }

  async create (input: { readonly label: string, readonly bits?: EntropyBits }): Promise<CreateResult> {
    return await this.#serialized(async () => {
      if (this.#options.privateSession) return refused('private-session')
      if (!validLabel(input.label)) return refused('invalid-label')
      await this.open()
      if (this.#blocked !== undefined) return refused('unreadable-file')
      if (this.#filed() >= MAX_ACCOUNTS) return refused(this.#full())
      if (!await this.hasKeyring()) return refused('no-keyring')
      return await this.#add((this.#options.newPhrase ?? newPhrase)(input.bits ?? 128), input.label, true)
    })
  }

  /** Keeps `phrase`. With no keyring or `memoryOnly`, the account lives in memory until the process ends and `persisted` says false. A file this build cannot use refuses it, unless it is `memoryOnly`. `backedUp` is the caller's word that the person holds the phrase elsewhere. */
  async importPhrase (input: { readonly phrase: string, readonly label: string, readonly memoryOnly?: boolean, readonly backedUp?: boolean }): Promise<CreateResult> {
    return await this.#serialized(async () => {
      if (this.#options.privateSession) return refused('private-session')
      const phrase = canonicalPhrase(input.phrase)
      if (phrase === null) return refused('invalid-phrase')
      if (!validLabel(input.label)) return refused('invalid-label')
      await this.open()
      if (input.memoryOnly !== true && this.#blocked !== undefined) return refused('unreadable-file')
      const persist = input.memoryOnly !== true && await this.hasKeyring()
      // The limit is the file's: an account that lives in memory is written nowhere.
      if (persist && this.#filed() >= MAX_ACCOUNTS) return refused(this.#full())
      return await this.#add(phrase, input.label, persist, input.backedUp === true)
    })
  }

  /** Changes the name an account is shown by. The seal is copied as it is. */
  async rename (id: string, label: string): Promise<CreateResult> {
    return await this.#serialized(async () => {
      if (this.#options.privateSession) return refused('private-session')
      if (!validLabel(label)) return refused('invalid-label')
      return await this.#update(id, (account) => ({ ...account, label: label.trim() }))
    })
  }

  /** Records that the person holds the phrase elsewhere. */
  async markBackedUp (id: string): Promise<CreateResult> {
    return await this.#serialized(async () => {
      if (this.#options.privateSession) return refused('private-session')
      return await this.#update(id, (account) => ({ ...account, backedUp: true }))
    })
  }

  /** Forgets an account. The file keeps its other accounts, and with none left it still exists, so the next start is not a first start. */
  async remove (id: string): Promise<RemoveOutcome> {
    return await this.#serialized(async () => {
      if (this.#options.privateSession) return refused('private-session')
      await this.open()
      const current = this.#held.find((each) => each.id === id)
      if (current === undefined) return refused('unknown-account')
      // The records of the file that repeat the id go with the account: left there, the next one would be read as the account of that id.
      const layout = current.sealed === undefined ? this.#layout : dropKept<StoredAccount>(this.#layout, (account) => account.id === id).layout
      const failed = this.#keep(this.#held.filter((each) => each.id !== id), current.sealed !== undefined, layout)
      if (failed !== undefined) return refused(failed)
      this.#locked.delete(id)
      return { ok: true }
    })
  }

  /** The phrase of an account, to show or back up, opened with the keyring. A private runtime never gives one out, a borrowed keystore included. A seal the keyring will not open marks the account locked and changes nothing on disk. */
  async phraseOf (id: string): Promise<PhraseResult> {
    if (this.#options.privateSession) return { ok: false, reason: 'private-session' }
    return await this.#phrase(id)
  }

  /** The phrase of an account, for the signer only: the one thing a borrowed keystore hands out, and never to anything that shows it. */
  async phraseToSign (id: string): Promise<PhraseResult> {
    if (this.#options.privateSession && !this.#borrowed) return { ok: false, reason: 'private-session' }
    return await this.#phrase(id)
  }

  async #phrase (id: string): Promise<PhraseResult> {
    await this.open()
    this.#follow()
    const account = this.#held.find((each) => each.id === id)
    if (account === undefined) return { ok: false, reason: 'unknown-account' }
    if (account.sealed === undefined) return { ok: true, phrase: account.phrase ?? '' }

    let opened: { shouldReEncrypt: boolean, result: string }
    try {
      opened = await this.#options.storage.decryptStringAsync(Buffer.from(account.sealed, 'base64'))
    } catch (error) {
      this.#log(`[wallet] an account could not be opened: ${String(error)}`)
      return this.#lock(id)
    }
    const phrase = canonicalPhrase(opened.result)
    if (phrase === null || phrase !== opened.result) {
      this.#log('[wallet] an account opened to something that is not a recovery phrase')
      return this.#lock(id)
    }
    // The profile may have removed the account while the keyring was opening it.
    this.#follow()
    if (this.#borrowed && !this.#held.some((each) => each.id === id)) return { ok: false, reason: 'unknown-account' }
    if (this.#locked.delete(id)) this.#announce()
    if (opened.shouldReEncrypt && !this.#borrowed) await this.#serialized(async () => { await this.#reseal(id, phrase) })
    return { ok: true, phrase }
  }

  #lock (id: string): PhraseResult {
    if (!this.#locked.has(id)) {
      this.#locked.add(id)
      this.#announce()
    }
    return { ok: false, reason: 'locked' }
  }

  /** Seals `phrase` anew under the keyring's current key. Skipped when the account is gone or the keyring is not there. */
  async #reseal (id: string, phrase: string): Promise<void> {
    try {
      const account = this.#held.find((each) => each.id === id)
      if (account?.sealed === undefined || !await this.hasKeyring()) return
      const sealed = (await this.#options.storage.encryptStringAsync(phrase)).toString('base64')
      const next = this.#held.map((each) => each.id === id ? { ...each, sealed } : each)
      this.#write(next)
      this.#held = next
    } catch (error) {
      this.#log(`[wallet] an account could not be sealed under the rotated key: ${String(error)}`)
    }
  }

  async #update (id: string, change: (account: Held) => Held): Promise<CreateResult> {
    await this.open()
    const current = this.#held.find((each) => each.id === id)
    if (current === undefined) return refused('unknown-account')
    const updated = change(current)
    const info = (): KeystoreAccountInfo => this.list().find((account) => account.id === id) as KeystoreAccountInfo
    if (updated.label === current.label && updated.backedUp === current.backedUp) return { ok: true, account: info() }
    // A write rewrites the file under the keyring as it is now, so it asks again whether that keyring is real.
    if (current.sealed !== undefined && !await this.hasKeyring()) return refused('no-keyring')
    const failed = this.#keep(this.#held.map((each) => each.id === id ? updated : each), current.sealed !== undefined)
    if (failed !== undefined) return refused(failed)
    return { ok: true, account: info() }
  }

  /**
   * The accounts the file holds that a start reads: the sealed ones this process holds, and the ones it keeps beside them that it can read (past the limit). A start reads the
   * first `MAX_ACCOUNTS` of the file, so an account written while these fill the limit would be kept and not listed at the next one, with its phrase out of reach.
   */
  #filed (): number {
    return this.#held.filter((account) => account.sealed !== undefined).length + countPastLimit(this.#layout)
  }

  /** Why the file takes no more accounts: the ones listed fill the limit, or the ones listed and the ones kept beside them do. */
  #full (): 'too-many' | 'too-many-kept' {
    return this.#held.filter((account) => account.sealed !== undefined).length >= MAX_ACCOUNTS ? 'too-many' : 'too-many-kept'
  }

  /** Holds `next` and tells the listeners, after writing the file when the change touches a sealed account. The reason, with nothing held, when the file could not be written. */
  #keep (next: readonly Held[], writes: boolean, layout: KeptLayout = this.#layout): 'not-saved' | 'too-large' | undefined {
    try {
      if (writes) this.#write(next, layout)
    } catch (error) {
      this.#log(`[wallet] the keystore could not be written: ${String(error)}`)
      return error instanceof KeystoreTooLarge ? 'too-large' : 'not-saved'
    }
    this.#held = next
    this.#announce()
    return undefined
  }

  async #add (phrase: string, label: string, persist: boolean, backedUp = false): Promise<CreateResult> {
    const base = { id: (this.#options.newId ?? randomUUID)(), label: label.trim(), createdAt: (this.#options.now ?? Date.now)(), words: phrase.split(' ').length, backedUp }
    let held: Held = { ...base, phrase }
    let next = [...this.#held, held]
    if (persist) {
      try {
        if (keepsName(this.#layout, base.id)) throw new Error('the file holds an account of that id that this build cannot read')
        held = { ...base, sealed: (await this.#options.storage.encryptStringAsync(phrase)).toString('base64') }
        next = [...this.#held, held]
        this.#write(next)
      } catch (error) {
        this.#log(`[wallet] an account could not be kept: ${String(error)}`)
        return refused(error instanceof KeystoreTooLarge ? 'too-large' : 'not-saved')
      }
    }
    this.#held = next
    this.#announce()
    return { ok: true, account: this.list().find((account) => account.id === base.id) as KeystoreAccountInfo }
  }

  /** Writes every sealed account of `next`, each as it is now held, whole and atomically, among the accounts of the file that this build cannot read. */
  #write (next: readonly Held[], layout: KeptLayout = this.#layout): void {
    if (this.#borrowed) throw new Error('a borrowed keystore is never written')
    const accounts = next.flatMap((account): StoredAccount[] => account.sealed === undefined
      ? []
      : [{ id: account.id, label: account.label, createdAt: account.createdAt, words: account.words, backedUp: account.backedUp, sealed: account.sealed }])
    const composed = composeKeystore(accounts, layout)
    // A file past what a start reads is moved aside whole at the next one, every account with it.
    if (Buffer.byteLength(composed.text) > MAX_FILE_BYTES) throw new KeystoreTooLarge('the keystore would be larger than a start reads')
    mkdirSync(this.#options.dir, { recursive: true, mode: 0o700 })
    writeFileAtomic(this.#path, composed.text, 0o600)
    this.#layout = composed.layout
  }

  async #serialized<T>(job: () => Promise<T>): Promise<T> {
    const run = this.#queue.then(job, job)
    this.#queue = run.then(() => undefined, () => undefined)
    return await run
  }

  #read (): KeystoreOpening {
    if (this.#options.privateSession && !this.#borrowed) return 'private'
    let text: string
    try {
      const info = statSync(this.#path)
      if (this.#borrowed) this.#stamp = stampOf(info)
      if (info.size > MAX_FILE_BYTES) return this.#unusable()
      text = readFileSync(this.#path, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return !this.#borrowed && hasAside(this.#options.dir) ? 'set-aside' : 'first-start'
      this.#log(`[wallet] the keystore could not be read and is left as it is: ${String(error)}`)
      if (!this.#borrowed) {
        this.#blocked = { cause: 'read' }
        this.#options.noteProblem?.({ summary: UNREADABLE_REPORT, code: 'accounts-unreadable', detail: 'the file could not be read' })
      }
      return 'unreadable'
    }
    const read = readKeystore(text)
    if (read === undefined) return this.#unusable()
    this.#held = read.accounts
    this.#layout = read.layout
    if (this.#borrowed) this.#lent = new Set(read.accounts.map((account) => account.id))
    const unusable = countUnusableObjects(read.layout)
    const pastLimit = countPastLimit(read.layout)
    const repeats = countRepeats(read.layout)
    const others = read.layout.kept.length - unusable - pastLimit - repeats
    if (read.layout.kept.length > 0) {
      this.#log(`[wallet] ${String(read.layout.kept.length)} records in the keystore are not listed and are kept as the file has them: ${String(unusable)} unusable, ${String(pastLimit)} past the limit of ${String(MAX_ACCOUNTS)}, ${String(repeats)} repeat the id of an earlier one (the first of each is used), ${String(others)} no account`)
      this.#options.noteProblem?.({
        summary: 'The file that holds your wallet accounts has records that this version of Orivon does not list. They are kept as they are.',
        code: 'accounts-kept',
        detail: `unusable ${String(unusable)}, past the limit ${String(pastLimit)}, repeats ${String(repeats)}, not accounts ${String(others)}`
      })
    }
    return 'existing'
  }

  /**
   * A borrowed keystore holds what the profile holds, never more than it was lent: the file is looked at (size, time, identity) on
   * every list and every phrase, and read again when it changed, so an account the person removed in a normal window stops being
   * listed and signed with here at once. A file that is missing or cannot be read lists nothing until it can be.
   */
  #follow (): void {
    if (!this.#borrowed || this.#stamp === undefined) return
    let accounts: StoredAccount[] | undefined
    try {
      const info = statSync(this.#path)
      const stamp = stampOf(info)
      if (stamp === this.#stamp) return
      accounts = info.size > MAX_FILE_BYTES ? undefined : readKeystore(readFileSync(this.#path, 'utf8'))?.accounts
      this.#stamp = stamp
    } catch {
      accounts = undefined
    }
    const next = (accounts ?? []).filter((account) => this.#lent.has(account.id))
    const same = next.length === this.#held.length && next.every((account, at) => {
      const held = this.#held[at]
      return held?.id === account.id && held.label === account.label && held.backedUp === account.backedUp && held.sealed === account.sealed
    })
    if (same) return
    this.#held = next
    for (const id of [...this.#locked]) if (!next.some((account) => account.id === id)) this.#locked.delete(id)
    this.#announce()
  }

  /**
   * A keystore that is there and is not one this version reads: it stays where it is, a copy is kept beside it, and nothing is created, imported or written until
   * the person sets it aside or a version that reads it is used. Taking it for a first start would put a new account where the person's own are.
   */
  #unusable (): KeystoreOpening {
    if (this.#borrowed) {
      this.#log('[wallet] the opening profile\'s keystore is not one this build can read; it is left as it is')
      return 'unreadable'
    }
    let copy: string | undefined
    let failure = ''
    try {
      copy = keepCopy(this.#path, (this.#options.now ?? Date.now)())
    } catch (error) {
      failure = String(error)
    }
    this.#blocked = copy === undefined ? { cause: 'form' } : { cause: 'form', copy }
    this.#log(copy === undefined
      ? `[wallet] the keystore is not one this build can read and no copy of it could be kept, so it is left as it is: ${failure}`
      : `[wallet] the keystore is not one this build can read; it is left as it is and a copy was kept as ${copy}`)
    this.#options.noteProblem?.({ summary: UNUSABLE_REPORT, code: 'accounts-unreadable', detail: `the file is not one this version reads; ${copy === undefined ? 'no copy could be kept' : 'a copy was kept'}` })
    return 'unreadable'
  }

  /** Moves a keystore this build cannot use out of the way, keeping it, so that a new account can be made. Only when the file still cannot be used. */
  async startAgain (): Promise<StartAgainResult> {
    return await this.#serialized(async () => {
      await this.open()
      const blocked = this.#blocked
      if (this.#options.privateSession || blocked?.cause !== 'form') return { ok: false, reason: 'not-blocked' }
      if (readsAsKeystore(this.#path, MAX_FILE_BYTES)) {
        // The file was mended since: it is read as it now is, and nothing is moved.
        this.#blocked = undefined
        this.#opening = Promise.resolve(this.#read())
        this.#announce()
        return { ok: false, reason: 'not-blocked' }
      }
      try {
        const copy = moveAside(this.#path, this.#options.dir, blocked.copy, (this.#options.now ?? Date.now)())
        this.#blocked = undefined
        this.#log(`[wallet] the keystore was set aside by the person and is kept as ${copy}`)
        this.#announce()
        return { ok: true, copy }
      } catch (error) {
        this.#log(`[wallet] the keystore could not be set aside: ${String(error)}`)
        return { ok: false, reason: 'not-moved' }
      }
    })
  }

  #announce (): void {
    for (const listener of [...this.#listeners]) {
      try {
        listener()
      } catch (error) {
        this.#log(`[wallet] a listener failed: ${String(error)}`)
      }
    }
  }

  #log (message: string): void {
    (this.#options.log ?? ((line: string) => { console.warn(line) }))(message)
  }
}

const refused = (reason: KeystoreRefusal): { readonly ok: false, readonly reason: KeystoreRefusal } => ({ ok: false, reason })
