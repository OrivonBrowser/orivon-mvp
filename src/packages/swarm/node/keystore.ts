// The node's key as a Web3 Secret Storage v3 keystore (`keys/swarm.key`) in the page's own storage, which is the one way the node reads its key that is encrypted: without one
// it writes the key as plain hex beside its state, which the page never stores. Written with the page's WebCrypto; `../../../protocols/swarm-node/node-key.ts` reads and writes the
// same format with Node's, and a test opens each one's keystore with the other. The password that opens it is `secret.ts`'s.

import { secp256k1 } from '@noble/curves/secp256k1'
import { keccak_256 } from '@noble/hashes/sha3.js'
import type { NodeSecret } from '../../../protocols/local-node/protocol.js'
import type { PageStore } from '../integration/page-store.js'
import { KEYS_DIR, KEYSTORE_FILE } from '../../../protocols/swarm-node/key-files.js'

export const KEYSTORE_PATH = `${KEYS_DIR}/${KEYSTORE_FILE}`
/** The standard's own default for `pbkdf2`, which the node derives with when it opens the keystore. The password is 192 random bits, so the cost protects nothing more than it must. */
const PBKDF2_ROUNDS = 262_144
/** The most rounds a keystore may ask for and still be opened: a file that asks for more is not one this build wrote. */
const MAX_ROUNDS = 1_048_576
const HEX = /^[0-9a-f]+$/

const hex = (bytes: Uint8Array): string => [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')
const bytesOf = (text: string): Uint8Array => Uint8Array.from(text.match(/../g) ?? [], (pair) => parseInt(pair, 16))
const textOf = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)
const concat = (a: Uint8Array, b: Uint8Array): Uint8Array => { const joined = new Uint8Array(a.length + b.length); joined.set(a); joined.set(b, a.length); return joined }

/** The wallet address a key has: the last twenty bytes of the Keccak-256 of its public key, `0x` and lowercase hex. */
export function addressOfKey (key: Uint8Array): string {
  return `0x${hex(keccak_256(secp256k1.getPublicKey(key, false).subarray(1)).subarray(12))}`
}

async function derive (password: string, salt: Uint8Array, rounds: number): Promise<Uint8Array> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits'])
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt.slice(), iterations: rounds }, base, 256))
}

async function crypt (mode: 'encrypt' | 'decrypt', derived: Uint8Array, iv: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', derived.slice(0, 16), 'AES-CTR', false, [mode])
  return new Uint8Array(await crypto.subtle[mode]({ name: 'AES-CTR', counter: iv.slice(), length: 128 }, key, data.slice()))
}

const mac = (derived: Uint8Array, ciphertext: Uint8Array): Uint8Array => keccak_256(concat(derived.subarray(16, 32), ciphertext))

/** The keystore JSON that holds `key`, opened by `password`. */
export async function sealKey (key: Uint8Array, password: string): Promise<string> {
  if (key.length !== 32 || !secp256k1.utils.isValidPrivateKey(key)) throw new RangeError('the key is not a secp256k1 secret')
  const salt = crypto.getRandomValues(new Uint8Array(32))
  const iv = crypto.getRandomValues(new Uint8Array(16))
  const derived = await derive(password, salt, PBKDF2_ROUNDS)
  const ciphertext = await crypt('encrypt', derived, iv, key)
  return JSON.stringify({
    version: 3,
    id: crypto.randomUUID(),
    address: addressOfKey(key).slice(2),
    crypto: {
      cipher: 'aes-128-ctr',
      cipherparams: { iv: hex(iv) },
      ciphertext: hex(ciphertext),
      kdf: 'pbkdf2',
      kdfparams: { c: PBKDF2_ROUNDS, dklen: 32, prf: 'hmac-sha256', salt: hex(salt) },
      mac: hex(mac(derived, ciphertext))
    }
  })
}

