// An installed Account as the wallet layers know an Account: every member forwards over the integration channel (`ACCOUNT_0_1`,
// called by the wallet alone) and every answer is checked for its shape before it is believed. The descriptors are the pinned
// declaration's, never the reply's. A public key is checked for its curve and, once read for a path, is the key every later answer for
// that path is held to, so an Account cannot answer a fresh key at signing. What a signature is of is not read here: the wallet checks
// each answer by the rules of its payload type against the keys this Account gave, before the person's sheet closes, and counts an
// answer that fails against the Account (`sign-flow.ts`, `../../wallet/answer-check.ts`). Several signatures in one call (`accountOperateMany`) are asked only
// of an Account whose descriptor for each request lists `sign-many`; each request passes what one does alone, and the reply must be one string of bytes for each.
// Where the installed Crypto alone reads and checks its coin (`onePath`), nothing of a coin is read here: a key, a peer's key and a cipher text are held to their size, and a payload type to
// being a word, since the Crypto refuses a key it cannot spell and an answer that is not the signature it asked for.
import type { AccountDescriptor } from '../../contracts/index.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { ACCOUNT_STATES, CIPHER_DIRECTIONS, CIPHER_SCHEME, MAX_BATCH_REQUESTS, MAX_PLAINTEXT_BYTES, MAX_SIGN_PAYLOAD_BYTES } from '../../wallet/account.js'
import type { AccountProvider, AccountRefusal, AccountState, AccountSummary, CallScope, CipherRequest, CipherResult, KeyRequest, KeyResult, RemoveResult, SignManyResult, SignRequest, SignResult } from '../../wallet/account.js'
import { cleanAccountLabel } from '../../wallet/account-label.js'
import { offersCipher, offersSignMany } from '../../wallet/descriptor.js'
import { keyListMatches } from '../../wallet/key-list.js'
import { readOwnIndexes } from '../../wallet/btc/btc-paths.js'
import { isKeyScheme, isPublicKey, SCHNORR_SCHEME } from '../../wallet/keys/secp256k1.js'
import { hasPayloadShape } from '../../wallet/nostr/nip44.js'
import { isPayloadType } from '../../wallet/sign-payloads/index.js'
import { isVaultDescriptor, PASSWORD_ENTRY } from '../passwords/vault-account.js'
import { createAccountKeyPins, pinName, scopedPins } from './account-key-pins.js'
import type { KeyPins } from './account-key-pins.js'

/** The code the wallet asks an Account through. */
export { ACCOUNT_CODE } from '../../integrations/dependency-graph.js'

/** Makes one call of `ACCOUNT_0_1` to this Account's integration; resolves its answer as the channel checked it, rejects when it could not answer. */
export type AccountCall = (fn: string, args: readonly unknown[], scope: CallScope | undefined) => Promise<unknown>

export interface IntegrationAccountDeps {
  /** The registry's row of this Account now. Its pinned declaration is the only source of its descriptors. */
  readonly entry: () => IntegrationEntry | undefined
  readonly call: AccountCall
  /** Counts against the integration; the reason is a fixed word of this file, never taken from an answer. */
  readonly strike: (reason: string) => void
  /** The keys this Account answered first, kept outside the provider so that a new provider for the same Account (an update, a restart) is held to them. Without it they are held in memory for this provider alone. */
  readonly pins?: KeyPins
  /** The installed Crypto alone reads and checks its coin: keys, cipher texts and payload types are held to size and shape alone. */
  readonly onePath?: boolean
}

const WORD = /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,63}$/
const MAX_ACCOUNTS = 64
const MAX_TYPES = 16
const MAX_PATH = 1024
/** The most bytes an answer to `accountOperate` may be: the standard's own bound, which the channel holds a reply to as well. */
const MAX_ANSWER_BYTES = MAX_SIGN_PAYLOAD_BYTES
/** The most a NIP-44 conversation decrypts to and the most it encrypts. */
const MAX_UTF8 = MAX_PLAINTEXT_BYTES
/** The most bytes a public key or a peer's key may be: an uncompressed key, the longest the standards carry. */
const MAX_KEY_BYTES = 65
/** The longest a cipher text of the cipher an Account offers may be, as `ACCOUNT_0_1` bounds it. */
const MAX_CIPHERTEXT_BYTES = 87_472
const REFUSALS: readonly string[] = ['unknown-account', 'locked', 'needs-setup', 'unsupported', 'path-not-served', 'payload-too-large', 'rejected', 'not-removable', 'failed']

