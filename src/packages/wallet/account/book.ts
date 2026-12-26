// The Account's book of accounts, shared by its host and its panel: which accounts it keeps, a new one made or imported and sealed, a phrase opened to be shown for a back-up, and an
// account marked as backed up. It never holds a seed and never signs (`provider.ts` does that, in the host alone); a phrase passes through here only as the text being sealed or opened.
import { canonicalPhrase, newPhrase } from '../../coin-lib/keys/mnemonic.js'
import { openPhrase, sealPhrase } from './envelope.js'
import type { OpenOutcome, Sealing } from './envelope.js'
import type { AccountStore, StoredAccount } from './store.js'

export const MAIN_ACCOUNT_LABEL = 'Main account'
export const ACCOUNT_TYPE = 'mnemonic'
/** The longest label a person gives an account. */
export const MAX_LABEL_CHARS = 60
/** The most accounts the Account keeps sealed: the ceiling of the host's `accountList`. */
export const MAX_ACCOUNTS = 64

export interface BookOptions extends Sealing {
  readonly store: AccountStore
  readonly now?: () => number
  readonly newId?: () => string
}

export type MakeOutcome =
  | { readonly ok: true, readonly id: string }
  | { readonly ok: false, readonly reason: 'no-keyring' | 'not-a-phrase' | 'full' | 'not-saved' }

/** Plain text, one line, within `MAX_LABEL_CHARS`; empty when nothing is left. */
export function cleanLabel (text: unknown): string {
  return typeof text === 'string' ? text.replace(/\p{C}/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_LABEL_CHARS) : ''
}

const randomId = (): string => `acct-${Array.from(globalThis.crypto.getRandomValues(new Uint8Array(8)), (byte) => byte.toString(16).padStart(2, '0')).join('')}`

export interface Book {
  /** Whether `secrets` can seal and open now: false with no OS keyring or no grant, when nothing can rest in the Account's storage. */
  readonly sealsNow: () => Promise<boolean>
  readonly accounts: () => Promise<readonly StoredAccount[]>
  /** A new account on a new phrase, sealed. */
  readonly create: (label: string) => Promise<MakeOutcome>
  /** An account on the phrase the person typed, sealed. */
  readonly importPhrase: (phrase: string, label: string) => Promise<MakeOutcome>
  /** The phrase of `id`, to be shown for a back-up. */
  readonly phraseOf: (id: string) => Promise<OpenOutcome | { readonly ok: false, readonly reason: 'unknown' }>
  readonly markBackedUp: (id: string) => Promise<boolean>
  /** The phrase `sealed` holds, opened for `id`; for the host's unlock. */
  readonly open: (account: StoredAccount) => Promise<OpenOutcome>
}

export function createBook (options: BookOptions): Book {
  const { store, secrets } = options
  const now = options.now ?? Date.now
  const newId = options.newId ?? randomId

  async function put (phrase: string, label: string, backedUp: boolean): Promise<MakeOutcome> {
    if (!await secrets.available()) return { ok: false, reason: 'no-keyring' }
    if ((await store.list()).length >= MAX_ACCOUNTS) return { ok: false, reason: 'full' }
    const id = newId()
    // Sealing that fails is the keyring's refusal, whatever it answered a moment ago; a put that fails is the storage's.
    let sealed
    try {
      sealed = await sealPhrase(phrase, id, options)
    } catch {
      return { ok: false, reason: 'no-keyring' }
    }
    try {
      await store.put({ id, label: cleanLabel(label) || MAIN_ACCOUNT_LABEL, createdAt: now(), backedUp, ...sealed })
      return { ok: true, id }
    } catch {
      return { ok: false, reason: 'not-saved' }
    }
  }

  return {
    sealsNow: async () => await secrets.available(),
    accounts: async () => await store.list(),
    // A phrase that is made here has not been written down; one the person typed was already written somewhere.
    create: async (label) => await put(newPhrase(), label, false),
    importPhrase: async (text, label) => {
      const phrase = canonicalPhrase(text)
      return phrase === null ? { ok: false, reason: 'not-a-phrase' } : await put(phrase, label, true)
    },
    phraseOf: async (id) => {
      const account = await store.get(id)
      return account === undefined ? { ok: false, reason: 'unknown' } : await openPhrase(account, account.id, options)
    },
    markBackedUp: async (id) => {
      const account = await store.get(id)
      if (account === undefined) return false
      await store.put({ ...account, backedUp: true })
      return true
    },
    open: async (account) => await openPhrase(account, account.id, options)
  }
}