/** The key a keystore holds, or undefined when `text` is not a keystore this build writes or `password` does not open it. */
export async function openKey (text: string, password: string): Promise<Uint8Array | undefined> {
  let parsed: { version?: unknown, crypto?: Record<string, unknown> }
  try { parsed = JSON.parse(text) as typeof parsed } catch { return undefined }
  const body = parsed.crypto
  const params = body?.['kdfparams'] as Record<string, unknown> | undefined
  const iv = (body?.['cipherparams'] as Record<string, unknown> | undefined)?.['iv']
  const ciphertext = body?.['ciphertext']
  const tag = body?.['mac']
  const salt = params?.['salt']
  const rounds = params?.['c']
  if (parsed.version !== 3 || body?.['cipher'] !== 'aes-128-ctr' || body['kdf'] !== 'pbkdf2' || params?.['prf'] !== 'hmac-sha256' || params['dklen'] !== 32) return undefined
  if (typeof iv !== 'string' || typeof ciphertext !== 'string' || typeof tag !== 'string' || typeof salt !== 'string') return undefined
  if (typeof rounds !== 'number' || !Number.isInteger(rounds) || rounds < 1 || rounds > MAX_ROUNDS) return undefined
  if (![iv, ciphertext, tag, salt].every((value) => HEX.test(value) && value.length % 2 === 0)) return undefined
  if (iv.length !== 32 || ciphertext.length !== 64 || salt.length === 0) return undefined
  const derived = await derive(password, bytesOf(salt), rounds)
  if (hex(mac(derived, bytesOf(ciphertext))) !== tag) return undefined
  const key = await crypt('decrypt', derived, bytesOf(iv), bytesOf(ciphertext))
  return key.length === 32 && secp256k1.utils.isValidPrivateKey(key) ? key : undefined
}

/** What the start did: `opened` the keystore the page kept, or `made` a new one, setting the one the password did not open aside (`setAside`), never deleting it. */
export interface KeystorePrepared {
  readonly outcome: 'opened' | 'made'
  readonly setAside: boolean
  /** The wallet address the keystore names, `0x` and lowercase hex. */
  readonly address: string
}

/** `swarm.key.unopened`, or the first of `swarm.key.unopened-2`, `-3` and so on that is free: a set-aside keystore is never overwritten. */
async function unopenedPath (store: PageStore): Promise<string> {
  const taken = new Set(await store.keys())
  let path = `${KEYSTORE_PATH}.unopened`
  for (let n = 2; taken.has(path); n++) path = `${KEYSTORE_PATH}.unopened-${String(n)}`
  return path
}

/**
 * Makes sure the page's storage holds the keystore this password opens, before the node starts and reads it: a keystore it opens is left as it is; one it does not open is
 * copied aside before a new key is made; none makes one. The new keystore is read back and must open to the same key before this returns, so a start that fails here has
 * touched nothing that held the key before.
 */
export async function ensureKeystore (store: PageStore, password: string): Promise<KeystorePrepared> {
  const existing = await store.get(KEYSTORE_PATH)
  const held = existing === undefined ? undefined : await openKey(textOf(existing), password)
  if (held !== undefined) return { outcome: 'opened', setAside: false, address: addressOfKey(held) }
  if (existing !== undefined) await store.put(await unopenedPath(store), existing)
  const key = secp256k1.utils.randomPrivateKey()
  const sealed = new TextEncoder().encode(await sealKey(key, password))
  await store.put(KEYSTORE_PATH, sealed)
  const back = await store.get(KEYSTORE_PATH)
  const opened = back === undefined ? undefined : await openKey(textOf(back), password)
  if (opened === undefined || hex(opened) !== hex(key)) throw new Error('the node\'s keystore did not read back as written')
  return { outcome: 'made', setAside: existing !== undefined, address: addressOfKey(key) }
}

/**
 * The secret to start the node with, and the wallet it will have. A kept password gets the keystore made ready; when that cannot be done the node starts for this run only
 * (a new key that dies with the run), which loses nothing a kept keystore held.
 */
export async function keptKeyFor (store: PageStore, secret: NodeSecret): Promise<{ readonly secret: NodeSecret, readonly address?: string, readonly setAside?: boolean }> {
  if (!secret.kept) return { secret }
  try {
    const prepared = await ensureKeystore(store, secret.value)
    return { secret, address: prepared.address, setAside: prepared.setAside }
  } catch {
    return { secret: { value: secret.value, kept: false } }
  }
}