type Refusal = { readonly ok: false, readonly reason: AccountRefusal }
const refused = (reason: AccountRefusal): Refusal => ({ ok: false, reason })
const isWord = (value: unknown): value is string => typeof value === 'string' && WORD.test(value)
const isBytes = (value: unknown): value is Uint8Array => value instanceof Uint8Array
const isRefusal = (value: unknown): value is AccountRefusal => typeof value === 'string' && REFUSALS.includes(value)
const record = (value: unknown): Record<string, unknown> | undefined => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined
const isKey = (value: unknown): value is Uint8Array => isBytes(value) && value.length > 0 && value.length <= MAX_KEY_BYTES
const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, at) => byte === b[at])

/** One request that passed what is settled before the Account is asked, and what the Account is sent of it. */
interface Settled {
  readonly entries: boolean
  readonly sent: { readonly scheme: string, readonly path: string, readonly payloadType: string, readonly payload: Uint8Array, readonly context: { readonly chain?: string, readonly network?: string }, readonly ownIndexes?: readonly number[] }
}

/** Whether the value is a list of exactly `count` byte strings, each within the size an answer to a request may be. A place the list leaves empty is no byte string. */
function areSignatures (value: unknown, count: number): value is Uint8Array[] {
  if (!Array.isArray(value) || value.length !== count) return false
  for (let at = 0; at < count; at += 1) {
    const each = (value as unknown[])[at]
    if (!isBytes(each) || each.length > MAX_ANSWER_BYTES) return false
  }
  return true
}

/** Whether the bytes are well-formed UTF-8. */
function isUtf8 (bytes: Uint8Array): boolean {
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return true
  } catch {
    return false
  }
}

