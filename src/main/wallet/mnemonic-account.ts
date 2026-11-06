// The built-in Account: the recovery phrases of the keystore, signed with by the account signer's process. The phrase is
// opened with the OS keyring only when a call needs it, its entropy is posted to the signer, and nothing of it is kept here.
import { bytesToHex } from '@noble/hashes/utils.js'
import type { AccountDescriptor } from '../../contracts/index.js'
import { CIPHER_SCHEME } from '../../wallet/account.js'
import type { AccountProvider, AccountRefusal, AccountSummary, CipherRequest, CipherResult, KeyRequest, KeyResult, RemoveResult, SignRequest, SignResult } from '../../wallet/account.js'
import { readOwnIndexes } from '../../wallet/btc/btc-paths.js'
import { offersCipher } from '../../wallet/descriptor.js'
import { keyListMatches } from '../../wallet/key-list.js'
import { entropyFromPhrase } from '../../wallet/keys/mnemonic.js'
import { MAX_PAYLOAD_CHARS, MAX_PLAINTEXT_BYTES, MIN_PAYLOAD_CHARS } from '../../wallet/nostr/nip44.js'
import { isPayloadType } from '../../wallet/sign-payloads/index.js'
import { MAX_PATH_CHARS, MAX_SIGN_PAYLOAD_BYTES, MAX_WORD_CHARS } from '../../protocols/account-signer/protocol.js'
import type { SignerJob } from '../../protocols/account-signer/protocol.js'
import type { Keystore } from './keystore.js'
import type { SignerOutcome, SignerSupervisor } from './signer-supervisor.js'

export const MNEMONIC_ACCOUNT_TYPE = 'mnemonic'
const KEY_LIST = ['m/{*}']
const SIGN_ONLY = { mode: 'hd-wallet', scheme: 'secp256k1-ecdsa', capabilities: ['sign'] }
const SIGN_AND_CIPHER = { mode: 'hd-wallet', scheme: 'secp256k1-schnorr', capabilities: ['sign', CIPHER_SCHEME] }

/** Every key an account holds, under both schemes the built-in Cryptos use. No chain or network is named: the keys serve them all. */
export const MNEMONIC_DESCRIPTORS: readonly AccountDescriptor[] = [
  { algorithm: SIGN_ONLY, key: { keyList: KEY_LIST, held: 'here' }, context: { maxPayloadSize: MAX_SIGN_PAYLOAD_BYTES } },
  { algorithm: SIGN_AND_CIPHER, key: { keyList: KEY_LIST, held: 'here' }, context: { maxPayloadSize: MAX_SIGN_PAYLOAD_BYTES } }
]

export interface MnemonicAccountDeps {
  readonly keystore: Pick<Keystore, 'open' | 'list' | 'phraseToSign'>
  readonly signer: Pick<SignerSupervisor, 'unlock' | 'request' | 'onStarting' | 'onGone'>
  readonly privateSession: boolean
  /** In a private runtime: whether the person allowed this Account in private windows. With it off the signer is never started. */
  readonly allowedInPrivate: () => boolean
  readonly log?: (message: string) => void
}

type Refusal = { readonly ok: false, readonly reason: AccountRefusal }
const refused = (reason: AccountRefusal): Refusal => ({ ok: false, reason })
const isBytes = (value: unknown): value is Uint8Array => value instanceof Uint8Array
const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''
/** What the signer would drop without an answer, and then be ended for: a path or word past its limits is refused here instead. */
const servedPath = (descriptor: AccountDescriptor, path: unknown): path is string => isText(path) && path.length <= MAX_PATH_CHARS && keyListMatches(descriptor.key.keyList, path)
const isWord = (value: unknown): value is string => isText(value) && value.length <= MAX_WORD_CHARS

/** Fixed words only: a refusal is logged by its reason and the signer's own detail word, never by anything a payload held. */
const refusalWords = (outcome: Extract<SignerOutcome, { ok: false }>): string => 'detail' in outcome && outcome.detail !== undefined ? `${outcome.reason} (${outcome.detail})` : outcome.reason

