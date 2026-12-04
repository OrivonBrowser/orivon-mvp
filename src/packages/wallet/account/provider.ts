// What the Account answers to `ACCOUNT_0_1`, in the host: the accounts it keeps, a public key, a signature, a cipher. Only the browser calls these, and it asks the person before any call that signs; the checks
// here are the Account's own, as the built-in Account makes them, so a request that is out of range is refused whoever sent it. A phrase is opened from the Account's own storage on the first call that needs
// it, its seed is held while the host runs, and nothing of it is returned.
import { CIPHER_SCHEME } from '../../../wallet/account.js'
import type { AccountRefusal, CipherRequest, SignContext, SignRequest } from '../../../wallet/account.js'
import { readOwnIndexes } from '../../../wallet/btc/btc-paths.js'
import { offersCipher } from '../../../wallet/descriptor.js'
import { keyListMatches } from '../../../wallet/key-list.js'
import { canonicalPhrase } from '../../../wallet/keys/mnemonic.js'
import { MAX_PAYLOAD_CHARS, MAX_PLAINTEXT_BYTES, MIN_PAYLOAD_CHARS } from '../../../wallet/nostr/nip44.js'
import { isPayloadType } from '../../../wallet/sign-payloads/index.js'
import type { AccountDescriptor } from '../../../contracts/index.js'
import { ACCOUNT_DESCRIPTORS } from '../integration/declaration.js'
import { ACCOUNT_TYPE, cleanLabel } from './book.js'
import type { Book } from './book.js'
import { MAX_PATH_CHARS, MAX_WORD_CHARS } from './limits.js'
import type { AccountSigner } from './signer.js'
import type { AccountStore } from './store.js'

type Refusal = { readonly ok: false, readonly reason: AccountRefusal }
const refused = (reason: AccountRefusal): Refusal => ({ ok: false, reason })
const isBytes = (value: unknown): value is Uint8Array => value instanceof Uint8Array
const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''
const isWord = (value: unknown): value is string => isText(value) && value.length <= MAX_WORD_CHARS
const servedPath = (descriptor: AccountDescriptor, path: unknown): path is string => isText(path) && path.length <= MAX_PATH_CHARS && keyListMatches(descriptor.key.keyList, path)

export interface ProviderDeps {
  readonly book: Book
  readonly store: AccountStore
  readonly signer: AccountSigner
  readonly now?: () => number
  readonly newId?: () => string
  /** A line for the debugging log: a fixed word of a refusal, never a phrase, a key or a payload. */
  readonly log?: (message: string) => void
}

type Failure = Extract<Awaited<ReturnType<AccountSigner['sign']>>, { ok: false }>

export interface Provider {
  /** The functions of `ACCOUNT_0_1` the host provides. */
  readonly implementation: Readonly<Record<string, (context: unknown, ...args: readonly unknown[]) => unknown>>
  /** An account that lives in this run only: its phrase is held by the signer for as long as the host runs and is written nowhere. Refuses text that is no phrase. */
  readonly keepInMemory: (phrase: string, label: string) => string | null
}

