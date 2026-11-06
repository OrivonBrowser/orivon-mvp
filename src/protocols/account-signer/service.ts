// The account signer's logic, with no process around it: seeds held as bytes, keys derived from them on request, and
// every signature made by the handler of the payload's type. A key is derived for one call, used and zeroed.
import { hexToBytes } from '@noble/hashes/utils.js'
import { derivePrivateKey } from '../../wallet/keys/hd.js'
import { mnemonicFromEntropy, seedFromPhrase } from '../../wallet/keys/mnemonic.js'
import { compressedPublicKey, xOnlyPublicKey } from '../../wallet/keys/secp256k1.js'
import { Nip44Error, cipher } from '../../wallet/nostr/nip44.js'
import { fingerprintOf } from '../../wallet/sign-payloads/btc.js'
import { DIGEST_ECDSA_SCHEME, DIGEST_SCHNORR_SCHEME } from '../../wallet/sign-payloads/digest.js'
import { PAYLOAD_HANDLERS } from '../../wallet/sign-payloads/handlers.js'
import type { SigningKeys } from '../../wallet/sign-payloads/signing-keys.js'
import { MAX_UNLOCKED_ACCOUNTS, MAX_SIGN_PAYLOAD_BYTES } from './protocol.js'
import type { SignerJob, SignerReply } from './protocol.js'

const refused = (reason: Extract<SignerReply, { ok: false }>['reason'], detail?: string): SignerReply => detail === undefined ? { ok: false, reason } : { ok: false, reason, detail }

function keysOf (seed: Uint8Array): SigningKeys {
  const master = derivePrivateKey(seed, 'm')
  let fingerprint = 0
  if (master !== null) {
    fingerprint = fingerprintOf(compressedPublicKey(master))
    master.fill(0)
  }
  return { fingerprint, privateKeyAt: (path) => derivePrivateKey(seed, path) }
}

/** Zeroes what a reply holds that the signer need not keep: the text a cipher call returned. */
export function wipeReply (reply: SignerReply): void {
  if (reply.ok && reply.result.kind === 'nip44') reply.result.output.fill(0)
}

export class SignerService {
  readonly #seeds = new Map<string, Uint8Array>()

  /** Derives the seed of the phrase these bytes are the entropy of, and holds it under `accountId`. */
  unlock (accountId: string, entropyHex: string): SignerReply {
    const entropy = hexToBytes(entropyHex)
    try {
      const phrase = mnemonicFromEntropy(entropy)
      const made = phrase === null ? null : seedFromPhrase(phrase)
      if (made === null) return refused('failed', 'bad-entropy')
      if (!this.#seeds.has(accountId) && this.#seeds.size >= MAX_UNLOCKED_ACCOUNTS) {
        made.seed.fill(0)
        return refused('failed', 'too-many')
      }
      this.#seeds.get(accountId)?.fill(0)
      this.#seeds.set(accountId, made.seed)
      return { ok: true, result: { kind: 'unlock' } }
    } finally {
      entropy.fill(0)
    }
  }

  /** Zeroes every seed. */
  lock (): void {
    for (const seed of this.#seeds.values()) seed.fill(0)
    this.#seeds.clear()
  }

  async request (accountId: string, job: SignerJob): Promise<SignerReply> {
    const seed = this.#seeds.get(accountId)
    if (seed === undefined) return refused('locked')
    try {
      if (job.kind === 'get-key') return this.#getKey(seed, job)
      if (job.kind === 'sign') return await this.#sign(seed, job)
      return this.#nip44(seed, job)
    } catch {
      return refused('failed')
    } finally {
      if (job.kind === 'nip44') job.payload.fill(0)
    }
  }

  #getKey (seed: Uint8Array, job: Extract<SignerJob, { kind: 'get-key' }>): SignerReply {
    const ecdsa = job.scheme === DIGEST_ECDSA_SCHEME
    if (!ecdsa && job.scheme !== DIGEST_SCHNORR_SCHEME) return refused('unsupported')
    const key = derivePrivateKey(seed, job.path)
    if (key === null) return refused('path-not-served')
    try {
      return { ok: true, result: { kind: 'get-key', publicKey: ecdsa ? compressedPublicKey(key) : xOnlyPublicKey(key) } }
    } finally {
      key.fill(0)
    }
  }

  async #sign (seed: Uint8Array, job: Extract<SignerJob, { kind: 'sign' }>): Promise<SignerReply> {
    if (job.payload.length > MAX_SIGN_PAYLOAD_BYTES) return refused('payload-too-large')
    const handler = PAYLOAD_HANDLERS.get(job.payloadType)
    if (handler === undefined) return refused('unsupported')
    const outcome = await handler({ scheme: job.scheme, path: job.path, payloadType: job.payloadType, payload: job.payload, context: job.context, ...(job.ownIndexes === undefined ? {} : { ownIndexes: job.ownIndexes }) }, keysOf(seed))
    return outcome.ok ? { ok: true, result: { kind: 'sign', signature: outcome.signature } } : refused(outcome.reason, outcome.detail)
  }

  #nip44 (seed: Uint8Array, job: Extract<SignerJob, { kind: 'nip44' }>): SignerReply {
    if (job.peerPublicKey.length !== 32) return refused('failed', 'bad-public-key')
    const key = derivePrivateKey(seed, job.path)
    if (key === null) return refused('path-not-served')
    try {
      const output = cipher(key, { direction: job.direction, peerPublicKey: job.peerPublicKey, payload: job.payload })
      return { ok: true, result: { kind: 'nip44', direction: job.direction, output } }
    } catch (error) {
      return refused('failed', error instanceof Nip44Error ? error.reason : undefined)
    } finally {
      key.fill(0)
    }
  }
}