export function createMnemonicAccount (deps: MnemonicAccountDeps): AccountProvider {
  const log = deps.log ?? ((message: string) => { console.warn(message) })
  const unlocked = new Set<string>()
  const unlocking = new Map<string, Promise<AccountRefusal | null>>()
  const forget = (): void => { unlocked.clear() }
  deps.signer.onStarting(forget)
  deps.signer.onGone(forget)

  const available = (): boolean => !deps.privateSession || deps.allowedInPrivate()

  async function holds (accountId: string): Promise<boolean> {
    if (!available() || !isText(accountId)) return false
    await deps.keystore.open()
    return deps.keystore.list().some((account) => account.id === accountId)
  }

  async function unlock (accountId: string): Promise<AccountRefusal | null> {
    const phrase = await deps.keystore.phraseToSign(accountId)
    if (!phrase.ok) return phrase.reason === 'locked' ? 'locked' : 'unknown-account'
    const entropy = entropyFromPhrase(phrase.phrase)
    if (entropy === null) return 'failed'
    const entropyHex = bytesToHex(entropy)
    entropy.fill(0)
    const outcome = await deps.signer.unlock(accountId, entropyHex)
    if (!outcome.ok) return outcome.reason === 'unavailable' ? 'failed' : outcome.reason
    unlocked.add(accountId)
    return null
  }

  async function ensureUnlocked (accountId: string): Promise<AccountRefusal | null> {
    if (unlocked.has(accountId)) return null
    let running = unlocking.get(accountId)
    if (running === undefined) {
      running = unlock(accountId).finally(() => { unlocking.delete(accountId) })
      unlocking.set(accountId, running)
    }
    return await running
  }

  /** Unlocks if the signer does not hold the account, asks, and once more if it says it was locked: a restart or an idle lock can come between. */
  async function call (accountId: string, job: SignerJob): Promise<SignerOutcome | Refusal> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const blocked = await ensureUnlocked(accountId)
      if (blocked !== null) return refused(blocked)
      const outcome = await deps.signer.request(accountId, job)
      if (!outcome.ok && outcome.reason === 'locked') {
        unlocked.delete(accountId)
        continue
      }
      if (!outcome.ok) log(`[wallet] the signer refused a ${job.kind} request: ${refusalWords(outcome)}`)
      return outcome
    }
    return refused('locked')
  }

  const failure = (outcome: Extract<SignerOutcome | Refusal, { ok: false }>): Refusal => refused(outcome.reason === 'unavailable' ? 'failed' : outcome.reason)

  return {
    accountTypes: async () => await Promise.resolve([MNEMONIC_ACCOUNT_TYPE]),

    accountList: async (): Promise<readonly AccountSummary[]> => {
      if (!available()) return []
      await deps.keystore.open()
      return deps.keystore.list().map((account) => ({
        id: account.id, providerOrigin: 'builtin', type: MNEMONIC_ACCOUNT_TYPE, label: account.label, createdAt: account.createdAt,
        backedUp: account.backedUp, state: account.locked ? 'locked' : 'ready'
      }))
    },

    getAccountDescriptor: async (accountId: string) => await holds(accountId) ? MNEMONIC_DESCRIPTORS : [],

    accountGetKey: async (accountId: string, request: KeyRequest): Promise<KeyResult> => {
      if (!await holds(accountId)) return refused('unknown-account')
      const descriptor = MNEMONIC_DESCRIPTORS.find((each) => each.algorithm.scheme === request?.scheme)
      if (descriptor === undefined) return refused('unsupported')
      if (!servedPath(descriptor, request.path)) return refused('path-not-served')
      const outcome = await call(accountId, { kind: 'get-key', scheme: request.scheme, path: request.path })
      if (!outcome.ok) return failure(outcome)
      return 'result' in outcome && outcome.result.kind === 'get-key' ? { ok: true, publicKey: outcome.result.publicKey } : refused('failed')
    },

    accountOperate: async (accountId: string, request: SignRequest): Promise<SignResult> => {
      if (!await holds(accountId)) return refused('unknown-account')
      const descriptor = MNEMONIC_DESCRIPTORS.find((each) => each.algorithm.scheme === request?.scheme)
      if (descriptor === undefined || !isText(request.payloadType) || !isPayloadType(request.payloadType)) return refused('unsupported')
      if (!servedPath(descriptor, request.path)) return refused('path-not-served')
      if (!isBytes(request.payload)) return refused('failed')
      if (request.payload.length > descriptor.context.maxPayloadSize) return refused('payload-too-large')
      const { chain, network } = descriptor.context
      if ((chain !== undefined && request.context?.chain !== chain) || (network !== undefined && request.context?.network !== network)) return refused('unsupported')
      if ((request.context?.chain !== undefined && !isWord(request.context.chain)) || (request.context?.network !== undefined && !isWord(request.context.network))) return refused('unsupported')
      const context = { ...(isWord(request.context?.chain) ? { chain: request.context.chain } : {}), ...(isWord(request.context?.network) ? { network: request.context.network } : {}) }
      const ownIndexes = readOwnIndexes(request.ownIndexes)
      if (ownIndexes === null) return refused('failed')
      const outcome = await call(accountId, { kind: 'sign', scheme: request.scheme, path: request.path, payloadType: request.payloadType, payload: request.payload, context, ...(ownIndexes.length === 0 ? {} : { ownIndexes }) })
      if (!outcome.ok) return failure(outcome)
      return 'result' in outcome && outcome.result.kind === 'sign' ? { ok: true, signature: outcome.result.signature } : refused('failed')
    },

    accountCipher: async (accountId: string, request: CipherRequest): Promise<CipherResult> => {
      if (!await holds(accountId)) return refused('unknown-account')
      const descriptor = MNEMONIC_DESCRIPTORS.find((each) => offersCipher(each))
      if (request?.scheme !== CIPHER_SCHEME || descriptor === undefined) return refused('unsupported')
      if (!servedPath(descriptor, request.path)) return refused('path-not-served')
      if (request.direction !== 'encrypt' && request.direction !== 'decrypt') return refused('unsupported')
      if (!isBytes(request.peerPublicKey) || request.peerPublicKey.length !== 32 || !isBytes(request.payload)) return refused('failed')
      const [least, most] = request.direction === 'encrypt' ? [1, MAX_PLAINTEXT_BYTES] : [MIN_PAYLOAD_CHARS, MAX_PAYLOAD_CHARS]
      if (request.payload.length < least) return refused('failed')
      if (request.payload.length > most) return refused('payload-too-large')
      const { direction } = request
      const outcome = await call(accountId, { kind: 'nip44', direction, path: request.path, peerPublicKey: request.peerPublicKey, payload: request.payload })
      if (!outcome.ok) return failure(outcome)
      if (!('result' in outcome) || outcome.result.kind !== 'nip44' || outcome.result.direction !== direction) return refused('failed')
      return direction === 'encrypt' ? { ok: true, direction, ciphertext: outcome.result.output } : { ok: true, direction, plaintext: outcome.result.output }
    },

    removeAccount: async (): Promise<RemoveResult> => await Promise.resolve(refused('not-removable'))
  }
}
