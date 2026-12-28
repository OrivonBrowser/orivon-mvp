// How a recovery phrase rests in the Account's own storage: sealed under a data key the Account makes for it, and the data key sealed through `orivonIntegration.secrets`. The phrase never goes
// through `secrets`, so the browser's main process sees the data key when the host opens it and never the phrase; both ciphertexts stay in the host's own IndexedDB, and a copy of that storage
// opens only on a profile whose identity seed opens the data key. The account's id is authenticated with the phrase, so a ciphertext moved to another account opens nowhere.
import type { OrivonSecrets } from '../../../contracts/index.js'

const DATA_KEY_BYTES = 32
const IV_BYTES = 12

/** What the Account keeps of a phrase: the data key sealed by `secrets`, and the phrase sealed under that key. */
export interface SealedPhrase {
  readonly sealedKey: Uint8Array
  readonly iv: Uint8Array
  readonly cipher: Uint8Array
}

/** Why a phrase did not open: `unavailable` when `secrets` cannot open anything now (no OS keyring, no grant), `invalid` for bytes this principal did not seal on this profile. */
export type OpenOutcome = { readonly ok: true, readonly phrase: string } | { readonly ok: false, readonly reason: 'unavailable' | 'invalid' }

export interface Sealing {
  readonly secrets: Pick<OrivonSecrets, 'available' | 'encrypt' | 'decrypt'>
  readonly subtle?: SubtleCrypto
  readonly random?: (length: number) => Uint8Array
}

const text = new TextEncoder()
/** The bytes as Web Crypto takes them: every array here is backed by a plain ArrayBuffer (made by `getRandomValues`, a structured clone or a stored value), never a shared one. */
const buffer = (bytes: Uint8Array): Uint8Array<ArrayBuffer> => bytes as Uint8Array<ArrayBuffer>
const randomBytes = (length: number): Uint8Array => globalThis.crypto.getRandomValues(new Uint8Array(length))

async function aesKey (subtle: SubtleCrypto, data: Uint8Array): Promise<CryptoKey> {
  try {
    return await subtle.importKey('raw', buffer(data), 'AES-GCM', false, ['encrypt', 'decrypt'])
  } finally {
    data.fill(0)
  }
}

/** Seals `phrase` for the account `accountId`; throws when `secrets` cannot seal now. */
export async function sealPhrase (phrase: string, accountId: string, { secrets, subtle = globalThis.crypto.subtle, random = randomBytes }: Sealing): Promise<SealedPhrase> {
  const data = random(DATA_KEY_BYTES)
  const sealedKey = await secrets.encrypt(data)
  const iv = random(IV_BYTES)
  const key = await aesKey(subtle, data)
  const sealed = await subtle.encrypt({ name: 'AES-GCM', iv: buffer(iv), additionalData: text.encode(accountId) }, key, text.encode(phrase))
  return { sealedKey, iv, cipher: new Uint8Array(sealed) }
}

/** The phrase `sealed` holds for the account `accountId`, or why it did not open. */
export async function openPhrase (sealed: SealedPhrase, accountId: string, { secrets, subtle = globalThis.crypto.subtle }: Sealing): Promise<OpenOutcome> {
  if (!await secrets.available()) return { ok: false, reason: 'unavailable' }
  let data: Uint8Array
  try {
    data = await secrets.decrypt(sealed.sealedKey)
  } catch {
    return { ok: false, reason: 'invalid' }
  }
  try {
    const key = await aesKey(subtle, data)
    const plain = await subtle.decrypt({ name: 'AES-GCM', iv: buffer(sealed.iv), additionalData: text.encode(accountId) }, key, buffer(sealed.cipher))
    return { ok: true, phrase: new TextDecoder().decode(plain) }
  } catch {
    return { ok: false, reason: 'invalid' }
  }
}