export function createProvider (deps: ProviderDeps): Provider {
  const { book, store, signer } = deps
  const now = deps.now ?? Date.now
  const newId = deps.newId ?? (() => `mem-${Array.from(globalThis.crypto.getRandomValues(new Uint8Array(8)), (byte) => byte.toString(16).padStart(2, '0')).join('')}`)
  const log = deps.log ?? (() => {})
  const memory = new Map<string, { readonly label: string, readonly createdAt: number }>()
  const unlocking = new Map<string, Promise<AccountRefusal | null>>()

  async function holds (accountId: unknown): Promise<boolean> {
    if (!isText(accountId) || accountId.length > 64) return false
    return memory.has(accountId) || await store.get(accountId) !== undefined
  }

  async function unlock (accountId: string): Promise<AccountRefusal | null> {
    const account = await store.get(accountId)
    if (account === undefined) return 'unknown-account'
    const opened = await book.open(account)
    if (!opened.ok) return 'locked'
    const outcome = signer.unlock(accountId, opened.phrase)
    return outcome === 'unlocked' ? null : 'failed'
  }

  async function ensureUnlocked (accountId: string): Promise<AccountRefusal | null> {
    if (signer.holds(accountId)) return null
    let running = unlocking.get(accountId)
    if (running === undefined) {
      running = unlock(accountId).finally(() => { unlocking.delete(accountId) })
      unlocking.set(accountId, running)
    }
    return await running
  }

  const failure = (outcome: Failure): Refusal => {
    log(`[wallet] the signer refused a request: ${outcome.reason}${outcome.detail === undefined ? '' : ` (${outcome.detail})`}`)
    return refused(outcome.reason)
  }

  const implementation: Provider['implementation'] = {
    accountTypes: () => [ACCOUNT_TYPE],

    accountList: async () => {
      const sealed = await book.sealsNow()
      const stored = (await store.list()).map((account) => ({ id: account.id, type: ACCOUNT_TYPE, label: account.label, createdAt: account.createdAt, backedUp: account.backedUp, state: signer.holds(account.id) || sealed ? 'ready' : 'locked' }))
      return [...stored, ...[...memory].map(([id, held]) => ({ id, type: ACCOUNT_TYPE, label: held.label, createdAt: held.createdAt, backedUp: true, state: 'ready' }))]
    },

    accountGetKey: async (_context, accountId, request) => {
      if (!await holds(accountId)) return refused('unknown-account')
      const { scheme, path } = (request ?? {}) as { scheme?: unknown, path?: unknown }
      const descriptor = ACCOUNT_DESCRIPTORS.find((each) => each.algorithm.scheme === scheme)
      if (descriptor === undefined || !isText(scheme)) return refused('unsupported')
      if (!servedPath(descriptor, path)) return refused('path-not-served')
      const blocked = await ensureUnlocked(accountId as string)
      if (blocked !== null) return refused(blocked)
      const outcome = signer.key(accountId as string, scheme, path)
      return outcome.ok ? { ok: true, publicKey: outcome.publicKey } : failure(outcome)
    },

    accountOperate: async (_context, accountId, request) => {
      if (!await holds(accountId)) return refused('unknown-account')
      const asked = (request ?? {}) as Partial<SignRequest>
      const descriptor = ACCOUNT_DESCRIPTORS.find((each) => each.algorithm.scheme === asked.scheme)
      if (descriptor === undefined || !isText(asked.scheme) || !isText(asked.payloadType) || !isPayloadType(asked.payloadType)) return refused('unsupported')
      if (!servedPath(descriptor, asked.path)) return refused('path-not-served')
      if (!isBytes(asked.payload)) return refused('failed')
      if (asked.payload.length > descriptor.context.maxPayloadSize) return refused('payload-too-large')
      const { chain, network }: SignContext = asked.context ?? {}
      if ((chain !== undefined && !isWord(chain)) || (network !== undefined && !isWord(network))) return refused('unsupported')
      const ownIndexes = readOwnIndexes(asked.ownIndexes)
      if (ownIndexes === null) return refused('failed')
      const blocked = await ensureUnlocked(accountId as string)
      if (blocked !== null) return refused(blocked)
      const outcome = await signer.sign(accountId as string, { scheme: asked.scheme, path: asked.path, payloadType: asked.payloadType, payload: asked.payload, context: { ...(chain === undefined ? {} : { chain }), ...(network === undefined ? {} : { network }) }, ...(ownIndexes.length === 0 ? {} : { ownIndexes }) })
      return outcome.ok ? { ok: true, signature: outcome.signature } : failure(outcome)
    },

    accountOperateMany: () => refused('unsupported'),

    accountCipher: async (_context, accountId, request) => {
      if (!await holds(accountId)) return refused('unknown-account')
      const asked = (request ?? {}) as Partial<CipherRequest>
      const descriptor = ACCOUNT_DESCRIPTORS.find((each) => offersCipher(each))
      if (asked.scheme !== CIPHER_SCHEME || descriptor === undefined) return refused('unsupported')
      if (!servedPath(descriptor, asked.path)) return refused('path-not-served')
      const { direction, peerPublicKey, payload } = asked
      if (direction !== 'encrypt' && direction !== 'decrypt') return refused('unsupported')
      if (!isBytes(peerPublicKey) || peerPublicKey.length !== 32 || !isBytes(payload)) return refused('failed')
      const [least, most] = direction === 'encrypt' ? [1, MAX_PLAINTEXT_BYTES] : [MIN_PAYLOAD_CHARS, MAX_PAYLOAD_CHARS]
      if (payload.length < least) return refused('failed')
      if (payload.length > most) return refused('payload-too-large')
      const blocked = await ensureUnlocked(accountId as string)
      if (blocked !== null) return refused(blocked)
      const outcome = signer.cipher(accountId as string, asked.path, { direction, peerPublicKey, payload })
      if (!outcome.ok) return failure(outcome)
      return direction === 'encrypt' ? { ok: true, direction, ciphertext: outcome.output } : { ok: true, direction, plaintext: outcome.output }
    }
  }

  return {
    implementation,
    keepInMemory: (phrase, label) => {
      const canonical = canonicalPhrase(phrase)
      if (canonical === null) return null
      const id = newId()
      if (signer.unlock(id, canonical) !== 'unlocked') return null
      memory.set(id, { label: cleanLabel(label) || 'Account', createdAt: now() })
      return id
    }
  }
}
