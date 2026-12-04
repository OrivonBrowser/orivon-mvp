// The Account's signer, run in the host's own page: seeds held as bytes for as long as the host runs, a key derived for one call, used and zeroed, and every signature made by the
// handler of the payload's type. Nothing here reaches a network, a storage or the browser: the host hands it a phrase and a request and takes an answer.
import { derivePrivateKey } from '../../../wallet/keys/hd.js'
import { seedFromPhrase } from '../../../wallet/keys/mnemonic.js'
import { compressedPublicKey, xOnlyPublicKey } from '../../../wallet/keys/secp256k1.js'
import { Nip44Error, cipher } from '../../../wallet/nostr/nip44.js'
import { fingerprintOf } from '../../../wallet/sign-payloads/btc.js'
import { DIGEST_ECDSA_SCHEME, DIGEST_SCHNORR_SCHEME } from '../../../wallet/sign-payloads/digest.js'
import { PAYLOAD_HANDLERS } from '../../../wallet/sign-payloads/handlers.js'
import type { SigningKeys } from '../../../wallet/sign-payloads/signing-keys.js'
import type { CipherRequest, SignRequest } from '../../../wallet/account.js'
import { MAX_SIGN_PAYLOAD_BYTES, MAX_UNLOCKED_ACCOUNTS } from './limits.js'

export type SignerRefusal = 'locked' | 'unsupported' | 'path-not-served' | 'payload-too-large' | 'failed'

/** What a call answers: `detail` is a fixed word of the signer's own, never taken from a request. */
export type SignerOutcome<T> = ({ readonly ok: true } & T) | { readonly ok: false, readonly reason: SignerRefusal, readonly detail?: string }

const refused = (reason: SignerRefusal, detail?: string): { readonly ok: false, readonly reason: SignerRefusal, readonly detail?: string } => detail === undefined ? { ok: false, reason } : { ok: false, reason, detail }

function keysOf (seed: Uint8Array): SigningKeys {
  const master = derivePrivateKey(seed, 'm')
  let fingerprint = 0
  if (master !== null) {
    fingerprint = fingerprintOf(compressedPublicKey(master))
    master.fill(0)
  }
  return { fingerprint, privateKeyAt: (path) => derivePrivateKey(seed, path) }
}

export class AccountSigner {
  readonly #seeds = new Map<string, Uint8Array>()

  holds (accountId: string): boolean {
    return this.#seeds.has(accountId)
  }

  /** Derives the seed of `phrase` and holds it under `accountId`: `bad-phrase` for text that is no phrase, `too-many` past `MAX_UNLOCKED_ACCOUNTS`. */
  unlock (accountId: string, phrase: string): 'unlocked' | 'bad-phrase' | 'too-many' {
    const made = seedFromPhrase(phrase)
    if (made === null) return 'bad-phrase'
    if (!this.#seeds.has(accountId) && this.#seeds.size >= MAX_UNLOCKED_ACCOUNTS) {
      made.seed.fill(0)
      return 'too-many'
    }
    this.#seeds.get(accountId)?.fill(0)
    this.#seeds.set(accountId, made.seed)
    return 'unlocked'
  }

  /** Zeroes every seed. */
  lock (): void {
    for (const seed of this.#seeds.values()) seed.fill(0)
    this.#seeds.clear()
  }

  key (accountId: string, scheme: string, path: string): SignerOutcome<{ readonly publicKey: Uint8Array }> {
    const seed = this.#seeds.get(accountId)
    if (seed === undefined) return refused('locked')
    const ecdsa = scheme === DIGEST_ECDSA_SCHEME
    if (!ecdsa && scheme !== DIGEST_SCHNORR_SCHEME) return refused('unsupported')
    const key = derivePrivateKey(seed, path)
    if (key === null) return refused('path-not-served')
    try {
      return { ok: true, publicKey: ecdsa ? compressedPublicKey(key) : xOnlyPublicKey(key) }
    } finally {
      key.fill(0)
    }
  }

  async sign (accountId: string, request: SignRequest): Promise<SignerOutcome<{ readonly signature: Uint8Array }>> {
    const seed = this.#seeds.get(accountId)
    if (seed === undefined) return refused('locked')
    if (request.payload.length > MAX_SIGN_PAYLOAD_BYTES) return refused('payload-too-large')
    const handler = PAYLOAD_HANDLERS.get(request.payloadType)
    if (handler === undefined) return refused('unsupported')
    try {
      const outcome = await handler(request, keysOf(seed))
      return outcome.ok ? { ok: true, signature: outcome.signature } : refused(outcome.reason, outcome.detail)
    } catch {
      return refused('failed')
    }
  }

  cipher (accountId: string, path: string, request: Pick<CipherRequest, 'direction' | 'peerPublicKey' | 'payload'>): SignerOutcome<{ readonly output: Uint8Array }> {
    const seed = this.#seeds.get(accountId)
    if (seed === undefined) return refused('locked')
    if (request.peerPublicKey.length !== 32) return refused('failed', 'bad-public-key')
    const key = derivePrivateKey(seed, path)
    if (key === null) return refused('path-not-served')
    try {
      return { ok: true, output: cipher(key, request) }
    } catch (error) {
      return refused('failed', error instanceof Nip44Error ? error.reason : undefined)
    } finally {
      key.fill(0)
    }
  }
}
