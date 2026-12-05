// The earlier node's wallet key as the move carries it: a keystore and the password that opens it. A profile of the released version holds the keystore in the node's folder
// (`keys/swarm.key`) and its password in the credential file beside it, sealed by the system's secret store; a profile that never started the node with a secret store may
// instead hold the key in plain hex (`identity.json`, `signing.key`) and the password in a plain file. Nothing that is plain is ever carried: the plain key becomes a keystore
// here, in memory, under a password made now, and the page opens that. A password that cannot be read yet (a locked keyring) is not a failure: the move waits for a start
// that can read it. No Electron: the secret store is given.

import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { secp256k1 } from '@noble/curves/secp256k1'
import { KEYS_DIR, KEYSTORE_FILE } from '../../../../protocols/swarm-node/key-files.js'
import type { CredentialVault } from '../../../../main/standards/model-providers/credential-vault.js'
import { openKey, sealKey } from '../../node/keystore.js'
import { PLAIN_PASSWORD_FILE, Refused, exists, plainKeyFilesIn } from './previous-files.js'

/** The credential file's name for the key's password. */
export const PREVIOUS_KEY_ID = 'swarm-node-key'

/** What the secret store seals and the page's keystore opens with: lowercase hex of whole bytes, at least sixteen of them. */
const PASSWORD = /^(?:[0-9a-f]{2}){8,}$/

/** What the secret store cannot give yet: the move is left for a start that can, and nothing is recorded. */
export class NotReady extends Error {
  constructor (why = 'the browser is not ready to seal') {
    super(why)
    this.name = 'NotReady'
  }
}

export interface EarlierKey {
  /** The keystore's bytes, as the page will hold them. */
  readonly keystore: Uint8Array
  /** Whether the keystore is one made here from a plain key, and so is no file of the folder. */
  readonly made: boolean
  /** The password that opens it, lowercase hex. */
  readonly password: string
  /** Whether the plain key files, if there are any, hold this very key and so go with the rest once the page has it. */
  readonly plainIsThis: boolean
}

export interface KeyInputs {
  readonly root: string
  readonly vault: () => Pick<CredentialVault, 'get' | 'has'>
  readonly generate?: () => string
}

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, index) => byte === b[index])

/** The key the node wrote in plain hex, or undefined when there is none: `identity.json` is read first, then `signing.key`. */
async function plainKeyIn (root: string): Promise<Uint8Array | undefined> {
  const candidates: string[] = []
  try {
    const identity = JSON.parse(await readFile(join(root, 'identity.json'), 'utf8')) as { signing_key?: unknown }
    if (typeof identity.signing_key === 'string') candidates.push(identity.signing_key)
  } catch { /* absent or not JSON: the other file is tried */ }
  try {
    candidates.push((await readFile(join(root, 'signing.key'), 'utf8')).trim())
  } catch { /* absent */ }
  for (const candidate of candidates) {
    if (!/^[0-9a-fA-F]{64}$/.test(candidate)) continue
    const key = Uint8Array.from(Buffer.from(candidate, 'hex'))
    if (secp256k1.utils.isValidPrivateKey(key)) return key
  }
  return undefined
}

/** The password of the earlier keystore: the credential file's, else a plain file's; undefined when there is none. A password the store holds and cannot give back is `NotReady`. */
async function passwordIn (root: string, vaultFile: boolean, vault: KeyInputs['vault']): Promise<string | undefined> {
  if (vaultFile) {
    const kept = vault()
    if (kept.has(PREVIOUS_KEY_ID)) {
      const value = await kept.get(PREVIOUS_KEY_ID)
      if (value === undefined) throw new NotReady('the earlier password is locked')
      if (!PASSWORD.test(value)) throw new Refused('password-unusable')
      return value
    }
  }
  try {
    const plain = (await readFile(join(root, PLAIN_PASSWORD_FILE), 'utf8')).trim()
    return PASSWORD.test(plain) ? plain : undefined
  } catch {
    return undefined
  }
}

/**
 * The earlier node's key as a keystore and its password, or undefined when the folder holds no key at all. A keystore the password does not open, or a plain key that will not
 * read back through a keystore made of it, refuses the move: the files stay as they are. A folder with only a plain key gets a password made now, since the password the
 * credential file held belonged to a keystore that was never written.
 */
export async function earlierKey (inputs: KeyInputs, vaultFile: boolean): Promise<EarlierKey | undefined> {
  const { root } = inputs
  const file = join(root, KEYS_DIR, KEYSTORE_FILE)
  const held = await exists(file) ? await readFile(file) : undefined
  const plain = await plainKeyIn(root)
  if (held !== undefined) {
    const password = await passwordIn(root, vaultFile, inputs.vault)
    if (password === undefined) throw new Refused('password-missing')
    const key = await openKey(held.toString('utf8'), password)
    if (key === undefined) throw new Refused('key-not-opened')
    const plainIsThis = plain !== undefined && sameBytes(plain, key)
    key.fill(0)
    plain?.fill(0)
    return { keystore: Uint8Array.from(held), made: false, password, plainIsThis }
  }
  if (plain === undefined) {
    // A plain key file that holds no key this can read is not "no key": the folder is left as it is.
    if (await plainKeyFilesIn(root)) throw new Refused('plain-key-unreadable')
    return undefined
  }
  const fresh = (inputs.generate ?? ((): string => randomBytes(24).toString('hex')))()
  const text = await sealKey(plain, fresh)
  const back = await openKey(text, fresh)
  const readsBack = back !== undefined && sameBytes(back, plain)
  back?.fill(0)
  plain.fill(0)
  if (!readsBack) throw new Refused('seal-mismatch')
  return { keystore: new TextEncoder().encode(text), made: true, password: fresh, plainIsThis: true }
}
