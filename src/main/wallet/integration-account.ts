// An installed Account as the wallet layers know an Account: every member forwards over the integration channel (`ACCOUNT_0_1`,
// called by the wallet alone) and every answer is checked for its shape before it is believed. The descriptors are the pinned
// declaration's, never the reply's. A public key is checked for its curve and, once read for a path, is the key every later answer for
// that path is held to, so an Account cannot answer a fresh key at signing. What a signature is of is not read here: the wallet checks
// each answer by the rules of its payload type against the keys this Account gave, before the person's sheet closes, and counts an
// answer that fails against the Account (`sign-flow.ts`, `../../wallet/answer-check.ts`).
import type { AccountDescriptor } from '../../contracts/index.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { ACCOUNT_STATES, CIPHER_DIRECTIONS, CIPHER_SCHEME } from '../../wallet/account.js'
import type { AccountProvider, AccountRefusal, AccountState, AccountSummary, CallScope, CipherRequest, CipherResult, KeyRequest, KeyResult, RemoveResult, SignRequest, SignResult } from '../../wallet/account.js'
import { cleanAccountLabel } from '../../wallet/account-label.js'
import { offersCipher } from '../../wallet/descriptor.js'
import { keyListMatches } from '../../wallet/key-list.js'
import { readOwnIndexes } from '../../wallet/btc/btc-paths.js'
import { isKeyScheme, isPublicKey, SCHNORR_SCHEME } from '../../wallet/keys/secp256k1.js'
import { hasPayloadShape, MAX_PLAINTEXT_BYTES } from '../../wallet/nostr/nip44.js'
import { isPayloadType } from '../../wallet/sign-payloads/index.js'
import { MAX_SIGN_PAYLOAD_BYTES } from '../../protocols/account-signer/protocol.js'
import { isVaultDescriptor, PASSWORD_ENTRY } from '../passwords/vault-account.js'
import { createAccountKeyPins, scopedPins } from './account-key-pins.js'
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
}

const WORD = /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,63}$/
const MAX_ACCOUNTS = 64
const MAX_TYPES = 16
const MAX_PATH = 1024
/** The most bytes an answer to `accountOperate` may be: the standard's own bound, which the channel holds a reply to as well. */
const MAX_ANSWER_BYTES = MAX_SIGN_PAYLOAD_BYTES
/** The most a NIP-44 conversation decrypts to and the most it encrypts. */
const MAX_UTF8 = MAX_PLAINTEXT_BYTES
const REFUSALS: readonly string[] = ['unknown-account', 'locked', 'needs-setup', 'unsupported', 'path-not-served', 'payload-too-large', 'rejected', 'not-removable', 'failed']

type Refusal = { readonly ok: false, readonly reason: AccountRefusal }
const refused = (reason: AccountRefusal): Refusal => ({ ok: false, reason })
const isWord = (value: unknown): value is string => typeof value === 'string' && WORD.test(value)
const isBytes = (value: unknown): value is Uint8Array => value instanceof Uint8Array
const isRefusal = (value: unknown): value is AccountRefusal => typeof value === 'string' && REFUSALS.includes(value)
const record = (value: unknown): Record<string, unknown> | undefined => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined
const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, at) => byte === b[at])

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

  async function keyOf (accountId: string, scheme: string, path: string, scope: CallScope | undefined): Promise<{ readonly ok: true, readonly publicKey: Uint8Array } | Refusal> {
    // A key the browser cannot read cannot be held to, and the wallet signs nothing it cannot check the Account's key of.
    if (!isKeyScheme(scheme)) return refused('unsupported')
    const reply = record(await ask('accountGetKey', [accountId, { scheme, path }], scope))
    if (reply === undefined) return refused('failed')
    if (reply['ok'] !== true) return reasonOf(reply)
    const publicKey = reply['publicKey']
    if (!isPublicKey(scheme, publicKey)) {
      deps.strike('answered a public key that is not one of its scheme')
      return refused('failed')
    }
    const name = `${accountId}\n${scheme}\n${path}`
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
      if (!isWord(request?.payloadType) || !isBytes(request.payload)) return refused('unsupported')
      const entries = request.payloadType === PASSWORD_ENTRY
      // A payload type is the wallet's to name and to check: this serves any of them the descriptor lets the Account sign, and none it does not list.
      const found = entries
        ? descriptors().find((descriptor) => descriptor.algorithm.scheme === request.scheme && isVaultDescriptor(descriptor)) ?? refused('unsupported')
        : isPayloadType(request.payloadType)
          ? serving(request.scheme, request.path, (descriptor) => descriptor.algorithm.capabilities.includes('sign'))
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
      // The key the wallet holds the answer to is read before the Account signs, so a reply cannot choose it.
      const key = entries ? undefined : await keyOf(accountId, request.scheme, request.path, scope)
      if (key !== undefined && !key.ok) return key
      const sent = { scheme: request.scheme, path: request.path, payloadType: request.payloadType, payload: request.payload, context, ...(indexes.length === 0 ? {} : { ownIndexes: indexes }) }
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

    accountCipher: async (accountId: string, request: CipherRequest, scope?: CallScope): Promise<CipherResult> => {
      if (!usable() || !isWord(accountId)) return refused('unknown-account')
      if (request?.scheme !== CIPHER_SCHEME) return refused('unsupported')
      const found = serving(descriptors().find(offersCipher)?.algorithm.scheme, request.path, offersCipher)
      if ('ok' in found) return found
      if (!CIPHER_DIRECTIONS.includes(request.direction)) return refused('unsupported')
      if (!isPublicKey(SCHNORR_SCHEME, request.peerPublicKey) || !isBytes(request.payload) || request.payload.length === 0) return refused('failed')
      if (request.payload.length > Math.min(found.context.maxPayloadSize, MAX_SIGN_PAYLOAD_BYTES)) return refused('payload-too-large')
      const { direction } = request
      const reply = record(await ask('accountCipher', [accountId, { scheme: request.scheme, direction, path: request.path, peerPublicKey: request.peerPublicKey, payload: request.payload }], scope))
      if (reply === undefined) return refused('failed')
      if (reply['ok'] !== true) return reasonOf(reply)
      const out = reply[direction === 'encrypt' ? 'ciphertext' : 'plaintext']
      const wrong = reply['direction'] !== direction || reply[direction === 'encrypt' ? 'plaintext' : 'ciphertext'] !== undefined || !isBytes(out) ||
        (direction === 'encrypt' ? !hasPayloadShape(out) : out.length === 0 || out.length > MAX_UTF8 || !isUtf8(out))
      if (wrong || !isBytes(out)) {
        deps.strike('answered a message that is not in the shape its direction defines')
        return refused('failed')
      }
      return direction === 'encrypt' ? { ok: true, direction, ciphertext: out.slice() } : { ok: true, direction, plaintext: out.slice() }
    },

    removeAccount: async (): Promise<RemoveResult> => await Promise.resolve(refused('not-removable'))
  }
}