export function createIntegrationAccount (deps: IntegrationAccountDeps): AccountProvider {
  /** The first public key read for each account, scheme and path. It is held to for as long as this Account stays installed. */
  const keys = deps.pins ?? scopedPins(createAccountKeyPins({ log: () => {} }), '')

  const descriptors = (): readonly AccountDescriptor[] => {
    const declaration = deps.entry()?.declaration
    return declaration?.type === 'account' ? declaration.descriptors : []
  }
  const usable = (): boolean => {
    const row = deps.entry()
    return row !== undefined && row.state !== 'off'
  }

  /** The answer of one call, or a rejection when the Account could not answer (the channel failed, or its deadline passed). */
  const askOrFail = async (fn: string, args: readonly unknown[], scope: CallScope | undefined): Promise<unknown> => await deps.call(fn, args, scope)

  async function ask (fn: string, args: readonly unknown[], scope: CallScope | undefined): Promise<unknown> {
    try {
      return await deps.call(fn, args, scope)
    } catch {
      return undefined
    }
  }

  /** The descriptor that serves a scheme at a path, or why none does. */
  function serving (scheme: unknown, path: unknown, wants: (descriptor: AccountDescriptor) => boolean = () => true): AccountDescriptor | Refusal {
    const ofScheme = typeof scheme === 'string' ? descriptors().filter((descriptor) => descriptor.algorithm.scheme === scheme) : []
    if (ofScheme.length === 0) return refused('unsupported')
    if (typeof path !== 'string' || path.length === 0 || path.length > MAX_PATH) return refused('path-not-served')
    const ofPath = ofScheme.filter((descriptor) => keyListMatches(descriptor.key.keyList, path))
    if (ofPath.length === 0) return refused('path-not-served')
    return ofPath.find(wants) ?? refused('unsupported')
  }

  /** What an answer that is not a success says: the Account's own reason when it is one of the reasons, else a failure. */
  const reasonOf = (reply: Record<string, unknown>): Refusal => refused(isRefusal(reply['reason']) ? reply['reason'] : 'failed')

  /**
   * Everything that is settled about a request for a signature before the Account is asked, the same for one request and for each of several: the
   * descriptor that serves it (one that lists `wants`, `sign` when none is named), the size of the payload, the chain and network, and the receive indexes
   * a payment names. What the Account is sent is built here, from the request's own fields and nothing else.
   */
  function settle (request: SignRequest, wants: (descriptor: AccountDescriptor) => boolean = () => true): Settled | Refusal {
    if (!isWord(request?.payloadType) || !isBytes(request.payload)) return refused('unsupported')
    const entries = request.payloadType === PASSWORD_ENTRY
    // A payload type is the wallet's to name and to check: this serves any of them the descriptor lets the Account sign, and none it does not list.
    const found = entries
      ? descriptors().find((descriptor) => descriptor.algorithm.scheme === request.scheme && isVaultDescriptor(descriptor)) ?? refused('unsupported')
      : deps.onePath === true || isPayloadType(request.payloadType)
        ? serving(request.scheme, request.path, (descriptor) => descriptor.algorithm.capabilities.includes('sign') && wants(descriptor))
        : refused('unsupported')
    if ('ok' in found) return found
    if (entries && request.path !== '') return refused('path-not-served')
    if (request.payload.length > Math.min(found.context.maxPayloadSize, MAX_SIGN_PAYLOAD_BYTES)) return refused('payload-too-large')
    const { chain, network } = found.context
    const asked = record(request.context) ?? {}
    if ((chain !== undefined && asked['chain'] !== chain) || (network !== undefined && asked['network'] !== network)) return refused('unsupported')
    if ((asked['chain'] !== undefined && !isWord(asked['chain'])) || (asked['network'] !== undefined && !isWord(asked['network']))) return refused('unsupported')
    const context = { ...(isWord(asked['chain']) ? { chain: asked['chain'] } : {}), ...(isWord(asked['network']) ? { network: asked['network'] } : {}) }
    // The receive indexes a payment names go to the Account when they are a list of indexes a request may name, and a request that names anything else is no request.
    const indexes = entries ? [] : readOwnIndexes(request.ownIndexes)
    if (indexes === null) return refused('unsupported')
    return { entries, sent: { scheme: request.scheme, path: request.path, payloadType: request.payloadType, payload: request.payload, context, ...(indexes.length === 0 ? {} : { ownIndexes: indexes }) } }
  }

  /** A key the wallet can hold the Account to: of its scheme's curve, or where the Crypto alone reads its coin, of a key's size. */
  const acceptsKey = (scheme: string, key: unknown): key is Uint8Array => deps.onePath === true ? isKey(key) : isPublicKey(scheme, key)

  async function keyOf (accountId: string, scheme: string, path: string, scope: CallScope | undefined): Promise<{ readonly ok: true, readonly publicKey: Uint8Array } | Refusal> {
    // A key the browser cannot read cannot be held to, and the wallet signs nothing it cannot check the Account's key of.
    if (deps.onePath !== true && !isKeyScheme(scheme)) return refused('unsupported')
    const reply = record(await ask('accountGetKey', [accountId, { scheme, path }], scope))
    if (reply === undefined) return refused('failed')
    if (reply['ok'] !== true) return reasonOf(reply)
    const publicKey = reply['publicKey']
    if (!acceptsKey(scheme, publicKey)) {
      deps.strike('answered a public key that is not one of its scheme')
      return refused('failed')
    }
    const name = pinName(accountId, scheme, path)
    const held = keys.get(name)
    if (held !== undefined && !sameBytes(held, publicKey)) {
      keys.changed?.()
      deps.strike('answered another public key for a path it answered before')
      return refused('failed')
    }
    // A key that cannot be held is not believed: the next answer could be another one and nothing would say so. An Account held back says so, where the
    // person reads it; any other reason (the limit, a file that would not be written) is a failure.
    if (held === undefined && !keys.put(name, publicKey)) return refused(keys.heldBack?.() === undefined ? 'failed' : 'needs-setup')
    return { ok: true, publicKey: publicKey.slice() }
  }

  return {
    accountTypes: async () => {
      if (!usable()) return []
      const reply = await ask('accountTypes', [], undefined)
      if (!Array.isArray(reply) || reply.length > MAX_TYPES || !reply.every(isWord)) return []
      return [...new Set(reply as string[])]
    },

    accountList: async (): Promise<readonly AccountSummary[]> => {
      const row = deps.entry()
      if (row === undefined || row.state === 'off' || row.origin === undefined) return []
      // A call that fails rejects, so the reader keeps the list it last had; an answer that is no list is an empty one.
      const reply = await askOrFail('accountList', [], undefined)
      if (!Array.isArray(reply)) return []
      const seen = new Set<string>()
      const listed: AccountSummary[] = []
      for (const item of reply.slice(0, MAX_ACCOUNTS)) {
        const fields = record(item)
        const state = fields?.['state']
        if (fields === undefined || !isWord(fields['id']) || !isWord(fields['type']) || typeof fields['label'] !== 'string' || typeof fields['backedUp'] !== 'boolean' ||
          !Number.isSafeInteger(fields['createdAt']) || (fields['createdAt'] as number) < 0 || !ACCOUNT_STATES.includes(state as AccountState) || seen.has(fields['id'])) {
          deps.strike('listed an account that is not in the shape the standard defines')
          continue
        }
        seen.add(fields['id'])
        listed.push({
          id: fields['id'], providerOrigin: row.origin, type: fields['type'], label: cleanAccountLabel(fields['label']),
          createdAt: fields['createdAt'] as number, backedUp: fields['backedUp'], state: state as AccountState
        })
      }
      return listed
    },

    getAccountDescriptor: async (accountId: string) => await Promise.resolve(usable() && isWord(accountId) ? descriptors() : []),

    accountGetKey: async (accountId: string, request: KeyRequest, scope?: CallScope): Promise<KeyResult> => {
      if (!usable() || !isWord(accountId)) return refused('unknown-account')
      const found = serving(request?.scheme, request?.path)
      if ('ok' in found) return found
      return await keyOf(accountId, request.scheme, request.path, scope)
    },

    accountOperate: async (accountId: string, request: SignRequest, scope?: CallScope): Promise<SignResult> => {
      if (!usable() || !isWord(accountId)) return refused('unknown-account')
      const settled = settle(request)
      if ('ok' in settled) return settled
      const { entries, sent } = settled
      // The key the wallet holds the answer to is read before the Account signs, so a reply cannot choose it.
      const key = entries ? undefined : await keyOf(accountId, request.scheme, request.path, scope)
      if (key !== undefined && !key.ok) return key
      const reply = record(await ask('accountOperate', [accountId, sent], scope))
      if (reply === undefined) return refused('failed')
      if (reply['ok'] !== true) return reasonOf(reply)
      const signature = reply['signature']
      if (!isBytes(signature) || signature.length > MAX_ANSWER_BYTES) {
        deps.strike('answered a signature that is not bytes within the size the standard allows')
        return refused('bad-signature')
      }
      return { ok: true, signature: signature.slice() }
    },

    accountOperateMany: async (accountId: string, requests: readonly SignRequest[], scope?: CallScope): Promise<SignManyResult> => {
      if (!usable() || !isWord(accountId)) return refused('unknown-account')
      if (!Array.isArray(requests) || requests.length === 0 || requests.length > MAX_BATCH_REQUESTS) return refused('unsupported')
      // Every request is held to what one is held to alone, by the descriptor that serves it, before the Account is asked for any.
      const settled: Settled[] = []
      for (let at = 0; at < requests.length; at += 1) {
        const each = settle(requests[at] as SignRequest, offersSignMany)
        if ('ok' in each) return each
        // A vault answers an entry at a time: an entry is no signature to ask for with others.
        if (each.entries) return refused('unsupported')
        settled.push(each)
      }
      // One read for each key the answers are held to, before the Account signs, so that a reply cannot choose one.
      const read = new Set<string>()
      for (const { sent } of settled) {
        const name = `${sent.scheme}\n${sent.path}`
        if (read.has(name)) continue
        read.add(name)
        const key = await keyOf(accountId, sent.scheme, sent.path, scope)
        if (!key.ok) return key
      }
      const reply = record(await ask('accountOperateMany', [accountId, settled.map(({ sent }) => sent)], scope))
      if (reply === undefined) return refused('failed')
      if (reply['ok'] !== true) return reasonOf(reply)
      const signatures = reply['signatures']
      if (!areSignatures(signatures, settled.length)) {
        deps.strike('answered signatures that are not one string of bytes within the size the standard allows for each request asked')
        return refused('bad-signature')
      }
      return { ok: true, signatures: signatures.map((signature) => signature.slice()) }
    },

    accountCipher: async (accountId: string, request: CipherRequest, scope?: CallScope): Promise<CipherResult> => {
      if (!usable() || !isWord(accountId)) return refused('unknown-account')
      if (request?.scheme !== CIPHER_SCHEME) return refused('unsupported')
      const found = serving(descriptors().find(offersCipher)?.algorithm.scheme, request.path, offersCipher)
      if ('ok' in found) return found
      if (!CIPHER_DIRECTIONS.includes(request.direction)) return refused('unsupported')
      if (!(deps.onePath === true ? isKey(request.peerPublicKey) : isPublicKey(SCHNORR_SCHEME, request.peerPublicKey)) || !isBytes(request.payload) || request.payload.length === 0) return refused('failed')
      if (request.payload.length > Math.min(found.context.maxPayloadSize, MAX_SIGN_PAYLOAD_BYTES)) return refused('payload-too-large')
      const { direction } = request
      const reply = record(await ask('accountCipher', [accountId, { scheme: request.scheme, direction, path: request.path, peerPublicKey: request.peerPublicKey, payload: request.payload }], scope))
      if (reply === undefined) return refused('failed')
      if (reply['ok'] !== true) return reasonOf(reply)
      const out = reply[direction === 'encrypt' ? 'ciphertext' : 'plaintext']
      const wrong = reply['direction'] !== direction || reply[direction === 'encrypt' ? 'plaintext' : 'ciphertext'] !== undefined || !isBytes(out) ||
        (direction === 'encrypt' ? !(deps.onePath === true ? out.length > 0 && out.length <= MAX_CIPHERTEXT_BYTES : hasPayloadShape(out)) : out.length === 0 || out.length > MAX_UTF8 || !isUtf8(out))
      if (wrong || !isBytes(out)) {
        deps.strike('answered a message that is not in the shape its direction defines')
        return refused('failed')
      }
      return direction === 'encrypt' ? { ok: true, direction, ciphertext: out.slice() } : { ok: true, direction, plaintext: out.slice() }
    },

    removeAccount: async (): Promise<RemoveResult> => await Promise.resolve(refused('not-removable'))
  }
}
