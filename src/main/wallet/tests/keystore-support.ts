import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SafeStorageLike } from '../../keyring/seed-store.js'
import { KEYSTORE_FILE, Keystore } from '../keystore.js'
import type { KeystoreOptions } from '../keystore.js'

/** The first row of the BIP-39 English vectors: a valid twelve-word phrase. */
export const PHRASE_A = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
/** A second valid twelve-word phrase (Trezor vector). */
export const PHRASE_B = 'legal winner thank year wave sausage worth useful legal winner thank yellow'
export const PHRASE_24 = 'void come effort suffer camp survey warrior heavy shoot primary clutch crush open amazing screen patrol group space point ten exist slush involve unfold'

export interface FakeKeyring extends SafeStorageLike {
  backend: string
  available: boolean
  /** Makes every decrypt throw, as a locked keyring does. */
  locked: boolean
  /** What `decryptStringAsync` reports as `shouldReEncrypt`. */
  rotated: boolean
  readonly encrypted: string[]
}

/** What a seal of `plainText` looks like to this keyring, for a test that writes one by hand. */
export const sealedBytes = (plainText: string, generation = 0): string =>
  Buffer.from(`sealed:${String(generation)}:${Buffer.from(plainText, 'utf8').toString('hex')}`, 'utf8').toString('base64')

/** A keyring whose seal is a reversible prefix, so a round trip is real and the bytes are never the phrase. */
export function fakeKeyring (backend = 'gnome_libsecret'): FakeKeyring {
  const keyring: FakeKeyring = {
    backend,
    available: true,
    locked: false,
    rotated: false,
    encrypted: [],
    isAsyncEncryptionAvailable: async () => keyring.available,
    getSelectedStorageBackend: () => keyring.backend,
    encryptStringAsync: async (plainText) => {
      keyring.encrypted.push(plainText)
      return Buffer.from(sealedBytes(plainText, keyring.encrypted.length), 'base64')
    },
    decryptStringAsync: async (encrypted) => {
      if (keyring.locked) throw new Error('the keyring is locked')
      const [tag, , hex] = encrypted.toString('utf8').split(':')
      if (tag !== 'sealed' || hex === undefined) throw new Error('not our ciphertext')
      return { shouldReEncrypt: keyring.rotated, result: Buffer.from(hex, 'hex').toString('utf8') }
    }
  }
  return keyring
}

export function profileDir (): string {
  return mkdtempSync(join(tmpdir(), 'orivon-wallet-'))
}

export interface Made {
  readonly dir: string
  readonly walletDir: string
  readonly keyring: FakeKeyring
  readonly keystore: Keystore
  readonly logged: string[]
}

let counter = 0

/** A keystore over a fresh profile folder, a working keyring and ids that count up from `a1`. */
export function make (overrides: Partial<Omit<KeystoreOptions, 'dir'>> & { keyring?: FakeKeyring, dir?: string } = {}): Made {
  const { dir: given, keyring: givenKeyring, ...options } = overrides
  const dir = given ?? profileDir()
  const walletDir = join(dir, 'wallet')
  const keyring = givenKeyring ?? fakeKeyring()
  const logged: string[] = []
  const keystore = new Keystore({
    dir: walletDir,
    storage: keyring,
    privateSession: false,
    log: (message) => { logged.push(message) },
    now: () => 1_700_000_000_000 + counter,
    newId: () => `a${String(++counter)}`,
    ...options
  })
  return { dir, walletDir, keyring, keystore, logged }
}

export const keystoreText = (walletDir: string): string => readFileSync(join(walletDir, KEYSTORE_FILE), 'utf8')
export const walletFiles = (walletDir: string): string[] => {
  try { return readdirSync(walletDir).sort() } catch { return [] }
}
