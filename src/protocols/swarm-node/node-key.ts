// The Swarm node's key, kept the one way the node reads that is encrypted: a Web3 Secret Storage v3 keystore at `keys/swarm.key`.
// Without one the node writes its key as plain hex beside its state. The password that opens the keystore is main's, sealed in the
// system's secret store and handed to this process for the start (../local-node/protocol.ts `NodeSecret`); it is never written here. The keystore
// also names the wallet's address, as the standard allows, so the browser can show it and check who signed a transaction without ever holding the key.

import { pbkdf2, randomBytes, createCipheriv, createDecipheriv, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import { readFile, readdir, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { secp256k1 } from '@noble/curves/secp256k1'
import { keccak_256 } from '@noble/hashes/sha3.js'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import type { NodeSecret } from '../local-node/protocol.js'

const derive = promisify(pbkdf2)

export const KEYS_DIR = 'keys'
export const KEYSTORE_FILE = 'swarm.key'
/** The folder, beside the node's state, that holds the identity of a run whose key cannot be kept. */
export const SESSION_DIR = 'session'
/** What the node writes its key to, in plain hex, when it finds no keystore: `identity.json` (the key, the overlay's nonce and the libp2p keypair) and `signing.key`. */
export const PLAIN_KEY_FILES = ['identity.json', 'signing.key'] as const

/** The standard's own default for `pbkdf2`: the node derives with it when it opens the keystore. The password is 192 random bits, so the cost protects nothing more than it must. */
const PBKDF2_ROUNDS = 262_144
/** The most rounds a keystore may ask for and still be opened: a file that asks for more is not one this build wrote. */
const MAX_ROUNDS = 1_048_576
const HEX = /^[0-9a-f]+$/

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex')

/** A random key that is a valid secp256k1 secret. */
export function newSecretKey (): Uint8Array {
  return secp256k1.utils.randomPrivateKey()
}

/** The wallet address a key has: the last twenty bytes of the Keccak-256 of its public key, `0x` and lowercase hex. */
export function addressOfKey (key: Uint8Array): string {
  return `0x${hex(keccak_256(secp256k1.getPublicKey(key, false).subarray(1)).subarray(12))}`
}

/** The address a keystore names, `0x` and lowercase hex, or undefined when it names none. The file is the node's to read and write, so this is what it says, not proof of a key. */
export function keystoreAddress (text: string): string | undefined {
  try {
    const address = (JSON.parse(text) as { address?: unknown }).address
    return typeof address === 'string' && /^[0-9a-fA-F]{40}$/.test(address) ? `0x${address.toLowerCase()}` : undefined
  } catch {
    return undefined
  }
}

function isSecretKey (bytes: Uint8Array): boolean {
  return bytes.length === 32 && secp256k1.utils.isValidPrivateKey(bytes)
}

function mac (derived: Uint8Array, ciphertext: Uint8Array): Uint8Array {
  return keccak_256(Buffer.concat([derived.subarray(16, 32), ciphertext]))
}

/** The keystore JSON that holds `key`, opened by `password`. */
export async function sealKey (key: Uint8Array, password: string): Promise<string> {
  if (!isSecretKey(key)) throw new RangeError('the key is not a secp256k1 secret')
  const salt = randomBytes(32)
  const iv = randomBytes(16)
  const derived = await derive(password, salt, PBKDF2_ROUNDS, 32, 'sha256')
  const cipher = createCipheriv('aes-128-ctr', derived.subarray(0, 16), iv)
  const ciphertext = Buffer.concat([cipher.update(key), cipher.final()])
  return JSON.stringify({
    version: 3,
    id: randomUUID(),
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

function fieldsOf (text: string): { iv: Buffer, ciphertext: Buffer, salt: Buffer, rounds: number, mac: Buffer } | undefined {
  try {
    const parsed = JSON.parse(text) as { version?: unknown, crypto?: Record<string, unknown> }
    const crypto = parsed.crypto
    const params = crypto?.['kdfparams'] as Record<string, unknown> | undefined
    const iv = (crypto?.['cipherparams'] as Record<string, unknown> | undefined)?.['iv']
    const { ciphertext, mac: tag } = crypto ?? {}
    const salt = params?.['salt']
    const rounds = params?.['c']
    if (parsed.version !== 3 || crypto?.['cipher'] !== 'aes-128-ctr' || crypto['kdf'] !== 'pbkdf2' || params?.['prf'] !== 'hmac-sha256' || params['dklen'] !== 32) return undefined
    if (typeof iv !== 'string' || typeof ciphertext !== 'string' || typeof tag !== 'string' || typeof salt !== 'string') return undefined
    if (typeof rounds !== 'number' || !Number.isInteger(rounds) || rounds < 1 || rounds > MAX_ROUNDS) return undefined
    if (![iv, ciphertext, tag, salt].every((value) => HEX.test(value) && value.length % 2 === 0)) return undefined
    return { iv: Buffer.from(iv, 'hex'), ciphertext: Buffer.from(ciphertext, 'hex'), salt: Buffer.from(salt, 'hex'), rounds, mac: Buffer.from(tag, 'hex') }
  } catch {
    return undefined
  }
}

/** The key a keystore holds, or undefined when `text` is not a keystore this build writes or `password` does not open it. */
export async function openKey (text: string, password: string): Promise<Uint8Array | undefined> {
  const fields = fieldsOf(text)
  if (fields === undefined || fields.iv.length !== 16 || fields.ciphertext.length !== 32 || fields.salt.length === 0) return undefined
  const derived = await derive(password, fields.salt, fields.rounds, 32, 'sha256')
  if (!Buffer.from(mac(derived, fields.ciphertext)).equals(fields.mac)) return undefined
  const decipher = createDecipheriv('aes-128-ctr', derived.subarray(0, 16), fields.iv)
  const key = Buffer.concat([decipher.update(fields.ciphertext), decipher.final()])
  return isSecretKey(key) ? key : undefined
}

/** The key the node left in plain hex, or undefined when there is none. `identity.json` is read first, then `signing.key`. */
function plainKeyOf (directory: string): Uint8Array | undefined {
  const candidates: string[] = []
  try {
    const identity = JSON.parse(readFileSync(join(directory, 'identity.json'), 'utf8')) as { signing_key?: unknown }
    if (typeof identity.signing_key === 'string') candidates.push(identity.signing_key)
  } catch { /* absent or not JSON: the other file is tried */ }
  try {
    candidates.push(readFileSync(join(directory, 'signing.key'), 'utf8').trim())
  } catch { /* absent */ }
  for (const candidate of candidates) {
    if (!/^[0-9a-fA-F]{64}$/.test(candidate)) continue
    const key = Buffer.from(candidate, 'hex')
    if (isSecretKey(key)) return key
  }
  return undefined
}

/** Whether a key the node wrote in plain hex is still in `directory`: unprotected until a start with a secret store moves it into the keystore. */
export function plainKeyLeft (directory: string): boolean {
  return plainKeyOf(directory) !== undefined
}

async function removePlainKeys (directory: string): Promise<void> {
  for (const file of PLAIN_KEY_FILES) await rm(join(directory, file), { force: true })
}

/** Writes the keystore for `key`, reads it back, and throws unless `password` opens it to the same key: nothing that held the key before is touched until this returns. */
async function writeKeystore (file: string, key: Uint8Array, password: string): Promise<void> {
  const text = await sealKey(key, password)
  mkdirSync(dirname(file), { recursive: true })
  writeFileAtomic(file, text, 0o600)
  const back = await openKey(readFileSync(file, 'utf8'), password)
  if (back === undefined || !Buffer.from(back).equals(key)) throw new Error('the node\'s keystore did not read back as written')
}

/** What the start did with the key. `unopened`: a keystore the password did not open was set aside, with its name unchanged but for a suffix, and never deleted. `plainLeft`: a plain key is still in the data directory, because it differs from the keystore's or because this run has no secret store to move it into. */
export interface KeyPrepared {
  readonly outcome: 'opened' | 'made' | 'moved' | 'session'
  readonly unopened: boolean
  readonly plainLeft: boolean
}

/**
 * Makes the keystore the node reads at this start, and moves a plain key the node left into it.
 *
 * A kept secret: the keystore at `<dataDir>/keys/swarm.key` is opened with it and left as it is; one it does not open is renamed aside; with none, the
 * plain key becomes the keystore (so the node's wallet address stays), or a new key is made. The plain files go only once the
 * keystore reads back as that key.
 *
 * A secret that dies with the run: nothing that is kept is touched, the plain files included. The node's identity of this run is a new key in
 * `<dataDir>/session/`, which every start removes first, and the node never reads the plain files of the folder above it. A start that only lacks a
 * secret store for a while (a locked keyring) must lose nothing: the plain key may be the only copy of the node's wallet, so it goes only once a
 * keystore that has read back holds it, at the first start that has a secret store.
 */
export async function prepareKey (dataDir: string, secret: NodeSecret): Promise<KeyPrepared> {
  await rm(join(dataDir, SESSION_DIR), { recursive: true, force: true })
  if (!secret.kept) {
    await writeKeystore(join(dataDir, SESSION_DIR, KEYS_DIR, KEYSTORE_FILE), newSecretKey(), secret.value)
    return { outcome: 'session', unopened: false, plainLeft: plainKeyLeft(dataDir) }
  }
  const plain = plainKeyOf(dataDir)
  const file = join(dataDir, KEYS_DIR, KEYSTORE_FILE)
  let existing: string | undefined
  try {
    existing = await readFile(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  let key = existing === undefined ? undefined : await openKey(existing, secret.value)
  let outcome: KeyPrepared['outcome'] = 'opened'
  let unopened = false
  if (key === undefined) {
    if (existing !== undefined) {
      await rename(file, await unopenedName(file))
      unopened = true
    }
    key = plain ?? newSecretKey()
    outcome = plain === undefined ? 'made' : 'moved'
    await writeKeystore(file, key, secret.value)
  }
  // A keystore an earlier start made names no address: it is written again, with the same key, so the browser can show the wallet.
  if (outcome === 'opened' && existing !== undefined && keystoreAddress(existing) !== addressOfKey(key)) await writeKeystore(file, key, secret.value)
  if (plain !== undefined && Buffer.from(plain).equals(key)) await removePlainKeys(dataDir)
  return { outcome, unopened, plainLeft: plainKeyLeft(dataDir) }
}

/** `swarm.key.unopened`, or the first of `swarm.key.unopened-2`, `-3` and so on that is free: a set-aside keystore is never overwritten. */
async function unopenedName (file: string): Promise<string> {
  const taken = new Set(await readdir(dirname(file)))
  const base = `${KEYSTORE_FILE}.unopened`
  let name = base
  for (let n = 2; taken.has(name); n++) name = `${base}-${String(n)}`
  return join(dirname(file), name)
}
